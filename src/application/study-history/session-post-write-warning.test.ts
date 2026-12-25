// ─────────────────────────────────────────────────────────────────────────────
// Fase A2 (frente sessões) — sucesso parcial como aviso nas actions de
// sessão/histórico e sucesso só com linhas afetadas conferidas.
//
// Mesmo padrão já corrigido no excluir sessão da P1 (contrato
// { error, deleted, warning }), agora travado para: iniciar, finalizar,
// editar, cancelar, salvar/excluir manual do calendário, importar lote e
// excluir importações. Falha posterior à escrita confirmada (ciclo,
// planejamento semanal, vínculo, revalidação, cache) é `warning` visível
// com sucesso — nunca `error`, que fazia repetir e duplicar. Update/delete
// sem linha afetada é erro honesto, nunca sucesso falso.
// ─────────────────────────────────────────────────────────────────────────────

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

import { finishStudySession, updateStudySession } from "./study-history.service"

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

/** Supabase falso mínimo: .single() devolve os resultados da fila, em ordem. */
function fakeSupabaseSingles(results: { data: unknown; error: unknown }[]) {
  const queue = [...results]
  const builder: Record<string, unknown> = {}
  for (const method of ["select", "update", "insert", "delete", "eq", "gte", "lte", "contains", "not", "is"]) {
    builder[method] = () => builder
  }
  builder["single"] = () => Promise.resolve(queue.shift() ?? { data: null, error: null })
  builder["maybeSingle"] = () => Promise.resolve(queue.shift() ?? { data: null, error: null })
  return { from: () => builder } as never
}

describe("updateStudySession/finishStudySession — sem linha não é sucesso (Fase A2)", () => {
  it("editar sessão inexistente/de outro usuário lança erro honesto", async () => {
    const supabase = fakeSupabaseSingles([
      { data: null, error: { code: "PGRST116", message: "no rows" } },
    ])
    await assert.rejects(
      () => updateStudySession(supabase, "usuario-1", "sessao-de-outro", { notes: "x" }),
      /não encontrada ou você não tem permissão para atualizá-la/,
    )
  })

  it("editar sem linha retornada (sem erro) também não é sucesso falso", async () => {
    const supabase = fakeSupabaseSingles([{ data: null, error: null }])
    await assert.rejects(
      () => updateStudySession(supabase, "usuario-1", "sessao-1", { notes: "x" }),
      /não encontrada ou você não tem permissão para atualizá-la/,
    )
  })

  it("finalizar com UPDATE sem linha afetada lança erro honesto", async () => {
    const supabase = fakeSupabaseSingles([
      {
        data: { started_at: new Date(Date.now() - 30 * 60000).toISOString(), planned_minutes: 30 },
        error: null,
      },
      // UPDATE com CAS (.is finished_at null) sem linha afetada: maybeSingle
      // devolve data null sem erro; a releitura também não acha a sessão.
      { data: null, error: null },
      { data: null, error: null },
    ])
    await assert.rejects(
      () => finishStudySession(supabase, "usuario-1", "sessao-1", {}),
      /não encontrada ou você não tem permissão para finalizá-la/,
    )
  })
})

describe("study-history.actions — falha pós-escrita é warning (wiring, Fase A2)", () => {
  const actions = readSource("src/application/study-history/study-history.actions.ts")

  const cases: [string, string][] = [
    ["export async function startStudySessionAction", "export async function finishStudySessionAction"],
    ["export async function finishStudySessionAction", "export async function updateStudySessionAction"],
    ["export async function updateStudySessionAction", "export type DeleteStudySessionResult"],
    ["export async function cancelStudySessionAction", "export type DailyTotal"],
    ["export async function saveManualStudyTimeAction", "export async function deleteManualStudyTimeAction"],
    ["export async function deleteManualStudyTimeAction", "export async function getDisciplinesForCalendarAction"],
  ]

  for (const [start, end] of cases) {
    it(`${start.replace("export async function ", "")}: warning no sucesso, ciclo fora do error`, () => {
      const body = sliceBetween(actions, start, end)
      assert.match(body, /warning: warnings\.length > 0/)
      assert.equal(
        /error: cycleResult\.success/.test(body),
        false,
        "o resultado do ciclo não pode voltar no campo error depois da escrita",
      )
      assert.match(body, /registerStudyToCycle\(/)
      assert.match(body, /for \(const path of HISTORY_PATHS\) revalidatePath\(path\)/)
    })
  }

  it("cancelar confere linhas apagadas antes de declarar sucesso", () => {
    const body = sliceBetween(
      actions,
      "export async function cancelStudySessionAction",
      "export type DailyTotal",
    )
    assert.match(body, /\.select\("id"\)/)
    assert.match(body, /deletedRows\.length === 0/)
    assert.match(body, /deleted: true/)
  })

  it("excluir manual confere linhas apagadas e devolve a contagem", () => {
    const body = sliceBetween(
      actions,
      "export async function deleteManualStudyTimeAction",
      "export async function getDisciplinesForCalendarAction",
    )
    assert.match(body, /query\.select\("id"\)/)
    assert.match(body, /deletedRows\.length === 0/)
    assert.match(body, /deleted: deletedRows\.length/)
  })
})

describe("import-history.actions — falha pós-escrita é warning (wiring, Fase A2)", () => {
  const actions = readSource("src/application/import-history/import-history.actions.ts")

  it("importar lote: vínculo/revalidação pós-insert são warning, não erro", () => {
    const body = sliceBetween(
      actions,
      "export async function importHistoryChunkAction",
      "export interface ImportBatchItem",
    )
    assert.match(body, /warning: warnings\.length > 0/)
    assert.equal(
      /success: false, error: `Erro ao vincular disciplinas/.test(body),
      false,
      "vínculo de disciplinas depois do insert não pode falhar a importação",
    )
  })

  it("excluir lote/tudo: ciclo pós-exclusão é warning com success:true", () => {
    for (const [start, end] of [
      ["export async function deleteImportBatchAction", "export async function deleteAllImportedAction"],
    ] as [string, string][]) {
      const body = sliceBetween(actions, start, end)
      assert.match(body, /warning: warnings\.length > 0/)
      assert.equal(/success: false,\s*deleted:/.test(body.replace(/\n\s*deleted: 0,/g, "")), false)
    }
    const all = actions.slice(actions.indexOf("export async function deleteAllImportedAction"))
    assert.match(all, /warning: warnings\.length > 0/)
    assert.equal(/error: `Dados importados excluídos, mas o ciclo/.test(all), false)
  })
})

describe("UI de sessão/histórico mostra o warning sem bloquear o sucesso (wiring)", () => {
  it("modal de registro: editar, cronômetro e manual exibem toast.warning", () => {
    const modal = readSource("src/features/study-session/components/study-register-modal.tsx")
    assert.match(modal, /if \(res\.warning\) toast\.warning\(res\.warning\)/)
    assert.match(modal, /if \(savedWarning\) toast\.warning\(savedWarning\)/)
  })

  it("provider repassa o warning do salvamento", () => {
    const provider = readSource("src/features/study-session/components/study-provider.tsx")
    assert.match(provider, /warning: res\.warning \?\? res\.cycleSyncError \?\? null/)
  })

  it("importação e manual do calendário exibem toast.warning", () => {
    const importModal = readSource("src/features/importacao/components/import-history-modal.tsx")
    assert.match(importModal, /if \(warning\) toast\.warning\(warning\)/)
    const manage = readSource("src/features/importacao/components/manage-imports-modal.tsx")
    assert.match(manage, /if \(res\.warning\) toast\.warning\(res\.warning\)/)
    const manual = readSource("src/features/dashboard/components/manual-study-time-modal.tsx")
    assert.match(manual, /if \(res\.warning\) toast\.warning\(res\.warning\)/)
  })
})
