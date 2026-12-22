// ============================================================================
// A0 item 1 — PLANO ATIVO ÚNICO: arquivar o anterior ANTES de inserir/ativar
// o novo, em TODOS os caminhos (wiring: inspeção de fonte, padrão do repo).
//
// Contexto: o índice parcial uq_study_plans_single_active (migration g14)
// permite no máximo 1 plano ACTIVE por usuário e não é deferível — ativar/
// inserir o novo antes de arquivar o anterior viola a unicidade na hora
// (23505) sempre que já existe um plano ativo. A ordem antiga existia em:
//   * activatePlanAction e togglePausePlanAction (retomar): ativavam o
//     alvo primeiro e desativavam os demais depois;
//   * RPC generate_study_plan_atomic na versão do P0
//     (20261222_p0_rpc_target_id): inseria ACTIVE e arquivava depois
//     (regressão do archive-first do g14 ao reescrever a função).
// Correção: archive-first em tudo — helper activatePlanArchiveFirst nas
// actions, createCycleStudyPlan já arquivava antes (agora confere o erro e
// restaura em falha), duplicar nasce INATIVO e a RPC volta a arquivar
// antes do INSERT na migration 20261222_a0_... (target_id do P0 mantido).
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const listPlans = readFileSync(
  "src/application/study-plan/list-plans.action.ts",
  "utf8",
)
const service = readFileSync(
  "src/application/study-plan/study-plan.service.ts",
  "utf8",
)
const generateAction = readFileSync(
  "src/application/study-plan/generate-study-plan.action.ts",
  "utf8",
)
const a0Migration = readFileSync(
  "supabase/migrations/20261222_a0_single_active_plan_archive_first.sql",
  "utf8",
)

/** Recorta uma função exportada até a próxima exportação (ou fim do arquivo). */
function extractExported(source: string, signature: string): string {
  const start = source.indexOf(signature)
  assert.ok(start !== -1, signature + " deve existir")
  const next = source.indexOf("export async function", start + signature.length)
  return source.slice(start, next === -1 ? source.length : next)
}

/** Recorta uma função até a chave de fechamento na coluna 0. */
function extractFunction(source: string, signature: string): string {
  const start = source.indexOf(signature)
  assert.ok(start !== -1, signature + " deve existir")
  const end = source.indexOf("\n}\n", start + signature.length)
  assert.ok(end !== -1, signature + " deve fechar na coluna 0")
  return source.slice(start, end + 2)
}

function assertOrder(body: string, first: string, second: string, label: string) {
  const firstIdx = body.indexOf(first)
  const secondIdx = body.indexOf(second)
  assert.ok(firstIdx !== -1, label + ": deve conter " + first)
  assert.ok(secondIdx !== -1, label + ": deve conter " + second)
  assert.ok(
    firstIdx < secondIdx,
    label + ": " + first + " deve vir ANTES de " + second + " (archive-first A0)",
  )
}

describe("A0 — ativar/retomar arquiva o anterior antes de ativar o novo", () => {
  it("helper confere o alvo, arquiva o ativo anterior e só então ativa", () => {
    const helper = extractFunction(listPlans, "async function activatePlanArchiveFirst(")
    // 1) conferência do alvo (id inválido não muda nada) antes de arquivar
    assertOrder(helper, ".maybeSingle()", 'status: "ARCHIVED"', "helper A0")
    // 2) arquivamento do anterior antes da ativação do alvo
    assertOrder(helper, 'status: "ARCHIVED"', 'status: "ACTIVE"', "helper A0")
    // arquivamento escopado ao anterior ATIVO, nunca ao próprio alvo
    assert.ok(helper.includes('.eq("active", true)'))
    assert.ok(helper.includes('.neq("id", planId)'))
    // compensação: falha na ativação restaura o anterior (zero ativos, não)
    assert.ok(helper.includes("previousActiveIds"))
    assert.ok(helper.includes('.in("id", previousActiveIds)'))
  })

  it("activatePlanAction usa o helper e não ativa direto antes de arquivar", () => {
    const body = extractExported(listPlans, "export async function activatePlanAction")
    assert.ok(body.includes("activatePlanArchiveFirst(supabase, effectiveUserId, planId)"))
    assert.ok(!body.includes(".update({ active: true"))
  })

  it("togglePausePlanAction (retomar) usa o helper limpando paused_at", () => {
    const body = extractExported(listPlans, "export async function togglePausePlanAction")
    assert.ok(body.includes("activatePlanArchiveFirst(supabase, effectiveUserId, planId, {"))
    assert.ok(body.includes("clearPausedAt: true"))
    assert.ok(!body.includes(".update({ active: true"))
  })
})

describe("A0 — duplicar não ativa (nasce inativo, sem violar o índice)", () => {
  it("duplicatePlanAction insere ARCHIVED/active:false, nunca ACTIVE", () => {
    const body = extractExported(listPlans, "export async function duplicatePlanAction")
    assert.ok(body.includes("active: false"))
    assert.ok(body.includes('status: "ARCHIVED"'))
    assert.ok(!body.includes("active: true"))
  })
})

describe("A0 — gerar plano: RPC archive-first + target_id (P0 preservado)", () => {
  it("migration A0 arquiva antes do INSERT e mantém target_id no INSERT", () => {
    assertOrder(
      a0Migration,
      "SET active = false, status = 'ARCHIVED'",
      "INSERT INTO public.study_plans",
      "migration A0",
    )
    // sem o arquivamento pós-insert da regressão do P0/g21
    assert.ok(!a0Migration.includes("id <> v_plan_id"))
    // P0-1: vínculo com o concurso no mesmo INSERT, legado NULL continua
    assert.ok(a0Migration.includes("user_id, target_id,"))
    assert.ok(a0Migration.includes("v_user, v_target_id,"))
    // garantia de plano ativo único no banco
    assert.ok(
      a0Migration.includes(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_study_plans_single_active",
      ),
    )
    assert.ok(a0Migration.includes("WHERE active IS TRUE"))
  })

  it("geração no código persiste só via RPC atômica (sem insert direto)", () => {
    const persist = extractFunction(
      service,
      "export async function persistStudyPlanDraftAtomic(",
    )
    assert.ok(persist.includes('.rpc("generate_study_plan_atomic"'))
    assert.ok(!persist.includes('.from("study_plans")'))
    // a action de geração não escreve em study_plans por fora da RPC
    assert.ok(!generateAction.includes('.from("study_plans")'))
  })
})

describe("A0 — ciclo rotativo arquiva antes de inserir, com erro conferido", () => {
  it("createCycleStudyPlan: archive (com erro) antes do INSERT ACTIVE", () => {
    const body = extractFunction(service, "export async function createCycleStudyPlan(")
    assertOrder(body, 'status: "ARCHIVED", archived_at', ".insert({ ...planInsert", "ciclo A0")
    // erro do arquivamento aborta antes de inserir (não é mais ignorado)
    assertOrder(body, "if (archiveError)", ".insert({ ...planInsert", "ciclo A0")
    // insert que falha restaura o anterior arquivado
    assert.ok(body.includes("previousActiveIds"))
    assert.ok(body.includes('.in("id", previousActiveIds)'))
    // P0-1 no ciclo: vínculo com o concurso ativo no INSERT
    assert.ok(body.includes("target_id: activeTarget?.id ?? null"))
  })
})
