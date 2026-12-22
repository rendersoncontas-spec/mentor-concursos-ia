import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import type { SupabaseClient } from "@supabase/supabase-js"

import type { SimuladoRecordInput } from "@/domain/simulados/types"
import { FakeReviewDb } from "@/lib/testing/fake-review-db"

import { persistSimuladoFinalization } from "./simulado-finalize"
import { saveSimuladoRecord } from "./simulado-record-persistence"

/**
 * A2 frente 5 — varredura de sucesso falso na partição Biblioteca +
 * actions restantes (conquistas, simulados, metas, notas, grupos).
 * Nenhuma escrita devolve sucesso sem conferir linhas afetadas; sucesso
 * parcial pós-escrita vira warning, não erro duplicável.
 */

const client = (db: FakeReviewDb) => db as unknown as SupabaseClient

describe("A2 frente 5 — finalização confere a agregação por disciplina", () => {
  it("falha ao gravar a agregação: FAILED, volta a IN_PROGRESS e o retry finaliza", async () => {
    const db = new FakeReviewDb(
      {
        simulados: [{ id: "sim-1", user_id: "user-a", status: "IN_PROGRESS", finished_at: null }],
        simulado_disciplines: [],
        question_attempts: [],
      },
      [],
    )
    const input = {
      userId: "user-a",
      simuladoId: "sim-1",
      headerStatus: "IN_PROGRESS",
      finishedUpdate: { status: "FINISHED" as const, finished_at: "2026-12-22T12:00:00.000Z" },
      disciplineRows: [
        { simulado_id: "sim-1", user_id: "user-a", discipline_name: "Português", questions_count: 4 },
      ],
      attempts: [],
    }
    db.failOn({ table: "simulado_disciplines", method: "insert", times: 1 })
    const failed = await persistSimuladoFinalization(client(db), input)
    assert.equal(failed.status, "FAILED")
    assert.equal(db.table("simulados")[0]?.["status"], "IN_PROGRESS")
    assert.equal(db.table("simulado_disciplines").length, 0)

    const retried = await persistSimuladoFinalization(client(db), input)
    assert.equal(retried.status, "FINALIZED")
    assert.equal(db.table("simulado_disciplines").length, 1)
  })
})

describe("A2 frente 5 — registro manual: parcial pós-escrita é warning", () => {
  const PT = "11111111-1111-4111-8111-111111111111"
  const CT = "22222222-2222-4222-8222-222222222222"
  const REQ = "33333333-3333-4333-8333-333333333333"
  const input = (overrides: Partial<SimuladoRecordInput> = {}): SimuladoRecordInput => ({
    name: "Simulado 1",
    examName: "Receita",
    roleName: "Auditor",
    simuladoDate: "2026-09-20",
    source: "TEC",
    exam_board: "FGV",
    totalQuestions: 40,
    totalCorrect: 28,
    totalWrong: 12,
    totalBlank: 0,
    scoringRule: "PERCENTUAL",
    subjects: [
      { disciplineId: PT, disciplineName: "Português", questionsCount: 20, correctCount: 16, wrongCount: 4 },
      { disciplineId: CT, disciplineName: "Contabilidade", questionsCount: 20, correctCount: 12, wrongCount: 8 },
    ],
    ...overrides,
  })

  it("matérias antigas não removidas: atualizado com warning, sem erro duplicável", async () => {
    const db = new FakeReviewDb(
      {
        simulados: [],
        simulado_disciplines: [],
        disciplines: [
          { id: PT, name: "Língua Portuguesa" },
          { id: CT, name: "Contabilidade Geral" },
        ],
      },
      [{ table: "simulados", columns: ["id"] }],
    )
    const created = await saveSimuladoRecord(client(db), "user-a", input({ requestId: REQ }), "2026-12-22")
    assert.equal(created.error, null)

    db.failOn({ table: "simulado_disciplines", method: "delete", times: 1 })
    const updated = await saveSimuladoRecord(
      client(db),
      "user-a",
      input({ id: REQ, name: "Simulado 1 (corrigido)" }),
      "2026-12-22",
    )
    assert.equal(updated.error, null)
    assert.ok(updated.data)
    assert.match(updated.warning ?? "", /matérias antigas/)
    assert.equal(db.table("simulados")[0]?.["name"], "Simulado 1 (corrigido)")
  })
})

describe("A2 frente 5 — wiring das actions restantes da partição", () => {
  const read = (rel: string) => readFileSync(rel, "utf-8")

  it("metas: UPDATE confere linha e pós-escrita vira warning", () => {
    const src = read("src/application/dashboard/goals.action.ts")
    assert.match(src, /updated\.length === 0/)
    assert.match(src, /warning: "Metas salvas/)
  })

  it("notas: fallback e exclusão conferem linhas, já excluída é aviso", () => {
    const src = read("src/application/notes/notes.actions.ts")
    assert.match(src, /updatedProfile\.length === 0/)
    assert.match(src, /deletedFromTable/)
    assert.match(src, /alreadyDeleted: true/)
    assert.match(src, /já não estava mais aqui/)
  })

  it("grupos: sair/apagar conferem linhas removidas", () => {
    const src = read("src/application/study-groups/study-group.actions.ts")
    assert.match(src, /Você já não estava neste grupo/)
    assert.match(src, /Esse grupo já não estava mais aqui/)
    assert.match(src, /\.eq\("owner_id", user\.id\)/)
  })

  it("simulados: criar/salvar respostas/excluir/cancelar/lista conferem linhas", () => {
    const src = read("src/application/simulados/simulados.actions.ts")
    assert.match(src, /insertedItems\.length !== items\.length/)
    assert.match(src, /savedRows\.length !== expectedRows/)
    assert.match(src, /Esse simulado já não estava mais aqui/)
    assert.match(src, /já foi finalizado e não pode ser cancelado/)
    assert.match(src, /item não gravado/)
  })

  it("registros: já excluído é aviso e pós-escrita é warning", () => {
    const src = read("src/application/simulados/simulado-records.actions.ts")
    assert.match(src, /alreadyDeleted: true/)
    assert.match(src, /Simulado salvo, mas as telas\/revisões/)
    assert.match(src, /Simulado excluído, mas as telas/)
  })
})
