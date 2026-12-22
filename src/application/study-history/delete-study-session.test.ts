// ─────────────────────────────────────────────────────────────────────────────
// P1 item 4 — excluir sessão do Histórico.
//
// Trava o contrato completo da exclusão:
// 1. Ownership: o service só apaga linha do próprio usuário e lança se nada
//    foi apagado (sessão inexistente/de outro usuário nunca vira sucesso).
// 2. Sucesso parcial: depois que a linha saiu, falha de ciclo/revalidação/
//    cache volta como `warning`, nunca como `error` — era isso que prendia
//    a tela num diálogo que sempre falhava na nova tentativa.
// 3. Revalidação central: HISTORY_PATHS cobre Dashboard, Histórico,
//    Estatísticas, Ranking e Conquistas (totais derivam de study_history).
// 4. Tela: confirmação antes, toast de erro/aviso/sucesso, remoção local
//    imediata (totais revertem) e trava contra clique duplo.
// ─────────────────────────────────────────────────────────────────────────────

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

import { HISTORY_PATHS } from "./study-history.constants"
import { deleteStudySession } from "./study-history.service"

const ROOT = process.cwd()

function readSource(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf-8")
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `marcador inicial não encontrado: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `marcador final não encontrado: ${endMarker}`)
  return source.slice(start, end)
}

/** Supabase falso mínimo: registra tabela/filtros e devolve o resultado dado. */
function fakeSupabase(result: { data: unknown; error: { message: string } | null }) {
  const calls: { table?: string; filters: [string, unknown][] } = { filters: [] }
  const builder = {
    delete() {
      return builder
    },
    eq(column: string, value: unknown) {
      calls.filters.push([column, value])
      return builder
    },
    select() {
      return Promise.resolve(result)
    },
  }
  const supabase = {
    from(table: string) {
      calls.table = table
      return builder
    },
  }
  return { supabase: supabase as never, calls }
}

describe("deleteStudySession (service)", () => {
  it("apaga só a sessão do próprio usuário (id + user_id)", async () => {
    const { supabase, calls } = fakeSupabase({ data: [{ id: "sessao-1" }], error: null })
    await deleteStudySession(supabase, "usuario-1", "sessao-1")
    assert.equal(calls.table, "study_history")
    assert.deepEqual(calls.filters, [
      ["id", "sessao-1"],
      ["user_id", "usuario-1"],
    ])
  })

  it("lança quando nada foi apagado (inexistente ou de outro usuário)", async () => {
    const { supabase } = fakeSupabase({ data: [], error: null })
    await assert.rejects(
      () => deleteStudySession(supabase, "usuario-1", "sessao-de-outro"),
      /não encontrada ou você não tem permissão/,
    )
  })

  it("propaga erro do banco em vez de fingir sucesso", async () => {
    const { supabase } = fakeSupabase({ data: null, error: { message: "falha de rede" } })
    await assert.rejects(
      () => deleteStudySession(supabase, "usuario-1", "sessao-1"),
      /Erro ao excluir sessão: falha de rede/,
    )
  })
})

describe("HISTORY_PATHS (revalidação após excluir)", () => {
  it("cobre Dashboard, Histórico, Estatísticas, Ranking e Conquistas", () => {
    for (const path of [
      "/dashboard",
      "/dashboard/history",
      "/estatisticas",
      "/ranking",
      "/conquistas",
    ]) {
      assert.ok(HISTORY_PATHS.includes(path), `HISTORY_PATHS precisa incluir ${path}`)
    }
  })
})

describe("deleteStudySessionAction (wiring)", () => {
  const actions = readSource("src/application/study-history/study-history.actions.ts")
  const body = sliceBetween(
    actions,
    "export async function deleteStudySessionAction",
    "export async function cancelStudySessionAction",
  )

  it("valida o id e exige usuário autenticado/efetivo", () => {
    assert.match(body, /sessionId\.trim\(\) === ""/)
    assert.match(body, /getEffectiveUserId\(supabase, \{ action: "DELETE_STUDY_SESSION"/)
    assert.match(body, /deleteStudySession\(supabase, effectiveUserId, sessionId\)/)
  })

  it("sincroniza o ciclo, revalida as rotas e invalida o cache de Estatísticas", () => {
    assert.match(body, /registerStudyToCycle\(/)
    assert.match(body, /for \(const path of HISTORY_PATHS\) revalidatePath\(path\)/)
    assert.match(body, /invalidateStatisticsCenterCache\(effectiveUserId\)/)
  })

  it("falha posterior à exclusão é warning com deleted:true, nunca error", () => {
    assert.match(body, /deleted: true/)
    assert.match(body, /warning: warnings\.length > 0/)
    assert.equal(
      /error: cycleResult\.success/.test(body),
      false,
      "o resultado do ciclo não pode voltar no campo error depois da exclusão",
    )
  })

  it("falha antes da exclusão é error com deleted:false", () => {
    assert.match(body, /deleted: false/)
  })
})

describe("HistoryView — exclusão (wiring)", () => {
  const view = readSource("src/features/history/components/history-view.tsx")
  const confirmBody = sliceBetween(
    view,
    "const confirmDeleteSession",
    "const handleClearFilters",
  )

  it("pede confirmação antes de excluir", () => {
    assert.match(view, /Excluir sessão de estudo\?/)
    assert.match(view, /open=\{pendingDeleteId !== null\}/)
  })

  it("erro mantém a sessão e avisa; warning avisa sem fingir falha", () => {
    assert.match(confirmBody, /toast\.error\("Erro ao excluir: "/)
    assert.match(confirmBody, /toast\.warning\(warning\)/)
    assert.match(confirmBody, /toast\.success\("Sessão excluída com sucesso"\)/)
  })

  it("remove da lista e do calendário na hora (totais revertem) e dá refresh", () => {
    assert.match(confirmBody, /setSessions\(\(prev\) => prev\.filter/)
    assert.match(confirmBody, /setMonthlySessions\(\(prev\) => prev\.filter/)
    assert.match(confirmBody, /router\.refresh\(\)/)
  })

  it("sessão já excluída sai da lista em vez de prender o diálogo (idempotência)", () => {
    assert.match(confirmBody, /error\.includes\("não encontrada"\)/)
  })

  it("trava síncrona contra clique duplo", () => {
    assert.match(confirmBody, /deletingSessionRef\.current/)
  })
})
