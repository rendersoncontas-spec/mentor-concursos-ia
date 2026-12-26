// ============================================================================
// Auditoria (achado crítico 4) — actions de leitura de ciclo não engolem erro.
//
// Antes: getCyclesAction devolvia [] e getActiveCycleAction/getCycleByIdAction
// devolviam null tanto em erro quanto em ausência real. Agora o envelope traz
// `error`, e os leitores lançam em qualquer falha de query/paginação.
// ============================================================================

import assert from "node:assert/strict"
import { before, beforeEach, describe, it, mock } from "node:test"

import { FakePostgrest } from "@/lib/testing/fake-postgrest.ts"

import type * as ActionsModule from "./study-cycle.actions.ts"

type Row = Record<string, unknown>

const USER = "11111111-1111-4111-8111-111111111111"
const CYCLE = "44444444-4444-4444-8444-444444444444"
const ITEM = "55555555-5555-4555-8555-555555555555"

const H = {
  userId: USER as string | null,
  db: null as unknown as FakePostgrest,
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
    getEffectiveUserId: async () => H.userId,
  },
})
mock.module("next/cache", { namedExports: { revalidatePath: () => {} } })
mock.module("@sentry/nextjs", { namedExports: { captureException: () => {} } })

let actions: typeof ActionsModule
before(async () => {
  actions = await import("./study-cycle.actions.ts")
})

function seed(cycles: Row[] = [], items: Row[] = []) {
  H.db = new FakePostgrest({
    study_cycles: cycles,
    study_cycle_items: items,
    study_cycle_sessions: [],
    study_cycle_item_skips: [],
  })
}

const activeCycle: Row = {
  id: CYCLE,
  user_id: USER,
  name: "Ciclo",
  contest_name: null,
  edital_name: null,
  status: "ACTIVE",
  current_item_index: 0,
  current_round: 1,
  total_rounds_done: 0,
  current_item_progress_min: 0,
  current_item_progress_seconds: 0,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
}

const activeItem: Row = {
  id: ITEM,
  cycle_id: CYCLE,
  discipline_id: "33333333-3333-4333-8333-333333333333",
  order: 1,
  priority: "MEDIA",
  planned_minutes: 60,
  last_studied_at: null,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
  discipline: { id: "33333333-3333-4333-8333-333333333333", name: "Direito", area: null, color_hex: null },
}

beforeEach(() => {
  H.userId = USER
  seed([activeCycle], [activeItem])
})

describe("getCyclesAction — envelope { data, error, reconcileErrors }", () => {
  it("banco vazio devolve lista vazia com error null", async () => {
    seed([], [])
    const res = await actions.getCyclesAction()
    assert.deepEqual(res.data, [])
    assert.equal(res.error, null)
    assert.deepEqual(res.reconcileErrors, [])
  })

  it("falha em study_cycles devolve error preenchido (não finge lista vazia)", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycles", 1, "timeout em ciclos")
    const res = await actions.getCyclesAction()
    assert.deepEqual(res.data, [])
    assert.match(res.error ?? "", /timeout em ciclos/)
  })

  it("falha em study_cycle_items devolve error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycle_items", 1, "falha nos itens")
    const res = await actions.getCyclesAction()
    assert.match(res.error ?? "", /falha nos itens/)
  })

  it("falha em skips/sessões devolve error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycle_item_skips", 1, "falha nos pulos")
    const res = await actions.getCyclesAction()
    assert.match(res.error ?? "", /falha nos pulos/)

    ;(H.db as FakePostgrest).failOn("study_cycle_sessions", 1, "falha nas sessões")
    const second = await actions.getCyclesAction()
    assert.match(second.error ?? "", /falha nas sessões/)
  })
})

describe("getActiveCycleAction / getCycleByIdAction — erro ≠ null", () => {
  it("ausência real devolve data null com error null", async () => {
    seed([], [])
    const active = await actions.getActiveCycleAction()
    assert.equal(active.data, null)
    assert.equal(active.error, null)

    const byId = await actions.getCycleByIdAction(CYCLE)
    assert.equal(byId.data, null)
    assert.equal(byId.error, null)
  })

  it("falha de leitura devolve data null e error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycles", 1, "falha ciclo ativo")
    const active = await actions.getActiveCycleAction()
    assert.equal(active.data, null)
    assert.match(active.error ?? "", /falha ciclo ativo/)

    ;(H.db as FakePostgrest).failOn("study_cycles", 1, "falha ciclo por id")
    const byId = await actions.getCycleByIdAction(CYCLE)
    assert.equal(byId.data, null)
    assert.match(byId.error ?? "", /falha ciclo por id/)
  })

  it("falha em itens/sessões do ciclo também vira error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycle_items", 1, "falha itens")
    const active = await actions.getActiveCycleAction()
    assert.match(active.error ?? "", /falha itens/)

    ;(H.db as FakePostgrest).failOn("study_cycle_sessions", 1, "falha sessões")
    const byId = await actions.getCycleByIdAction(CYCLE)
    assert.match(byId.error ?? "", /falha sessões/)
  })
})
