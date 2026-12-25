import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import type { SupabaseClient } from "@supabase/supabase-js"

import type { SimuladoRecordInput } from "@/domain/simulados/types"
import { FakeReviewDb } from "@/lib/testing/fake-review-db"

import { saveSimuladoAnswers } from "./simulado-autosave"
import {
  buildSimuladoAttemptRows,
  persistSimuladoFinalization,
  type FinalizeSimuladoInput,
} from "./simulado-finalize"
import { saveSimuladoRecord } from "./simulado-record-persistence"

// Fase 2A item 1 — integridade transacional dos simulados.
// O FakeReviewDb não tem rpc(): sem ela, o código cai no caminho legado
// (migration pendente), que é o que estes testes exercitam de verdade. O
// caminho RPC é testado com um stub que simula os retornos da função do
// banco; a transação em si (trava FOR UPDATE, ON CONFLICT) está na migration
// e é travada por wiring no fim deste arquivo.

const A = "user-a"
const SIM = "sim-1"
const PT = "11111111-1111-4111-8111-111111111111"
const CT = "22222222-2222-4222-8222-222222222222"
const REQ = "33333333-3333-4333-8333-333333333333"

const client = (db: FakeReviewDb) => db as unknown as SupabaseClient

function withRpc(
  db: FakeReviewDb,
  handler: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown },
): SupabaseClient {
  const wrapped = Object.create(db) as FakeReviewDb & {
    rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
  }
  wrapped.rpc = async (name, args) => handler(name, args)
  return wrapped as unknown as SupabaseClient
}

describe("Fase 2A — autosave não grava depois de finalizado nem troca questão", () => {
  function db(status: string) {
    return new FakeReviewDb(
      {
        simulados: [{ id: SIM, user_id: A, status }],
        simulado_questions: [
          { simulado_id: SIM, user_id: A, order_index: 0, question_id: "q1", selected_answer: null, is_marked: false, answered: false, response_time_seconds: null },
          { simulado_id: SIM, user_id: A, order_index: 1, question_id: "q2", selected_answer: "A", is_marked: false, answered: true, response_time_seconds: 10 },
        ],
      },
      [],
    )
  }
  const batch = [
    { orderIndex: 0, questionId: "q1", selected: "B", marked: true, responseTimeSeconds: 30 },
  ]

  it("simulado em andamento: grava resposta/marcação da questão da posição", async () => {
    const d = db("IN_PROGRESS")
    const res = await saveSimuladoAnswers(client(d), A, SIM, batch)
    assert.equal(res.error, null)
    assert.equal(res.savedRows.length, res.expectedRows)
    const [q1] = d.table("simulado_questions")
    assert.equal(q1?.["selected_answer"], "B")
    assert.equal(q1?.["is_marked"], true)
    assert.equal(q1?.["question_id"], "q1")
  })

  it("simulado finalizado: nada é gravado", async () => {
    const d = db("FINISHED")
    const res = await saveSimuladoAnswers(client(d), A, SIM, batch)
    assert.match(res.error ?? "", /já finalizado/)
    assert.equal(d.table("simulado_questions")[0]?.["selected_answer"], null)
    assert.equal(d.requests.filter((r) => r.method === "update").length, 0)
  })

  it("lote tentando trocar a questão da posição é recusado sem gravar nada", async () => {
    const d = db("IN_PROGRESS")
    const res = await saveSimuladoAnswers(client(d), A, SIM, [
      { orderIndex: 0, questionId: "q2", selected: "C", marked: false, responseTimeSeconds: 5 },
      { orderIndex: 1, questionId: "q2", selected: "C", marked: false, responseTimeSeconds: 5 },
    ])
    assert.match(res.error ?? "", /questões do simulado mudaram/)
    assert.equal(d.table("simulado_questions")[0]?.["question_id"], "q1")
    assert.equal(d.table("simulado_questions")[1]?.["selected_answer"], "A")
    assert.equal(d.requests.filter((r) => r.method === "update").length, 0)
  })

  it("RPC presente: 'closed'/'mismatch' não caem no legado", async () => {
    const d = db("IN_PROGRESS")
    for (const [data, pattern] of [
      ["closed", /já finalizado/],
      ["mismatch", /questões do simulado mudaram/],
    ] as const) {
      const res = await saveSimuladoAnswers(
        withRpc(d, () => ({ data, error: null })),
        A,
        SIM,
        batch,
      )
      assert.match(res.error ?? "", pattern)
    }
    assert.equal(d.requests.length, 0, "nenhuma escrita legada por cima da RPC")
  })

  it("RPC com erro que não é 'ausente' não vira fallback legado", async () => {
    const d = db("IN_PROGRESS")
    const res = await saveSimuladoAnswers(
      withRpc(d, () => ({ data: null, error: { code: "42501", message: "rls" } })),
      A,
      SIM,
      batch,
    )
    assert.ok(res.error)
    assert.equal(d.requests.length, 0)
  })
})

describe("Fase 2A — finalização atômica/idempotente e reparável", () => {
  const corrected = [
    { questionId: "q1", answered: true, isCorrect: true, selectedAnswer: "A", responseTimeSeconds: 40 },
    { questionId: "q2", answered: true, isCorrect: false, selectedAnswer: "C", responseTimeSeconds: 75 },
  ]
  function input(headerStatus: string): FinalizeSimuladoInput {
    return {
      userId: A,
      simuladoId: SIM,
      headerStatus,
      finishedUpdate: { status: "FINISHED", finished_at: "2026-12-25T12:00:00.000Z", total_questions: 2 },
      disciplineRows: [{ simulado_id: SIM, user_id: A, discipline_name: "Português", questions_count: 2 }],
      attempts: buildSimuladoAttemptRows(corrected, A, SIM),
    }
  }
  function db(status: string) {
    return new FakeReviewDb(
      {
        simulados: [{ id: SIM, user_id: A, status, finished_at: null }],
        simulado_disciplines: [],
        question_attempts: [],
      },
      [],
    )
  }

  it("tentativas carregam o simulado_id (trava única do reparo)", () => {
    for (const row of buildSimuladoAttemptRows(corrected, A, SIM)) {
      assert.equal(row.simulado_id, SIM)
    }
  })

  it("FINISHED sem tentativas: retry chama a RPC e o reparo confirma como FINALIZED", async () => {
    const d = db("FINISHED")
    const calls: string[] = []
    const out = await persistSimuladoFinalization(
      withRpc(d, (name) => {
        calls.push(name)
        return { data: "repaired", error: null }
      }),
      input("FINISHED"),
    )
    assert.equal(out.status, "FINALIZED")
    assert.deepEqual(calls, ["finalize_simulado_atomic"])
  })

  it("FINISHED completo: RPC devolve 'already' e nada é regravado", async () => {
    const d = db("FINISHED")
    const out = await persistSimuladoFinalization(
      withRpc(d, () => ({ data: "already", error: null })),
      input("FINISHED"),
    )
    assert.equal(out.status, "ALREADY_CLOSED")
    assert.equal(d.requests.filter((r) => r.method !== "select").length, 0)
  })

  it("CANCELED nem chama a RPC", async () => {
    const d = db("CANCELED")
    let called = false
    const out = await persistSimuladoFinalization(
      withRpc(d, () => {
        called = true
        return { data: "finalized", error: null }
      }),
      input("CANCELED"),
    )
    assert.equal(out.status, "ALREADY_CLOSED")
    assert.equal(called, false)
  })

  it("RPC ausente (PGRST202): legado finaliza sem enviar simulado_id", async () => {
    const d = db("IN_PROGRESS")
    const out = await persistSimuladoFinalization(
      withRpc(d, () => ({
        data: null,
        error: { code: "PGRST202", message: "Could not find the function finalize_simulado_atomic in the schema cache" },
      })),
      input("IN_PROGRESS"),
    )
    assert.equal(out.status, "FINALIZED")
    assert.equal(d.table("question_attempts").length, 2)
    assert.equal(d.table("question_attempts")[0]?.["simulado_id"], undefined)
  })

  it("erro da RPC não cai no legado (não duplica por cima de transação ambígua)", async () => {
    const d = db("IN_PROGRESS")
    const out = await persistSimuladoFinalization(
      withRpc(d, () => ({ data: null, error: { code: "40001", message: "serialization" } })),
      input("IN_PROGRESS"),
    )
    assert.equal(out.status, "FAILED")
    assert.equal(d.table("simulados")[0]?.["status"], "IN_PROGRESS")
    assert.equal(d.table("question_attempts").length, 0)
  })
})

describe("Fase 2A — registro manual: edição concorrente e corrida idempotente", () => {
  function db() {
    return new FakeReviewDb(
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
  }
  function input(overrides: Partial<SimuladoRecordInput> = {}): SimuladoRecordInput {
    return {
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
    }
  }

  it("duas edições concorrentes: uma grava, a outra recebe conflito, matérias não misturam", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), "2026-12-25")

    const onlyPt = input({
      id: REQ,
      name: "Edição PT",
      totalQuestions: 20,
      totalCorrect: 16,
      totalWrong: 4,
      subjects: [
        { disciplineId: PT, disciplineName: "Português", questionsCount: 20, correctCount: 16, wrongCount: 4 },
      ],
    })
    const onlyCt = input({
      id: REQ,
      name: "Edição CT",
      totalQuestions: 20,
      totalCorrect: 12,
      totalWrong: 8,
      subjects: [
        { disciplineId: CT, disciplineName: "Contabilidade", questionsCount: 20, correctCount: 12, wrongCount: 8 },
      ],
    })
    const results = await Promise.all([
      saveSimuladoRecord(client(d), A, onlyPt, "2026-12-25"),
      saveSimuladoRecord(client(d), A, onlyCt, "2026-12-25"),
    ])

    const winners = results.filter((r) => r.error === null)
    const losers = results.filter((r) => r.error !== null)
    assert.equal(winners.length, 1, "exatamente uma edição grava")
    assert.equal(losers.length, 1)
    assert.match(losers[0]?.error ?? "", /alterado em outra tela/)
    // Matérias finais = só as do vencedor (1 matéria), nunca a mistura das duas.
    assert.equal(d.table("simulado_disciplines").length, 1)
    const winnerName = d.table("simulados")[0]?.["name"]
    const subjectName = d.table("simulado_disciplines")[0]?.["discipline_name"]
    assert.equal(
      subjectName,
      winnerName === "Edição PT" ? "Língua Portuguesa" : "Contabilidade Geral",
      "cabeçalho e matérias são da mesma edição",
    )
  })

  it("corrida de criação: 23505 com registro incompleto NÃO confirma sucesso", async () => {
    const d = db()
    const supabase = withRpc(d, () => {
      // O "vencedor" gravou só o cabeçalho e ainda pode desfazer.
      d.rows("simulados").push({ id: REQ, user_id: A, mode: null, status: "FINISHED" })
      return { data: null, error: { code: "23505", message: "duplicate key" } }
    })
    const res = await saveSimuladoRecord(supabase, A, input({ requestId: REQ }), "2026-12-25")
    assert.equal(res.data, null)
    assert.match(res.error ?? "", /ainda está sendo registrado/)
  })

  it("corrida de criação: 23505 com registro completo confirma (idempotente)", async () => {
    const d = db()
    const supabase = withRpc(d, () => {
      d.rows("simulados").push({ id: REQ, user_id: A, mode: null, status: "FINISHED" })
      d.rows("simulado_disciplines").push(
        { id: "s1", simulado_id: REQ, user_id: A, discipline_name: "Língua Portuguesa" },
        { id: "s2", simulado_id: REQ, user_id: A, discipline_name: "Contabilidade Geral" },
      )
      return { data: null, error: { code: "23505", message: "duplicate key" } }
    })
    const res = await saveSimuladoRecord(supabase, A, input({ requestId: REQ }), "2026-12-25")
    assert.equal(res.error, null)
    assert.equal(res.data?.id, REQ)
  })

  it("reenvio idempotente com conflito da RPC e registro completo confirma", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), "2026-12-25")
    const supabase = withRpc(d, () => ({ data: "conflict", error: null }))
    const res = await saveSimuladoRecord(supabase, A, input({ requestId: REQ }), "2026-12-25")
    assert.equal(res.error, null)
    assert.equal(res.data?.id, REQ)
    assert.equal(d.table("simulado_disciplines").length, 2, "nada duplicado")
  })

  it("edição explícita com conflito da RPC é erro, não sucesso", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), "2026-12-25")
    const supabase = withRpc(d, () => ({ data: "conflict", error: null }))
    const res = await saveSimuladoRecord(supabase, A, input({ id: REQ }), "2026-12-25")
    assert.equal(res.data, null)
    assert.match(res.error ?? "", /alterado em outra tela/)
  })
})

describe("Fase 2A — wiring da migration", () => {
  const sql = readFileSync(
    "supabase/migrations/20261225_fase2a_simulados_revisao.sql",
    "utf-8",
  )

  it("autosave e finalização travam a mesma linha (FOR UPDATE)", () => {
    assert.ok(sql.includes("save_simulado_answers_atomic"))
    assert.ok(sql.includes("finalize_simulado_atomic"))
    assert.ok((sql.match(/FOR UPDATE/g) ?? []).length >= 3)
    assert.ok(sql.includes("v_status <> 'IN_PROGRESS'"))
  })

  it("tentativas têm trava única por simulado e reparo não duplica", () => {
    assert.ok(sql.includes("uq_question_attempts_simulado_question"))
    assert.ok(sql.includes("attempts_recorded_at"))
    assert.ok(sql.includes("ON CONFLICT (simulado_id, question_id)"))
    assert.ok(sql.includes("'repaired'"))
  })

  it("registro manual usa CAS por updated_at e revisão tem trava única por sessão", () => {
    assert.ok(sql.includes("save_simulado_record_atomic"))
    assert.ok(sql.includes("IS DISTINCT FROM p_expected_updated_at"))
    assert.ok(sql.includes("uq_study_history_review_session"))
    assert.ok(sql.includes("study_history_client_operation_id_idx"))
  })

  it("RPCs são SECURITY INVOKER e sem EXECUTE para PUBLIC", () => {
    assert.equal((sql.match(/\nSECURITY INVOKER/g) ?? []).length, 3)
    assert.equal((sql.match(/REVOKE ALL ON FUNCTION/g) ?? []).length, 3)
  })
})
