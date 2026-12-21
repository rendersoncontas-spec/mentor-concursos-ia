import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

/**
 * Auditoria (achados críticos 2 e 3) — regressão de wiring/fonte.
 *
 * Sem Docker/Postgres nesta suíte, o que se prova aqui é a ESTRUTURA:
 *  - a migration cria os índices/constraints e as 4 RPCs transacionais com
 *    ownership explícita (auth.uid) e SECURITY INVOKER;
 *  - as ações de escrita delegam às RPCs (nenhuma escrita multi-statement em JS);
 *  - o serviço de progresso não é mais exposto como Server Action ("use server")
 *    e propaga o auditContext recebido.
 *
 * Isto NÃO substitui prova de atomicidade/RLS em banco real.
 */

function readSrc(relPath: string): string {
  return readFileSync(join(process.cwd(), ...relPath.split("/")), "utf-8")
}

function fnBody(fileContent: string, signature: string): string {
  const idx = fileContent.indexOf(signature)
  assert.ok(idx >= 0, `assinatura não encontrada: ${signature}`)
  const next = fileContent.indexOf("\nexport ", idx + signature.length)
  return fileContent.slice(idx, next === -1 ? undefined : next)
}

describe("Achado 3 — migration de escritas atômicas", () => {
  const sql = readSrc("supabase/migrations/20261011_cycle_atomic_writes.sql")
  const lower = sql.toLowerCase()

  it("garante no máximo 1 ciclo ACTIVE por usuário (dedupe + índice único parcial)", () => {
    assert.match(
      sql,
      /row_number\(\)\s+over\s*\(\s*partition by user_id\s+order by updated_at desc nulls last,\s*created_at desc nulls last,\s*id desc\s*\)/i,
    )
    assert.match(sql, /update public\.study_cycles as c\s+set status = 'paused'/i)
    assert.match(
      sql,
      /create unique index if not exists uq_study_cycles_single_active\s+on public\.study_cycles \(user_id\)\s+where status = 'active'/i,
    )
  })

  it("garante UNIQUE (cycle_id, order) em study_cycle_items com renumeração prévia", () => {
    assert.match(
      sql,
      /row_number\(\)\s+over\s*\(\s*partition by cycle_id\s+order by "order" asc,\s*created_at asc nulls last,\s*id asc\s*\)/i,
    )
    assert.match(sql, /add constraint study_cycle_items_cycle_id_order_key unique \(cycle_id, "order"\)/i)
    assert.match(sql, /pg_constraint/i)
    assert.match(sql, /conname = 'study_cycle_items_cycle_id_order_key'/i)
  })

  it("define as 4 RPCs como SECURITY INVOKER com ownership via auth.uid()", () => {
    for (const fn of [
      "create_study_cycle_atomic",
      "activate_study_cycle",
      "reorder_study_cycle_items_atomic",
      "update_study_cycle_atomic",
    ]) {
      const re = new RegExp(`create or replace function public\\.${fn}\\b[\\s\\S]*?\\$func\\$;`, "i")
      const match = sql.match(re)
      assert.ok(match, `função ausente: ${fn}`)
      const body = match[0]
      assert.match(body, /security invoker/i, `${fn} deve ser SECURITY INVOKER`)
      assert.doesNotMatch(body, /security definer/i, `${fn} não pode ser SECURITY DEFINER`)
      assert.match(body, /set search_path = public/i, `${fn} deve fixar search_path`)
      assert.match(body, /auth\.uid\(\)/i, `${fn} deve derivar o usuário de auth.uid()`)
      assert.match(body, /pg_advisory_xact_lock\(hashtext\('study_cycle:' \|\| v_user::text\)::bigint\)/i)
    }
    assert.equal(lower.includes("security definer"), false)
  })

  it("restringe EXECUTE das RPCs a authenticated (revoga PUBLIC/anon)", () => {
    for (const sig of [
      "create_study_cycle_atomic\\(JSONB\\)",
      "activate_study_cycle\\(UUID\\)",
      "reorder_study_cycle_items_atomic\\(UUID, UUID\\[\\]\\)",
      "update_study_cycle_atomic\\(JSONB\\)",
    ]) {
      assert.match(
        sql,
        new RegExp(`revoke all on function public\\.${sig} from public, anon`, "i"),
      )
      assert.match(
        sql,
        new RegExp(`grant execute on function public\\.${sig} to authenticated`, "i"),
      )
    }
  })

  it("criação decide ACTIVE/PAUSED dentro da transação e valida itens/disciplinas antes de escrever", () => {
    const body = sql.match(/create or replace function public\.create_study_cycle_atomic[\s\S]*?\$func\$;/i)?.[0] ?? ""
    assert.match(body, /select case\s+when exists \([\s\S]*?status = 'ACTIVE'[\s\S]*?\) then 'PAUSED'\s+else 'ACTIVE'\s+end into v_status/i)
    assert.match(body, /insert into public\.study_cycles/i)
    assert.match(body, /insert into public\.study_cycle_items/i)
    assert.match(body, /from public\.disciplines where id =/i)
    assert.match(body, /jsonb_build_object\('cycle_id', v_cycle_id, 'status', v_status\)/i)
  })

  it("ativação valida posse, retorna false sem alterar e pausa antes de ativar", () => {
    const body = sql.match(/create or replace function public\.activate_study_cycle[\s\S]*?\$func\$;/i)?.[0] ?? ""
    assert.match(body, /from public\.study_cycles\s+where id = p_cycle_id and user_id = v_user/i)
    assert.match(body, /if not found then\s+return false;/i)
    const pauseIdx = body.search(/update public\.study_cycles\s+set status = 'PAUSED'/i)
    const activateIdx = body.search(/update public\.study_cycles\s+set status = 'ACTIVE'/i)
    assert.ok(pauseIdx > 0 && activateIdx > 0 && pauseIdx < activateIdx)
  })

  it("reordenação valida permutação exata e usa faixa temporária + WITH ORDINALITY", () => {
    const body =
      sql.match(/create or replace function public\.reorder_study_cycle_items_atomic[\s\S]*?\$func\$;/i)?.[0] ?? ""
    assert.match(body, /count\(distinct x\)/i)
    assert.match(body, /if v_count <> v_distinct/i)
    assert.match(body, /v_valid <> v_count/i)
    assert.match(body, /set "order" = "order" \+ 1000000/i)
    assert.match(body, /unnest\(p_item_ids\) with ordinality/i)
    assert.match(body, /set "order" = u\.ord::int/i)
    assert.match(body, /return true;/i)
  })

  it("edição completa valida posse e itens e desloca ordens antes de atualizar/inserir", () => {
    const body = sql.match(/create or replace function public\.update_study_cycle_atomic[\s\S]*?\$func\$;/i)?.[0] ?? ""
    assert.match(body, /where id = v_cycle_id and user_id = v_user/i)
    assert.match(body, /if not found then\s+raise exception 'cycle_not_found'/i)
    assert.match(body, /delete from public\.study_cycle_items[\s\S]*?not \(id = any\(v_incoming_ids\)\)/i)
    assert.match(body, /set "order" = "order" \+ 1000000/i)
    assert.match(body, /update public\.study_cycle_items[\s\S]*?insert into public\.study_cycle_items/i)
    assert.match(body, /jsonb_build_object\('cycle_id', v_cycle_id\)/i)
  })
})

describe("Achado 3 — ações de escrita usam as RPCs em vez de writes multi-statement", () => {
  const actions = readSrc("src/application/study-cycle/study-cycle.actions.ts")

  it("createCycleAction persiste ciclo + itens via create_study_cycle_atomic", () => {
    const body = fnBody(actions, "export async function createCycleAction(")
    assert.match(body, /supabase\.rpc\("create_study_cycle_atomic"/)
    assert.match(body, /p_payload:\s*\{/)
    assert.doesNotMatch(body, /\.from\("study_cycles"\)/)
    assert.doesNotMatch(body, /\.from\("study_cycle_items"\)/)
  })

  it("activateCycleAction usa activate_study_cycle", () => {
    const body = fnBody(actions, "export async function activateCycleAction(")
    assert.match(body, /supabase\.rpc\("activate_study_cycle",\s*\{\s*p_cycle_id: cycleId,?\s*\}\)/)
    assert.doesNotMatch(body, /\.from\("study_cycles"\)/)
  })

  it("reorderCycleItemsAction usa reorder_study_cycle_items_atomic (sem loop de UPDATEs)", () => {
    const body = fnBody(actions, "export async function reorderCycleItemsAction(")
    assert.match(body, /supabase\.rpc\(\s*"reorder_study_cycle_items_atomic"/)
    assert.doesNotMatch(body, /\.from\("study_cycle_items"\)/)
    assert.doesNotMatch(body, /for\s*\(/)
  })

  it("updateFullCycleAction usa update_study_cycle_atomic e preserva a reconciliação pelo engine", () => {
    const body = fnBody(actions, "export async function updateFullCycleAction(")
    assert.match(body, /supabase\.rpc\("update_study_cycle_atomic"/)
    assert.doesNotMatch(body, /\.from\("study_cycles"\)/)
    assert.doesNotMatch(body, /\.from\("study_cycle_items"\)/)
    assert.match(body, /const reconcile = await reconcileCycleProgress\(\)/)
    assert.match(body, /if \(!reconcile\.success\)/)
  })
})

describe("Achado 2 — serviço interno não é Server Action e contexto de auditoria é propagado", () => {
  const service = readSrc("src/application/study-cycle/cycle-study-registration.service.ts")
  const actions = readSrc("src/application/study-cycle/study-cycle.actions.ts")

  it("cycle-study-registration.service.ts NÃO declara 'use server'", () => {
    const firstStatement = service.trimStart().split(/\r?\n/)[0]?.trim()
    assert.notEqual(firstStatement, '"use server"')
    assert.notEqual(firstStatement, "'use server'")
    assert.doesNotMatch(service, /^\s*["']use server["']\s*;?\s*$/m)
  })

  it("ações auditadas passam o action correto para getUser/getEffectiveUserId", () => {
    assert.match(fnBody(actions, "export async function createCycleAction("), /getUser\(\{\s*action:\s*"CREATE_CYCLE"\s*\}\)/)
    assert.match(
      fnBody(actions, "export async function registerCycleStudyProgressAction("),
      /getUser\(\{\s*action:\s*"REGISTER_CYCLE_PROGRESS"\s*\}\)/,
    )
    assert.match(
      fnBody(actions, "export async function reconcileCycleProgressAction("),
      /getUser\(\{\s*action:\s*"RECONCILE_CYCLE_PROGRESS"\s*\}\)/,
    )
  })

  it("rebuildActiveCycleProgress recebe auditContext opcional e o encaminha a getEffectiveUserId", () => {
    assert.match(
      service,
      /export async function rebuildActiveCycleProgress\(\s*auditContext\?: SupportAuditContext\s*\)/,
    )
    const body = fnBody(service, "export async function rebuildActiveCycleProgress(")
    assert.match(body, /getEffectiveUserId\(supabase, auditContext\)/)
  })

  it("registerStudyToCycle e registerStudiesToCycleBatch extraem auditContext do input", () => {
    assert.match(service, /function extractAuditContext\(input: unknown\): SupportAuditContext \| undefined/)
    const single = fnBody(service, "export async function registerStudyToCycle(")
    assert.match(single, /rebuildActiveCycleProgress\(extractAuditContext\(input\)\)/)
    const batch = fnBody(service, "export async function registerStudiesToCycleBatch(")
    assert.match(batch, /rebuildActiveCycleProgress\(extractAuditContext\(input\)\)/)
  })

  it("skip/conclude continuam delegando ao rebuild central sem auditContext duplicado", () => {
    const skip = fnBody(service, "export async function skipCurrentCycleItem(")
    assert.match(skip, /await rebuildActiveCycleProgress\(\)/)
    const conclude = fnBody(service, "export async function concludeCurrentCycleRound(")
    assert.match(conclude, /await rebuildActiveCycleProgress\(\)/)
  })

  it("ações não passam auditContext para o serviço interno (um único registro por requisição)", () => {
    const register = fnBody(actions, "export async function registerCycleStudyProgressAction(")
    const registerCall = register.match(/registerStudyToCycle\(\{[\s\S]*?\}\)/)?.[0] ?? ""
    assert.ok(registerCall.length > 0)
    assert.doesNotMatch(registerCall, /auditContext/)
    const update = fnBody(actions, "export async function updateFullCycleAction(")
    assert.match(update, /await reconcileCycleProgress\(\)/)
    const reconcile = fnBody(actions, "export async function reconcileCycleProgressAction(")
    assert.match(reconcile, /await reconcileCycleProgress\(\)/)
  })
})
