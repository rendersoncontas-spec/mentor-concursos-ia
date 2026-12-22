import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { SupabaseClient } from "@supabase/supabase-js"

import type { SimuladoRecordInput } from "@/domain/simulados/types"
import { FakeReviewDb } from "@/lib/testing/fake-review-db"

import { deleteSimuladoRecord, saveSimuladoRecord } from "./simulado-record-persistence"
import { readSimuladoRecords } from "./simulado-records.read"

// G2.10 — persistência dos simulados externos com um banco em memória.
// LIMITAÇÃO: o duplo não aplica RLS nem CHECKs; o isolamento testado aqui é o
// do código (todo acesso filtra por user_id do servidor e mode nulo). A RLS
// real de simulados/simulado_disciplines (auth.uid() = user_id em todas as
// operações) foi conferida no banco de produção, somente leitura.

const TODAY = "2026-10-03"
const A = "user-a"
const B = "user-b"
const PT = "11111111-1111-4111-8111-111111111111"
const CT = "22222222-2222-4222-8222-222222222222"
const REQ = "33333333-3333-4333-8333-333333333333"
const OTHER_REQ = "44444444-4444-4444-8444-444444444444"

function db(extra: Record<string, Record<string, unknown>[]> = {}) {
  return new FakeReviewDb(
    {
      simulados: [],
      simulado_disciplines: [],
      disciplines: [
        { id: PT, name: "Língua Portuguesa" },
        { id: CT, name: "Contabilidade Geral" },
      ],
      ...extra,
    },
    [{ table: "simulados", columns: ["id"] }], // PK real
  )
}
const client = (d: FakeReviewDb) => d as unknown as SupabaseClient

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

describe("criar", () => {
  it("grava cabeçalho com totais derivados e as matérias com o nome do catálogo", async () => {
    const d = db()
    const res = await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    assert.equal(res.error, null)
    assert.equal(res.data?.id, REQ)
    const [sim] = d.table("simulados")
    assert.equal(sim?.["user_id"], A)
    assert.equal(sim?.["total_questions"], 40)
    assert.equal(sim?.["score_percentage"], 70)
    assert.equal(sim?.["status"], "FINISHED")
    assert.deepEqual(d.table("simulado_disciplines").map((r) => r["discipline_name"]).sort(), ["Contabilidade Geral", "Língua Portuguesa"])
  })

  it("matéria fora do catálogo é recusada antes de gravar", async () => {
    const d = db()
    const bad = input({ subjects: [{ disciplineId: OTHER_REQ, disciplineName: "Inventada", questionsCount: 10, correctCount: 5, wrongCount: 5 }] })
    const res = await saveSimuladoRecord(client(d), A, bad, TODAY)
    assert.match(res.error ?? "", /não foi encontrada no catálogo/)
    assert.equal(d.table("simulados").length, 0)
  })

  it("dados inválidos não chegam ao banco", async () => {
    const d = db()
    const res = await saveSimuladoRecord(client(d), A, input({ simuladoDate: "2030-01-01" }), TODAY)
    assert.match(res.error ?? "", /futuro/)
    assert.equal(d.requests.filter((r) => r.method !== "select").length, 0)
  })

  it("duplo clique / reenvio com o mesmo requestId não duplica (e aplica os valores mais recentes)", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    const again = await saveSimuladoRecord(client(d), A, input({ requestId: REQ, name: "Simulado 1 (corrigido)" }), TODAY)
    assert.equal(again.data?.id, REQ)
    assert.equal(d.table("simulados").length, 1)
    assert.equal(d.table("simulados")[0]?.["name"], "Simulado 1 (corrigido)")
    assert.equal(d.table("simulado_disciplines").length, 2, "matérias substituídas, não acumuladas")
  })

  it("dois envios concorrentes do mesmo formulário geram um único registro", async () => {
    const d = db()
    const results = await Promise.all([
      saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY),
      saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY),
    ])
    assert.ok(results.every((r) => r.data?.id === REQ))
    assert.equal(d.table("simulados").length, 1)
  })

  it("formulários diferentes (requestIds diferentes) criam registros diferentes", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    await saveSimuladoRecord(client(d), A, input({ requestId: OTHER_REQ }), TODAY)
    assert.equal(d.table("simulados").length, 2)
  })

  it("falha ao gravar matérias desfaz o cabeçalho; o reenvio cria tudo", async () => {
    const d = db()
    d.failOn({ table: "simulado_disciplines", method: "insert", times: 1 })
    const failed = await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    assert.match(failed.error ?? "", /não foi registrado/)
    assert.equal(d.table("simulados").length, 0)
    const retried = await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    assert.equal(retried.error, null)
    assert.equal(d.table("simulados").length, 1)
    assert.equal(d.table("simulado_disciplines").length, 2)
  })

  it("requestId de um simulado de OUTRO usuário não o alcança", async () => {
    const d = db({ simulados: [{ id: REQ, user_id: B, name: "do B", mode: null, status: "FINISHED" }] })
    const res = await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    assert.ok(res.error)
    assert.equal(d.table("simulados").length, 1)
    assert.equal(d.table("simulados")[0]?.["name"], "do B")
  })
})

describe("editar", () => {
  async function seeded() {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    return d
  }

  it("atualiza o cabeçalho e substitui as matérias", async () => {
    const d = await seeded()
    const res = await saveSimuladoRecord(
      client(d),
      A,
      input({ id: REQ, subjects: [{ disciplineId: PT, disciplineName: "Português", questionsCount: 10, correctCount: 9, wrongCount: 1 }] }),
      TODAY,
    )
    assert.equal(res.error, null)
    assert.equal(d.table("simulados")[0]?.["total_questions"], 10)
    assert.equal(d.table("simulado_disciplines").length, 1)
  })

  it("falha ao gravar as novas matérias: nada muda (antes o simulado ficava sem matérias)", async () => {
    const d = await seeded()
    d.failOn({ table: "simulado_disciplines", method: "insert", times: 1 })
    const res = await saveSimuladoRecord(client(d), A, input({ id: REQ, name: "Novo nome" }), TODAY)
    assert.match(res.error ?? "", /Nada foi alterado/)
    assert.equal(d.table("simulados")[0]?.["name"], "Simulado 1")
    assert.equal(d.table("simulado_disciplines").length, 2)
  })

  it("falha ao atualizar o cabeçalho: as matérias novas são removidas e as antigas ficam", async () => {
    const d = await seeded()
    d.failOn({ table: "simulados", method: "update", times: 1 })
    const res = await saveSimuladoRecord(client(d), A, input({ id: REQ, name: "Novo nome" }), TODAY)
    assert.match(res.error ?? "", /Nada foi alterado/)
    assert.equal(d.table("simulado_disciplines").length, 2)
    assert.equal(d.table("simulados")[0]?.["name"], "Simulado 1")
  })

  it("trocar de 'por matéria' para 'resultado geral' remove as matérias", async () => {
    const d = await seeded()
    await saveSimuladoRecord(client(d), A, input({ id: REQ, subjects: [], totalQuestions: 50, totalCorrect: 40, totalWrong: 10 }), TODAY)
    assert.equal(d.table("simulado_disciplines").length, 0)
    assert.equal(d.table("simulados")[0]?.["total_questions"], 50)
  })

  it("usuário B não edita o simulado de A", async () => {
    const d = await seeded()
    const res = await saveSimuladoRecord(client(d), B, input({ id: REQ, name: "hack" }), TODAY)
    assert.equal(res.error, "Simulado não encontrado.")
    assert.equal(d.table("simulados")[0]?.["name"], "Simulado 1")
    assert.equal(d.table("simulado_disciplines").length, 2)
  })

  it("simulado do simulador interno (mode preenchido) não é editável pelo formulário de registro", async () => {
    const d = db({ simulados: [{ id: REQ, user_id: A, name: "interno", mode: "PERSONALIZADO", status: "FINISHED" }] })
    const res = await saveSimuladoRecord(client(d), A, input({ id: REQ }), TODAY)
    assert.equal(res.error, "Simulado não encontrado.")
    assert.equal(d.table("simulados")[0]?.["name"], "interno")
  })
})

describe("excluir", () => {
  it("exclui o próprio registro", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    assert.equal((await deleteSimuladoRecord(client(d), A, REQ)).error, null)
    assert.equal(d.table("simulados").length, 0)
  })

  it("B não exclui o registro de A; id inexistente ou inválido responde 'não encontrado'", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    assert.equal((await deleteSimuladoRecord(client(d), B, REQ)).error, "Simulado não encontrado.")
    assert.equal((await deleteSimuladoRecord(client(d), A, OTHER_REQ)).error, "Simulado não encontrado.")
    assert.equal((await deleteSimuladoRecord(client(d), A, "x")).error, "Simulado não encontrado.")
    assert.equal(d.table("simulados").length, 1)
  })

  it("segundo clique em excluir não finge sucesso", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    await deleteSimuladoRecord(client(d), A, REQ)
    assert.equal((await deleteSimuladoRecord(client(d), A, REQ)).error, "Simulado não encontrado.")
  })
})

/**
 * Banco pré-migração 20261222: gravar max_score/cutoff_score falha como no
 * PostgREST (PGRST204) ou no Postgres (42703), sem gravar nada. O resto
 * delega ao banco em memória.
 */
function withoutScoreColumns(d: FakeReviewDb, code = "PGRST204"): SupabaseClient {
  const missingColumn = () => {
    const q: Record<string, unknown> = {}
    for (const method of ["select", "eq", "is", "single", "maybeSingle"]) q[method] = () => q
    q["then"] = (onFulfilled?: ((value: unknown) => unknown) | null) =>
      Promise.resolve({
        data: null,
        error: { code, message: "column simulados.max_score does not exist" },
      }).then(onFulfilled ?? undefined)
    return q
  }
  const real = d as unknown as { from: (table: string) => Record<string, unknown> }
  return {
    from(table: string) {
      const query = real.from(table)
      if (table !== "simulados") return query
      return new Proxy(query, {
        get(target, prop, receiver) {
          if (prop === "insert" || prop === "update") {
            return (payload: Record<string, unknown>) =>
              "max_score" in payload || "cutoff_score" in payload
                ? missingColumn()
                : (target[prop] as (p: unknown) => unknown).call(target, payload)
          }
          const value = Reflect.get(target, prop, receiver) as unknown
          return typeof value === "function" ? value.bind(target) : value
        },
      })
    },
  } as unknown as SupabaseClient
}

// Português peso 1,5 (10/20) + Contabilidade peso 1 (20/20):
// ponderada = (10×1,5 + 20) ÷ (20×1,5 + 20) = 35/50 = 70%; nota = 84 de 120.
const weightedInput = (overrides: Partial<SimuladoRecordInput> = {}): SimuladoRecordInput =>
  input({
    maxScore: 120,
    cutoffScore: 72,
    subjects: [
      { disciplineId: PT, disciplineName: "Português", questionsCount: 20, correctCount: 10, wrongCount: 10, weight: 1.5 },
      { disciplineId: CT, disciplineName: "Contabilidade", questionsCount: 20, correctCount: 20, wrongCount: 0 },
    ],
    ...overrides,
  })

describe("nota ponderada — gravar e ler (round-trip)", () => {
  it("criar detalhado com peso/máxima/corte → ler devolve tudo e a ponderada", async () => {
    const d = db()
    const res = await saveSimuladoRecord(client(d), A, weightedInput({ requestId: REQ }), TODAY)
    assert.equal(res.error, null)
    assert.equal(res.warning, undefined)
    const [sim] = d.table("simulados")
    assert.equal(sim?.["max_score"], 120)
    assert.equal(sim?.["cutoff_score"], 72)
    const weights = Object.fromEntries(d.table("simulado_disciplines").map((r) => [r["discipline_name"], r["weight"]]))
    assert.deepEqual(weights, { "Língua Portuguesa": 1.5, "Contabilidade Geral": 1 })

    const read = await readSimuladoRecords(client(d), A)
    assert.equal(read.error, null)
    const [record] = read.data ?? []
    assert.equal(record?.maxScore, 120)
    assert.equal(record?.cutoffScore, 72)
    assert.equal(record?.accuracy, 75)
    assert.equal(record?.weightedAccuracy, 70)
    assert.equal(record?.weightedScore, 84)
    assert.equal(record?.subjects.find((s) => s.disciplineName === "Língua Portuguesa")?.weight, 1.5)
    assert.equal(record?.subjects.find((s) => s.disciplineName === "Contabilidade Geral")?.weight, 1)
  })

  it("editar simulado antigo (sem peso/máxima) preenchendo → ler devolve os valores novos", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    const before = (await readSimuladoRecords(client(d), A)).data?.[0]
    assert.equal(before?.maxScore, null)
    assert.equal(before?.cutoffScore, null)
    assert.equal(before?.weightedScore, null)
    assert.ok(before?.subjects.every((s) => s.weight === 1), "peso padrão 1 no registro antigo")
    assert.equal(before?.weightedAccuracy, before?.accuracy)

    const res = await saveSimuladoRecord(client(d), A, weightedInput({ id: REQ }), TODAY)
    assert.equal(res.error, null)
    const after = (await readSimuladoRecords(client(d), A)).data?.[0]
    assert.equal(after?.maxScore, 120)
    assert.equal(after?.cutoffScore, 72)
    assert.equal(after?.weightedAccuracy, 70)
    assert.equal(after?.weightedScore, 84)
    assert.equal(d.table("simulados").length, 1)
    assert.equal(d.table("simulado_disciplines").length, 2)
  })

  it("limpar máxima/corte na edição grava null (não mantém os valores antigos)", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, weightedInput({ requestId: REQ }), TODAY)
    const res = await saveSimuladoRecord(
      client(d),
      A,
      weightedInput({ id: REQ, maxScore: null, cutoffScore: null }),
      TODAY,
    )
    assert.equal(res.error, null)
    assert.equal(d.table("simulados")[0]?.["max_score"], null)
    const after = (await readSimuladoRecords(client(d), A)).data?.[0]
    assert.equal(after?.maxScore, null)
    assert.equal(after?.cutoffScore, null)
    assert.equal(after?.weightedScore, null)
  })

  it("sem máxima/corte o payload omite as colunas (salvar não depende da migração)", async () => {
    const d = db()
    const res = await saveSimuladoRecord(withoutScoreColumns(d), A, input({ requestId: REQ }), TODAY)
    assert.equal(res.error, null)
    assert.equal(res.warning, undefined)
    assert.equal("max_score" in (d.table("simulados")[0] ?? {}), false)
    assert.equal("cutoff_score" in (d.table("simulados")[0] ?? {}), false)
  })
})

describe("nota ponderada — degradação sem a migração", () => {
  it("criar com máxima/corte sem as colunas: salva sem elas, com warning, sem duplicar no reenvio", async () => {
    const d = db()
    const preMigration = withoutScoreColumns(d) // PGRST204
    const res = await saveSimuladoRecord(preMigration, A, weightedInput({ requestId: REQ }), TODAY)
    assert.equal(res.error, null)
    assert.equal(res.data?.id, REQ)
    assert.match(res.warning ?? "", /nota máxima\/corte não foram gravados — migração pendente/)
    assert.equal(d.table("simulados").length, 1)
    assert.equal("max_score" in (d.table("simulados")[0] ?? {}), false)
    assert.equal(d.table("simulado_disciplines").length, 2)
    // O peso grava normalmente (a coluna weight já existe).
    assert.ok(d.table("simulado_disciplines").some((r) => r["weight"] === 1.5))

    const read = (await readSimuladoRecords(client(d), A)).data?.[0]
    assert.equal(read?.maxScore, null)
    assert.equal(read?.weightedAccuracy, 70)
    assert.equal(read?.weightedScore, null)

    // Reenvio do mesmo formulário: atualiza o mesmo registro, mesmo aviso.
    const again = await saveSimuladoRecord(preMigration, A, weightedInput({ requestId: REQ }), TODAY)
    assert.equal(again.error, null)
    assert.match(again.warning ?? "", /migração pendente/)
    assert.equal(d.table("simulados").length, 1)
    assert.equal(d.table("simulado_disciplines").length, 2)
  })

  it("editar preenchendo máxima/corte sem as colunas (42703): atualiza o resto e avisa", async () => {
    const d = db()
    await saveSimuladoRecord(client(d), A, input({ requestId: REQ }), TODAY)
    const res = await saveSimuladoRecord(
      withoutScoreColumns(d, "42703"),
      A,
      weightedInput({ id: REQ, name: "Simulado 1 (corrigido)" }),
      TODAY,
    )
    assert.equal(res.error, null)
    assert.match(res.warning ?? "", /migração pendente/)
    assert.equal(d.table("simulados").length, 1)
    assert.equal(d.table("simulados")[0]?.["name"], "Simulado 1 (corrigido)")
    assert.equal(d.table("simulado_disciplines").length, 2, "matérias substituídas, não duplicadas")
    assert.ok(d.table("simulado_disciplines").some((r) => r["weight"] === 1.5))
  })
})
