import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Fase 2D item 6 — replan atomico/idempotente.
 * O SQL nao executa na suite (sem Postgres real); estes testes travam o
 * contrato servico <-> migration e as regressoes que motivaram a fase:
 * sucesso falso, delete-antes-de-insert, merge somado em corrida, undo que
 * nao desfazia merge e pull sem user_id/source_block_id.
 */

function read(...parts: string[]): string {
  return fs.readFileSync(path.join(process.cwd(), ...parts), "utf-8")
}

const service = read(
  "src",
  "application",
  "study-plan",
  "replan",
  "adaptive-replan.service.ts",
)
const sqlRaw = read("supabase", "migrations", "20261225_fase2d_replan.sql")
const sql = sqlRaw.replace(/--.*$/gm, "")

const RPCS = [
  "replan_apply_window",
  "replan_apply_redistribution",
  "replan_pull_pending",
  "replan_close_block",
  "replan_undo_event",
  "replan_set_auto_preference",
] as const

describe("Fase2D replan — migration", () => {
  it("cria as 6 RPCs SECURITY INVOKER com search_path fixo e grants fechados", () => {
    for (const rpc of RPCS) {
      assert.match(sql, new RegExp(`create or replace function public\\.${rpc}\\(`))
      assert.match(sql, new RegExp(`revoke all on function public\\.${rpc}\\(`))
      assert.match(sql, new RegExp(`grant execute on function public\\.${rpc}\\(`))
      // servico chama exatamente o nome criado na migration
      assert.ok(service.includes(`"${rpc}"`), `servico nao chama ${rpc}`)
    }
    assert.equal((sql.match(/security invoker/g) ?? []).length, RPCS.length)
    assert.equal((sql.match(/set search_path = public/g) ?? []).length, RPCS.length)
    assert.doesNotMatch(sql, /security definer/i)
    assert.doesNotMatch(sql, /grant execute[^;]*\bto (public|anon)\b/i)
  })

  it("e idempotente e nao apaga/altera dados existentes", () => {
    assert.doesNotMatch(sql, /drop table|truncate|alter table/i)
    // indices unicos best-effort: duplicata legada nao derruba a migration
    assert.match(sql, /exception when others then/)
    assert.match(sql, /uq_daily_blocks_base_plan_date_item/)
    assert.match(sql, /uq_daily_blocks_redist_source_date/)
    assert.match(sql, /uq_replan_events_operation_fingerprint/)
    // fingerprint so bloqueia enquanto nao revertido (desfazer libera reaplicar)
    assert.match(sql, /reverted_at is null/)
  })

  it("serializa corridas com advisory lock por usuario/plano", () => {
    assert.ok((sql.match(/pg_advisory_xact_lock/g) ?? []).length >= 5)
    assert.match(sql, /'replan:' \|\| p_user_id::text/)
  })
})

describe("Fase2D replan — janela diaria", () => {
  it("prune so apaga BASE pendente de hoje em diante (nunca redistribuido)", () => {
    assert.match(service, /b\.status === "PENDENTE" && b\.origin === "BASE"/)
    assert.match(sql, /origin = 'BASE'\s+and status = 'PENDENTE'\s+and scheduled_date >= p_today/)
  })

  it("insert BASE repetido e ignorado na RPC e erro legado propaga", () => {
    assert.match(sql, /where study_plan_id = p_plan_id\s+and scheduled_date = \(v_row ->> 'scheduled_date'\)::date\s+and item_id =/)
    assert.match(service, /ensure-window-unavailable/)
    // regressao: insert da janela nao pode mais ser so Sentry + segue
    assert.doesNotMatch(
      service,
      /step: "ensure_daily_window" \} \}\)\s*\}\s*\}\s*\/\/ -+\s*\/\/ Replanejamento/,
    )
  })

  it("update de duracao usa CAS e conflito desfaz a transacao", () => {
    assert.match(sql, /duration_minutes = \(v_row ->> 'expected_duration_minutes'\)::integer/)
    assert.match(sql, /conflito de duracao/)
    assert.match(service, /expected_duration_minutes: pb\.duration_minutes/)
  })
})

describe("Fase2D replan — redistribuicao", () => {
  it("evento + assignments atomicos com fingerprint anti-duplicacao", () => {
    assert.match(sql, /operation_fingerprint/)
    assert.match(sql, /'duplicate', true/)
    assert.match(service, /replanOperationFingerprint\(\[/)
    assert.match(service, /"redistribution"/)
  })

  it("merge e registrado no details para o desfazer decrementar", () => {
    assert.match(sql, /jsonb_build_object\('merges', v_merges\)/)
    assert.match(service, /merges: plannedMerges/)
  })

  it("critico precalcula a base antes de apagar e preserva concluidos", () => {
    assert.match(service, /computeWindowWrites\(/)
    assert.match(service, /preserved/)
    assert.match(sql, /status in \('PENDENTE', 'EM_ANDAMENTO'\)/)
    // legado sem migration nao apaga o futuro: redistribui sobre a janela
    assert.match(service, /critical_rebuild_deferred: true/)
    assert.doesNotMatch(service, /critical_rebuild_delete/)
  })

  it("falha de persistencia nao vira sucesso: ran false + pendencia mantida", () => {
    assert.ok((service.match(/reason: "persistence_error"/g) ?? []).length >= 3)
    assert.match(service, /A pendência foi mantida e pode tentar de novo/)
    // legado compensa o parcial (merges restaurados, inserts e evento apagados)
    assert.match(service, /Compensacao: desfaz o parcial/)
  })
})

describe("Fase2D replan — fechar bloco", () => {
  it("not_found nunca vira ok e retry preserva o primeiro fechamento", () => {
    assert.match(sql, /return 'not_found'/)
    assert.match(sql, /return 'already_closed'/)
    assert.match(service, /Bloco não encontrado para concluir/)
    assert.match(service, /already_closed/)
  })

  it("insert de fechamento leva user/plano/disciplina reais (regressao)", () => {
    const closeSection = service.slice(
      service.indexOf("export async function closeBlockManually"),
      service.indexOf("export async function undoLastReplanning"),
    )
    assert.match(closeSection, /user_id: userId/)
    assert.match(closeSection, /study_plan_id: loaded\.plan\.id/)
    assert.match(closeSection, /discipline_id: item\.discipline_id/)
    // erro de update/insert conferido, sem noop engolido
    assert.doesNotMatch(closeSection, /\/\* noop \*\//)
  })
})

describe("Fase2D replan — desfazer", () => {
  it("atomico: blocos + merges + futuro restaurado + reverted_at", () => {
    assert.match(sql, /details -> 'merges'/)
    assert.match(sql, /details -> 'deleted_future'/)
    assert.match(sql, /set reverted_at = now\(\)/)
    assert.match(sql, /return 'already_reverted'/)
  })

  it("ja desfeito e ok (retry seguro) e concluido nao some no desfazer", () => {
    assert.match(service, /already_reverted[\s\S]*?return \{ ok: true \}/)
    assert.match(service, /if \(event\.reverted_at\) return \{ ok: true \}/)
    assert.match(sql, /delete from public\.study_plan_daily_blocks\s+where replan_event_id = p_event_id\s+and user_id = p_user_id\s+and status in \('PENDENTE', 'EM_ANDAMENTO'\)/)
  })

  it("legado nao decrementa merge duas vezes em retry", () => {
    assert.match(service, /previous_duration/)
    assert.match(service, /nao decrementar de novo/)
  })
})

describe("Fase2D replan — puxar pendencia", () => {
  it("bloco de hoje leva user_id e source_block_id (regressao do insert quebrado)", () => {
    const pullSection = service.slice(service.indexOf("export async function pullPendingToToday"))
    assert.match(pullSection, /user_id: userId/)
    assert.match(pullSection, /source_block_id: target\.source_block_id/)
    // events nao tem coluna message: insert legado nao pode usa-la
    assert.doesNotMatch(pullSection, /message: `Manual/)
  })

  it("futuro so apaga depois do insert conferido, com snapshot p/ desfazer", () => {
    assert.match(sql, /'deleted_future', v_deleted_future/)
    const pullSection = service.slice(service.indexOf("export async function pullPendingToToday"))
    const insertAt = pullSection.indexOf("insertedIds.push")
    const deleteAt = pullSection.indexOf("deletedFuture.length > 0")
    assert.ok(insertAt > 0 && deleteAt > insertAt, "delete do futuro vem depois do insert")
    assert.match(pullSection, /Compensacao: remove hoje inserido, restaura futuro apagado/)
  })

  it("segunda puxada no mesmo dia nao duplica e sucesso exige minutos reais", () => {
    // redistribuido para hoje abate a pendencia recalculada
    assert.match(service, /r\.scheduled_date >= todayKey && r\.origin !== "BASE"/)
    assert.match(sqlRaw, /Ja puxado hoje para a mesma origem/)
    assert.match(service, /if \(pulledMinutes <= 0\)/)
    assert.doesNotMatch(service, /totalPulledMinutes/)
  })
})

describe("Fase2D replan — leituras e preferencia", () => {
  it("erro de leitura nao vira snapshot falso (plano/janela/sessoes)", () => {
    assert.match(service, /replan-plan-unavailable/)
    assert.match(service, /replan-window-unavailable/)
    assert.match(service, /replan-sessions-unavailable/)
    assert.doesNotMatch(service, /error \? \[\] : data/)
  })

  it("preferencia usa jsonb_set e erro de leitura nao vira padrao ON", () => {
    assert.match(sql, /jsonb_set\(/)
    assert.match(service, /replan-preference-unavailable/)
  })

  it("RPC ausente cai no legado; outro erro nao e mascarado como ausencia", () => {
    assert.match(service, /PGRST202/)
    assert.match(service, /isReplanRpcMissing/)
    assert.match(service, /could not find the function/)
  })
})
