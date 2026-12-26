// ============================================================================
// Auditoria (achado crítico 1) — registerCycleStudyProgressAction valida e
// respeita cycleId/cycleItemId (comportamental).
//
// Harness: mock.module desvia createClient/auth-guard/revalidatePath e o
// serviço interno; banco é o FakePostgrest real (filtros/posse).
// ============================================================================

import assert from "node:assert/strict"
import { before, beforeEach, describe, it, mock } from "node:test"

import { FakePostgrest } from "@/lib/testing/fake-postgrest.ts"

import type * as ActionsModule from "./study-cycle.actions.ts"

type Row = Record<string, unknown>

const USER = "11111111-1111-4111-8111-111111111111"
const OTHER_USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const HISTORY = "22222222-2222-4222-8222-222222222222"
const DISC = "33333333-3333-4333-8333-333333333333"
const CYCLE = "44444444-4444-4444-8444-444444444444"
const ITEM = "55555555-5555-4555-8555-555555555555"
const OTHER_CYCLE = "66666666-6666-4666-8666-666666666666"
const OTHER_ITEM = "77777777-7777-4777-8777-777777777777"

const H = {
  userId: USER as string | null,
  db: null as unknown as FakePostgrest,
  auditCalls: [] as unknown[],
  revalidated: [] as string[],
  registerCalls: [] as Row[],
  registerResult: { success: true, alreadyProcessed: false, cycleUpdated: true, advanceResult: { ok: true } } as Row,
}

mock.module("@/infrastructure/supabase/server", {
  namedExports: {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: H.userId ? { id: H.userId } : null }, error: null }) },
      from: (t: string) => (H.db as FakePostgrest).from(t),
    }),
  },
})
mock.module("@/application/admin/auth-guard", {
  namedExports: {
    getEffectiveUserId: async (_supabase: unknown, auditContext?: unknown) => {
      H.auditCalls.push(auditContext)
      return H.userId
    },
  },
})
mock.module("next/cache", {
  namedExports: {
    revalidatePath: (path: string) => {
      H.revalidated.push(path)
    },
  },
})
mock.module("@/application/study-cycle/cycle-study-registration.service", {
  namedExports: {
    registerStudyToCycle: async (input: Row) => {
      H.registerCalls.push(input)
      return H.registerResult
    },
    reconcileCycleProgress: async () => ({ success: true, processed: 0, errors: [] }),
    skipCurrentCycleItem: async () => ({ success: true }),
    concludeCurrentCycleRound: async () => ({ success: true }),
  },
})

let actions: typeof ActionsModule
before(async () => {
  actions = await import("./study-cycle.actions.ts")
})

function seed(tables?: { cycles?: Row[]; items?: Row[] }) {
  const cycles: Row[] = tables?.cycles ?? [
    { id: CYCLE, user_id: USER, name: "Ciclo", status: "ACTIVE", updated_at: "2026-10-01T00:00:00Z" },
    { id: OTHER_CYCLE, user_id: USER, name: "Outro", status: "PAUSED", updated_at: "2026-09-01T00:00:00Z" },
  ]
  const items: Row[] = tables?.items ?? [
    { id: ITEM, cycle_id: CYCLE, discipline_id: DISC, order: 1 },
    { id: OTHER_ITEM, cycle_id: OTHER_CYCLE, discipline_id: DISC, order: 1 },
  ]
  H.db = new FakePostgrest({ study_cycles: cycles, study_cycle_items: items })
}

const baseInput = () => ({
  cycleId: CYCLE,
  cycleItemId: ITEM,
  studyHistoryId: HISTORY,
  disciplineId: DISC,
  durationMinutes: 45,
})

beforeEach(() => {
  H.userId = USER
  H.auditCalls = []
  H.revalidated = []
  H.registerCalls = []
  H.registerResult = { success: true, alreadyProcessed: false, cycleUpdated: true, advanceResult: { ok: true } }
  seed()
})

describe("registerCycleStudyProgressAction — validação runtime (achado 1)", () => {
  it("rejeita studyHistoryId/disciplineId que não são UUID, sem chamar o serviço", async () => {
    for (const patch of [{ studyHistoryId: "nao-uuid" }, { disciplineId: "" }, { studyHistoryId: undefined }]) {
      const res = await actions.registerCycleStudyProgressAction({
        ...baseInput(),
        ...patch,
      } as never)
      assert.equal(res.success, false)
      assert.match(res.error ?? "", /Parâmetros inválidos/)
    }
    assert.equal(H.registerCalls.length, 0)
    assert.equal((H.db as FakePostgrest).requests.length, 0)
  })

  it("rejeita duração ausente, NaN, Infinita, <= 0 ou acima de 24h", async () => {
    for (const duration of [undefined, null, Number.NaN, Infinity, -Infinity, 0, -10, 1441, "abc"]) {
      const res = await actions.registerCycleStudyProgressAction({
        ...baseInput(),
        durationMinutes: duration,
      } as never)
      assert.equal(res.success, false, `duração ${String(duration)} deveria falhar`)
      assert.match(res.error ?? "", /Parâmetros inválidos/)
    }
    assert.equal(H.registerCalls.length, 0)
  })

  it("rejeita cycleId/cycleItemId que não são UUID", async () => {
    for (const patch of [{ cycleId: "ciclo-1" }, { cycleItemId: "item-1" }, { cycleItemId: "x" }]) {
      const res = await actions.registerCycleStudyProgressAction({
        ...baseInput(),
        ...patch,
      } as never)
      assert.equal(res.success, false)
      assert.match(res.error ?? "", /Parâmetros inválidos/)
    }
    assert.equal(H.registerCalls.length, 0)
  })

  it("rejeita ciclo que não pertence ao usuário (posse)", async () => {
    seed({
      cycles: [{ id: CYCLE, user_id: OTHER_USER, name: "Ciclo alheio", status: "ACTIVE" }],
      items: [{ id: ITEM, cycle_id: CYCLE, discipline_id: DISC, order: 1 }],
    })
    const res = await actions.registerCycleStudyProgressAction(baseInput())
    assert.equal(res.success, false)
    assert.match(res.error ?? "", /Ciclo não encontrado/)
    assert.equal(H.registerCalls.length, 0)
  })

  it("rejeita ciclo informado que está PAUSED (só aceita ACTIVE)", async () => {
    seed({
      cycles: [{ id: CYCLE, user_id: USER, name: "Ciclo pausado", status: "PAUSED" }],
      items: [{ id: ITEM, cycle_id: CYCLE, discipline_id: DISC, order: 1 }],
    })
    const res = await actions.registerCycleStudyProgressAction(baseInput())
    assert.equal(res.success, false)
    assert.match(res.error ?? "", /não está ativo/)
    assert.equal(H.registerCalls.length, 0)
  })

  it("rejeita cycleItemId que pertence a outro ciclo", async () => {
    seed({
      cycles: [{ id: CYCLE, user_id: USER, name: "Ciclo", status: "ACTIVE" }],
      items: [{ id: OTHER_ITEM, cycle_id: OTHER_CYCLE, discipline_id: DISC, order: 1 }],
    })
    const res = await actions.registerCycleStudyProgressAction({
      ...baseInput(),
      cycleItemId: OTHER_ITEM,
    })
    assert.equal(res.success, false)
    assert.match(res.error ?? "", /Matéria não encontrada no ciclo informado/)
    assert.equal(H.registerCalls.length, 0)
  })

  it("sem ciclo ativo retorna erro honesto e não chama o serviço", async () => {
    seed({ cycles: [], items: [] })
    const res = await actions.registerCycleStudyProgressAction({
      studyHistoryId: HISTORY,
      disciplineId: DISC,
      durationMinutes: 30,
    })
    assert.equal(res.success, false)
    assert.match(res.error ?? "", /Nenhum ciclo ativo encontrado/)
    assert.equal(H.registerCalls.length, 0)
  })

  it("erro ao consultar ciclo (explícito ou ativo) vira erro, sem chamar o serviço", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycles", 1, "timeout")
    const explicit = await actions.registerCycleStudyProgressAction(baseInput())
    assert.equal(explicit.success, false)
    assert.match(explicit.error ?? "", /Erro ao validar o ciclo informado/)
    assert.equal(H.registerCalls.length, 0)

    ;(H.db as FakePostgrest).failOn("study_cycles", 1, "timeout")
    const active = await actions.registerCycleStudyProgressAction({
      studyHistoryId: HISTORY,
      disciplineId: DISC,
      durationMinutes: 30,
    })
    assert.equal(active.success, false)
    assert.match(active.error ?? "", /Erro ao buscar o ciclo ativo/)
    assert.equal(H.registerCalls.length, 0)
  })

  it("erro ao consultar item do ciclo vira erro, sem chamar o serviço", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycle_items", 1, "timeout item")
    const res = await actions.registerCycleStudyProgressAction(baseInput())
    assert.equal(res.success, false)
    assert.match(res.error ?? "", /Erro ao validar a matéria do ciclo/)
    assert.equal(H.registerCalls.length, 0)
  })
})

describe("registerCycleStudyProgressAction — propaga cycleId/cycleItemId validados", () => {
  it("passa cycleId e cycleItemId exatos para registerStudyToCycle e revalida as rotas", async () => {
    const res = await actions.registerCycleStudyProgressAction(baseInput())

    assert.equal(res.success, true)
    assert.equal(res.cycleUpdated, true)
    assert.equal(res.alreadyProcessed, false)
    assert.deepEqual(H.registerCalls, [
      {
        cycleId: CYCLE,
        cycleItemId: ITEM,
        studyHistoryId: HISTORY,
        disciplineId: DISC,
        durationMinutes: 45,
        studySource: "CYCLE",
      },
    ])
    assert.deepEqual(H.revalidated, ["/ciclos", "/dashboard"])
  })

  it("aceita duração no teto de 24h e studySource informado", async () => {
    const res = await actions.registerCycleStudyProgressAction({
      ...baseInput(),
      durationMinutes: 24 * 60,
      studySource: "MANUAL",
    })
    assert.equal(res.success, true)
    assert.equal(H.registerCalls.length, 1)
    assert.equal(H.registerCalls[0]?.["durationMinutes"], 1440)
    assert.equal(H.registerCalls[0]?.["studySource"], "MANUAL")
  })

  it("sem cycleId usa o ciclo ACTIVE do usuário (nunca ciclo de outro usuário)", async () => {
    seed({
      cycles: [
        { id: CYCLE, user_id: OTHER_USER, name: "Alheio ativo", status: "ACTIVE", updated_at: "2026-10-02T00:00:00Z" },
        { id: OTHER_CYCLE, user_id: USER, name: "Meu ativo", status: "ACTIVE", updated_at: "2026-10-01T00:00:00Z" },
      ],
      items: [{ id: OTHER_ITEM, cycle_id: OTHER_CYCLE, discipline_id: DISC, order: 1 }],
    })
    const res = await actions.registerCycleStudyProgressAction({
      studyHistoryId: HISTORY,
      disciplineId: DISC,
      durationMinutes: 30,
    })
    assert.equal(res.success, true)
    assert.equal(H.registerCalls.length, 1)
    assert.equal(H.registerCalls[0]?.["cycleId"], OTHER_CYCLE)
    assert.equal("cycleItemId" in (H.registerCalls[0] ?? {}), false)
  })

  it("propaga falha do serviço sem fingir sucesso e sem revalidar", async () => {
    H.registerResult = { success: false, error: "reconciliação falhou" }
    const res = await actions.registerCycleStudyProgressAction(baseInput())
    assert.equal(res.success, false)
    assert.equal(res.error, "reconciliação falhou")
    assert.deepEqual(H.revalidated, [])
  })

  it("getEffectiveUserId recebe o contexto de auditoria REGISTER_CYCLE_PROGRESS", async () => {
    await actions.registerCycleStudyProgressAction(baseInput())
    assert.deepEqual(H.auditCalls, [{ action: "REGISTER_CYCLE_PROGRESS" }])
  })
})

describe("updateCycleAction — allowlist contra mass assignment", () => {
  it("descarta campos não permitidos (status, current_round, user_id) e atualiza apenas metadados", async () => {
    const res = await actions.updateCycleAction(CYCLE, {
      name: "  Ciclo Renomeado  ",
      contest_name: "Receita Federal",
      status: "ACTIVE",
      current_round: 99,
      user_id: OTHER_USER,
    } as never)

    assert.equal(res.success, true)
    const cycleWrites = (H.db as FakePostgrest).writes.filter((w) => w.table === "study_cycles")
    assert.equal(cycleWrites.length, 1)
    const updated = (H.db as FakePostgrest).tables["study_cycles"]?.find((r) => r["id"] === CYCLE)
    assert.deepEqual(updated, {
      id: CYCLE,
      user_id: USER,
      name: "Ciclo Renomeado",
      contest_name: "Receita Federal",
      status: "ACTIVE",
      updated_at: "2026-10-01T00:00:00Z",
    })
  })

  it("rejeita cycleId inválido, nome vazio ou payload sem campos permitidos", async () => {
    const invalidId = await actions.updateCycleAction("nao-uuid", { name: "Novo" })
    assert.equal(invalidId.success, false)

    const emptyName = await actions.updateCycleAction(CYCLE, { name: "   " })
    assert.equal(emptyName.success, false)

    const onlyForbidden = await actions.updateCycleAction(CYCLE, {
      status: "ACTIVE",
      current_round: 5,
    } as never)
    assert.equal(onlyForbidden.success, false)
    assert.equal((H.db as FakePostgrest).writes.length, 0)
  })
})
