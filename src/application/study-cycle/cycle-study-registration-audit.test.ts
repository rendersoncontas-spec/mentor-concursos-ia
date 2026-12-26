// ============================================================================
// Auditoria (achados críticos 2 e 3) — comportamento do serviço interno:
//  - sem "use server" (não exposto como Server Action);
//  - auditContext propagado do input até getEffectiveUserId;
//  - um único registro de auditoria por requisição nas ações;
//  - ações de escrita delegam às RPCs (create/update atômicos).
//
// Auth-guard é mockado (captura auditContext); o serviço e as ações são REAIS.
// Sem Postgres real: a atomicidade/RLS das RPCs é verificada só por wiring.
// ============================================================================

import assert from "node:assert/strict"
import { before, beforeEach, describe, it, mock } from "node:test"

import { FakePostgrest } from "@/lib/testing/fake-postgrest.ts"

import type * as ActionsModule from "./study-cycle.actions.ts"
import type * as CycleStudyRegistrationServiceModule from "./cycle-study-registration.service.ts"

type Row = Record<string, unknown>

const USER = "11111111-1111-4111-8111-111111111111"
const DISC = "33333333-3333-4333-8333-333333333333"
const CYCLE = "44444444-4444-4444-8444-444444444444"
const ITEM = "55555555-5555-4555-8555-555555555555"

const H = {
  userId: USER as string | null,
  db: null as unknown as FakePostgrest,
  auditCalls: [] as unknown[],
  revalidated: [] as string[],
  rpcCalls: [] as Array<{ fn: string; args: unknown }>,
  rpcHandler: (_fn: string, _args: unknown): { data: unknown; error: { message: string } | null } => ({
    data: null,
    error: null,
  }),
}

mock.module("@/infrastructure/supabase/server", {
  namedExports: {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: H.userId ? { id: H.userId } : null }, error: null }) },
      from: (t: string) => (H.db as FakePostgrest).from(t),
      rpc: async (fn: string, args: unknown) => {
        H.rpcCalls.push({ fn, args })
        return H.rpcHandler(fn, args)
      },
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

let actions: typeof ActionsModule
let service: typeof CycleStudyRegistrationServiceModule
before(async () => {
  actions = await import("./study-cycle.actions.ts")
  service = await import("./cycle-study-registration.service.ts")
})

function seed(cycles: Row[] = [], items: Row[] = []) {
  H.db = new FakePostgrest({
    study_cycles: cycles,
    study_cycle_items: items,
    study_cycle_item_skips: [],
    study_cycle_round_conclusions: [],
    study_history: [],
    disciplines: [{ id: DISC, name: "Direito", canonical_discipline_id: null }],
    user_disciplines: [],
  })
}

beforeEach(() => {
  H.userId = USER
  H.auditCalls = []
  H.revalidated = []
  H.rpcCalls = []
  H.rpcHandler = () => ({ data: null, error: null })
  seed()
})

describe("cycle-study-registration.service — auditContext propagado", () => {
  it("registerStudyToCycle repassa auditContext do input a getEffectiveUserId", async () => {
    const res = await service.registerStudyToCycle({
      cycleId: CYCLE,
      auditContext: { action: "REGISTER_CYCLE_PROGRESS", resource: "r-1" },
    })
    assert.equal(res.success, true)
    assert.deepEqual(H.auditCalls, [{ action: "REGISTER_CYCLE_PROGRESS", resource: "r-1" }])
  })

  it("registerStudiesToCycleBatch repassa auditContext do input", async () => {
    const res = await service.registerStudiesToCycleBatch({
      auditContext: { action: "IMPORT_STUDIES" },
    })
    assert.equal(res.success, true)
    assert.deepEqual(H.auditCalls, [{ action: "IMPORT_STUDIES" }])
  })

  it("sem auditContext válido não inventa auditoria", async () => {
    await service.registerStudyToCycle({})
    await service.registerStudyToCycle({ auditContext: { action: "   " } })
    await service.registerStudyToCycle("não-objeto")
    assert.deepEqual(H.auditCalls, [undefined, undefined, undefined])
  })

  it("rebuildActiveCycleProgress encaminha auditContext a getEffectiveUserId", async () => {
    const res = await service.rebuildActiveCycleProgress({ action: "REBUILD" })
    assert.equal(res.success, true)
    assert.deepEqual(H.auditCalls, [{ action: "REBUILD" }])
  })
})

describe("ações reais — um único registro de auditoria por requisição", () => {
  it("registerCycleStudyProgressAction audita REGISTER_CYCLE_PROGRESS e serviço interno não duplica", async () => {
    seed(
      [{ id: CYCLE, user_id: USER, name: "Ciclo", status: "ACTIVE", updated_at: "2026-10-01T00:00:00Z" }],
      [{ id: ITEM, cycle_id: CYCLE, discipline_id: DISC, order: 1, planned_minutes: 60, status: "PENDENTE" }],
    )
    const res = await actions.registerCycleStudyProgressAction({
      cycleId: CYCLE,
      cycleItemId: ITEM,
      studyHistoryId: "22222222-2222-4222-8222-222222222222",
      disciplineId: DISC,
      durationMinutes: 30,
    })

    assert.equal(res.success, true)
    const truthyAudits = H.auditCalls.filter(Boolean)
    assert.deepEqual(truthyAudits, [{ action: "REGISTER_CYCLE_PROGRESS" }])
    assert.equal(H.auditCalls.length, 2)
  })

  it("reconcileCycleProgressAction audita RECONCILE_CYCLE_PROGRESS uma vez", async () => {
    const res = await actions.reconcileCycleProgressAction()
    assert.equal(res.success, true)
    const truthyAudits = H.auditCalls.filter(Boolean)
    assert.deepEqual(truthyAudits, [{ action: "RECONCILE_CYCLE_PROGRESS" }])
  })

  it("createCycleAction audita CREATE_CYCLE e usa create_study_cycle_atomic", async () => {
    H.rpcHandler = (fn) =>
      fn === "create_study_cycle_atomic"
        ? { data: { cycle_id: CYCLE, status: "ACTIVE" }, error: null }
        : { data: null, error: null }

    const res = await actions.createCycleAction({
      name: "Ciclo novo",
      items: [
        {
          disciplineId: DISC,
          disciplineName: "Direito",
          plannedMinutes: 60,
          priority: "ALTA",
          difficulty: "MEDIA",
        },
      ],
    } as never)

    assert.equal(res.success, true)
    assert.equal((res as { cycleId?: string }).cycleId, CYCLE)
    assert.deepEqual(
      H.auditCalls.filter(Boolean),
      [{ action: "CREATE_CYCLE" }],
    )
    assert.equal(H.rpcCalls.length, 1)
    assert.equal(H.rpcCalls[0]?.fn, "create_study_cycle_atomic")
    assert.equal(H.db.writes.length, 0, "ciclo/itens são gravados pela RPC, não em writes soltos")
    assert.deepEqual(H.revalidated, ["/ciclos", "/dashboard"])
  })

  it("createCycleAction propaga erro da RPC sem fingir sucesso", async () => {
    H.rpcHandler = () => ({ data: null, error: { message: "rollback" } })
    const res = await actions.createCycleAction({
      name: "Ciclo",
      items: [{ disciplineId: DISC, disciplineName: "Direito", plannedMinutes: 60 }],
    } as never)

    assert.equal(res.success, false)
    assert.match(res.error ?? "", /rollback/)
    assert.deepEqual(H.revalidated, [])
  })

  it("updateFullCycleAction audita UPDATE_FULL_CYCLE e usa update_study_cycle_atomic", async () => {
    const res = await actions.updateFullCycleAction({
      id: CYCLE,
      name: "Ciclo editado",
      items: [
        {
          id: ITEM,
          disciplineId: DISC,
          disciplineName: "Direito",
          order: 1,
          priority: "ALTA",
          difficulty: "MEDIA",
          plannedMinutes: 90,
        },
      ],
    } as never)

    assert.equal(res.success, true)
    assert.deepEqual(H.auditCalls.filter(Boolean), [{ action: "UPDATE_FULL_CYCLE", resource: CYCLE }])
    assert.equal(H.rpcCalls[0]?.fn, "update_study_cycle_atomic")
    assert.equal(H.db.writes.length, 0)
  })
})

describe("skipCurrentCycleItem — rejeita ciclo não ativo", () => {
  it("não grava marcador de pulo em ciclo PAUSED", async () => {
    seed(
      [{ id: CYCLE, user_id: USER, name: "Pausado", status: "PAUSED", current_item_index: 0, current_round: 1 }],
      [{ id: ITEM, cycle_id: CYCLE, discipline_id: DISC, order: 1, planned_minutes: 60 }],
    )
    const res = await service.skipCurrentCycleItem(CYCLE)
    assert.equal(res.success, false)
    assert.match(res.error ?? "", /não está ativo/)
    assert.equal(H.db.writes.length, 0)
  })
})
