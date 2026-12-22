// ============================================================================
// Auditoria (achado crítico 4) — erro de leitura ≠ vazio nas Server Actions
// de disciplinas (comportamental).
//
// Antes: falha de banco virava [] / hasActivePlan=false / source="NONE" sem
// nenhum sinal — indistinguível de "aluno sem dados". Agora:
//  - funções puras de leitura LANÇAM em erro;
//  - Server Actions devolvem `error` preenchido;
//  - ausência real continua vazia com `error: null`.
// A3: o `error` ao cliente é a mensagem genérica da action — a mensagem
// crua do banco (timeout, "catálogo indisponível" etc.) NÃO pode vazar.
// A garantia antiga (erro não vira silêncio) continua travada abaixo.
// ============================================================================

import assert from "node:assert/strict"
import { before, beforeEach, describe, it, mock } from "node:test"

import { FakePostgrest } from "@/lib/testing/fake-postgrest.ts"

type Row = Record<string, unknown>

const USER = "11111111-1111-4111-8111-111111111111"
const DISC = "33333333-3333-4333-8333-333333333333"
const CYCLE = "44444444-4444-4444-8444-444444444444"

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
mock.module("@sentry/nextjs", {
  namedExports: {
    captureException: () => {},
  },
})

let disciplinesAction: typeof import("./get-disciplines.action.ts")
let suggestionsAction: typeof import("./get-study-discipline-suggestions.action.ts")
before(async () => {
  disciplinesAction = await import("./get-disciplines.action.ts")
  suggestionsAction = await import("./get-study-discipline-suggestions.action.ts")
})

function seed(overrides?: Partial<Record<string, Row[]>>) {
  H.db = new FakePostgrest({
    study_plans: [],
    study_plan_items: [],
    disciplines: [{ id: DISC, name: "Direito", area: null, color_hex: null, canonical_discipline_id: null }],
    study_cycles: [],
    study_cycle_items: [],
    study_cycle_sessions: [],
    study_cycle_item_skips: [],
    study_history: [],
    user_disciplines: [],
    ...(overrides ?? {}),
  })
}

beforeEach(() => {
  H.userId = USER
  seed()
})

/** Error preenchido com a mensagem genérica A3, sem a crua do banco. */
function assertGenericError(actual: string | null | undefined, generic: string, rawDbMessage: string) {
  assert.equal(actual, generic)
  assert.equal((actual ?? "").includes(rawDbMessage), false)
}

describe("get-disciplines.action — erro exposto, ausência real vazia", () => {
  it("getActivePlanDisciplines: falha em study_plans retorna error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_plans", 1, "timeout no plano")
    const res = await disciplinesAction.getActivePlanDisciplines()
    assert.equal(res.hasActivePlan, false)
    assert.deepEqual(res.disciplines, [])
    assertGenericError(res.error, "Erro ao carregar disciplinas do plano.", "timeout no plano")
  })

  it("getActivePlanDisciplines: falha em study_plan_items retorna error preenchido", async () => {
    seed({
      study_plans: [
        { id: "plan-1", user_id: USER, name: "Plano", active: true, status: "ACTIVE", generated_at: "2026-10-01" },
      ],
    })
    ;(H.db as FakePostgrest).failOn("study_plan_items", 1, "timeout nos itens")
    const res = await disciplinesAction.getActivePlanDisciplines()
    assertGenericError(res.error, "Erro ao carregar disciplinas do plano.", "timeout nos itens")
  })

  it("getActivePlanDisciplines: usuário sem plano continua vazio com error null", async () => {
    const res = await disciplinesAction.getActivePlanDisciplines()
    assert.equal(res.hasActivePlan, false)
    assert.deepEqual(res.disciplines, [])
    assert.equal(res.error, null)
  })

  it("getDisciplinesForAutocomplete: falha no catálogo retorna error preenchido (não lista vazia silenciosa)", async () => {
    ;(H.db as FakePostgrest).failOn("disciplines", 2, "catálogo indisponível")
    const res = await disciplinesAction.getDisciplinesForAutocomplete()
    assert.deepEqual(res.allDisciplines, [])
    assertGenericError(res.error, "Erro ao carregar disciplinas.", "catálogo indisponível")
  })

  it("getDisciplinesForAutocomplete: falha no plano ativo retorna error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_plans", 1, "plano fora do ar")
    const res = await disciplinesAction.getDisciplinesForAutocomplete()
    assertGenericError(res.error, "Erro ao carregar disciplinas.", "plano fora do ar")
  })

  it("getStudyCenterData: falha no catálogo retorna error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("disciplines", 2, "catálogo indisponível")
    const res = await disciplinesAction.getStudyCenterData()
    assert.equal(res.suggestionsSource, "NONE")
    assert.deepEqual(res.suggestions, [])
    assertGenericError(res.error, "Erro ao carregar dados de estudo.", "catálogo indisponível")
  })

  it("getStudyCenterData: falha no ciclo (sem plano) retorna error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycles", 1, "falha ao buscar ciclo")
    const res = await disciplinesAction.getStudyCenterData()
    assert.equal(res.suggestionsSource, "NONE")
    assertGenericError(res.error, "Erro ao carregar dados de estudo.", "falha ao buscar ciclo")
  })

  it("getStudyCenterData: falha nos itens do ciclo retorna error preenchido", async () => {
    seed({
      study_cycles: [
        {
          id: CYCLE,
          user_id: USER,
          name: "Ciclo",
          status: "ACTIVE",
          current_item_index: 0,
          current_round: 1,
          total_rounds_done: 0,
          current_item_progress_min: 0,
          created_at: "2026-10-01T00:00:00Z",
          updated_at: "2026-10-01T00:00:00Z",
        },
      ],
    })
    ;(H.db as FakePostgrest).failOn("study_cycle_items", 1, "falha nos itens do ciclo")
    const res = await disciplinesAction.getStudyCenterData()
    assertGenericError(res.error, "Erro ao carregar dados de estudo.", "falha nos itens do ciclo")
  })

  it("getStudyCenterData: falha no histórico (sem plano/ciclo) retorna error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_history", 1, "falha no histórico")
    const res = await disciplinesAction.getStudyCenterData()
    assert.equal(res.suggestionsSource, "NONE")
    assertGenericError(res.error, "Erro ao carregar dados de estudo.", "falha no histórico")
  })

  it("getStudyCenterData: ausência real (sem plano/ciclo/histórico) continua vazia com error null", async () => {
    const res = await disciplinesAction.getStudyCenterData()
    assert.equal(res.hasActivePlan, false)
    assert.deepEqual(res.planDisciplines, [])
    assert.equal(res.suggestionsSource, "NONE")
    assert.deepEqual(res.suggestions, [])
    assert.equal(res.error, null)
    assert.equal(res.allDisciplines.length, 1)
  })
})

describe("get-study-discipline-suggestions.action — erro exposto, ausência real vazia", () => {
  it("getStudyDisciplineSuggestions: falha no ciclo retorna error preenchido em vez de NONE silencioso", async () => {
    ;(H.db as FakePostgrest).failOn("study_cycles", 1, "falha ao buscar ciclo")
    const res = await suggestionsAction.getStudyDisciplineSuggestions()
    assert.equal(res.source, "NONE")
    assert.deepEqual(res.suggestions, [])
    assertGenericError(res.error, "Erro ao carregar sugestões de disciplinas.", "falha ao buscar ciclo")
  })

  it("getStudyDisciplineSuggestions: falha no histórico retorna error preenchido", async () => {
    ;(H.db as FakePostgrest).failOn("study_history", 1, "falha no histórico")
    const res = await suggestionsAction.getStudyDisciplineSuggestions()
    assert.equal(res.source, "NONE")
    assert.deepEqual(res.suggestions, [])
    assertGenericError(res.error, "Erro ao carregar sugestões de disciplinas.", "falha no histórico")
  })

  it("getStudyDisciplineSuggestions: ausência real devolve NONE com error null", async () => {
    const res = await suggestionsAction.getStudyDisciplineSuggestions()
    assert.equal(res.source, "NONE")
    assert.deepEqual(res.suggestions, [])
    assert.equal(res.error, null)
  })
})
