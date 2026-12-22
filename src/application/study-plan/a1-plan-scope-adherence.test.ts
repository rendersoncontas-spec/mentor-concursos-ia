// ============================================================================
// A1 (frente planos) — escopo do plano + lista de Planos honesta.
//
// 1. Plano exibido é o do concurso ativo (legado sem vínculo vale).
// 2. Cada plano da lista é identificado pelo concurso dele.
// 3. Aderência é da semana corrente, sem teto de 100% — nunca acumulativa
//    desde a criação do plano ("100% cumprido" ao lado de "122% da meta
//    semanal" era esse acúmulo travado).
// ============================================================================

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { resolveWeekStartDay } from "../../lib/study-time-calculator.ts"
import {
  computeWeeklyPlanAdherence,
  isSamePlanTarget,
  resolvePlanTargetInfo,
} from "./plan-card-scope.ts"

// Terça-feira, 22/12/2026, meio-dia em São Paulo.
const NOW = new Date("2026-12-22T15:00:00Z")

describe("A1 — concurso de cada plano na lista", () => {
  const names = new Map([
    ["alvo-prf", "PRF"],
    ["alvo-receita", "Receita Federal"],
  ])

  it("plano do concurso ativo pertence ao escopo e mostra o nome dele", () => {
    const info = resolvePlanTargetInfo("alvo-prf", "alvo-prf", names)
    assert.equal(info.targetLabel, "PRF")
    assert.equal(info.belongsToActiveTarget, true)
    assert.equal(info.isOtherTarget, false)
  })

  it("plano de outro concurso é identificado e nunca é o vigente do atual", () => {
    const info = resolvePlanTargetInfo("alvo-receita", "alvo-prf", names)
    assert.equal(info.targetLabel, "Receita Federal")
    assert.equal(info.belongsToActiveTarget, false)
    assert.equal(info.isOtherTarget, true)
  })

  it("legado sem vínculo vale para o concurso ativo e se chama sem vínculo", () => {
    const info = resolvePlanTargetInfo(null, "alvo-prf", names)
    assert.equal(info.targetLabel, "Sem vínculo (plano legado)")
    assert.equal(info.targetExamName, null)
    assert.equal(info.belongsToActiveTarget, true)
    assert.equal(info.isOtherTarget, false)
  })

  it("concurso removido não ganha o nome do concurso ativo emprestado", () => {
    const info = resolvePlanTargetInfo("alvo-apagado", "alvo-prf", names)
    assert.equal(info.targetLabel, "Concurso não encontrado")
    assert.equal(info.belongsToActiveTarget, false)
    assert.equal(info.isOtherTarget, true)
  })

  it("sem concurso ativo, nenhum plano é de outro concurso", () => {
    const info = resolvePlanTargetInfo("alvo-receita", null, names)
    assert.equal(info.belongsToActiveTarget, true)
    assert.equal(info.isOtherTarget, false)
  })

  it("versões anteriores só agrupam dentro do mesmo concurso", () => {
    assert.equal(isSamePlanTarget("alvo-prf", "alvo-prf"), true)
    assert.equal(isSamePlanTarget("alvo-receita", "alvo-prf"), false)
    assert.equal(isSamePlanTarget(null, null), true)
    assert.equal(isSamePlanTarget(null, "alvo-prf"), false)
    assert.equal(isSamePlanTarget(undefined, null), true)
  })
})

describe("A1 — aderência da semana corrente, sem teto", () => {
  it("passa de 100% de forma coerente: 732 de 600 planejados = 122%", () => {
    const result = computeWeeklyPlanAdherence({
      weeklyTargetMinutes: 600,
      now: NOW,
      weekStartDay: 0,
      history: [
        { started_at: "2026-12-21T12:00:00-03:00", duration_minutes: 400 },
        { started_at: "2026-12-22T09:00:00-03:00", duration_minutes: 332 },
      ],
    })
    assert.equal(result.weeklyStudiedMinutes, 732)
    assert.equal(result.adherencePercentage, 122)
  })

  it("não é acumulativa: estudo de semanas anteriores não entra", () => {
    const result = computeWeeklyPlanAdherence({
      weeklyTargetMinutes: 600,
      now: NOW,
      weekStartDay: 0,
      history: [
        // Plano antigo com muito estudo acumulado: antes travava em 100%.
        { started_at: "2026-11-02T12:00:00-03:00", duration_minutes: 10000 },
        { started_at: "2026-12-15T12:00:00-03:00", duration_minutes: 600 },
        { started_at: "2026-12-22T09:00:00-03:00", duration_minutes: 150 },
      ],
    })
    assert.equal(result.weeklyStudiedMinutes, 150)
    assert.equal(result.adherencePercentage, 25)
  })

  it("semana no fuso de São Paulo: sábado 23h30 local ainda é esta semana", () => {
    const result = computeWeeklyPlanAdherence({
      weeklyTargetMinutes: 600,
      now: NOW,
      weekStartDay: 0, // domingo 20/12 a sábado 26/12
      history: [
        // 19/12 23h30 em SP (semana anterior), apesar de já ser 20/12 UTC.
        { started_at: "2026-12-20T02:30:00Z", duration_minutes: 600 },
        // 26/12 23h30 em SP (esta semana), apesar de já ser 27/12 UTC.
        { started_at: "2026-12-27T02:30:00Z", duration_minutes: 300 },
      ],
    })
    assert.equal(result.weeklyStudiedMinutes, 300)
    assert.equal(result.adherencePercentage, 50)
  })

  it("respeita o primeiro dia preferido: semana começando na segunda", () => {
    const history = [
      { started_at: "2026-12-20T12:00:00-03:00", duration_minutes: 600 }, // domingo
      { started_at: "2026-12-21T12:00:00-03:00", duration_minutes: 300 }, // segunda
    ]
    const sundayStart = computeWeeklyPlanAdherence({
      weeklyTargetMinutes: 600,
      now: NOW,
      weekStartDay: 0,
      history,
    })
    const mondayStart = computeWeeklyPlanAdherence({
      weeklyTargetMinutes: 600,
      now: NOW,
      weekStartDay: 1,
      history,
    })
    assert.equal(sundayStart.weeklyStudiedMinutes, 900)
    assert.equal(mondayStart.weeklyStudiedMinutes, 300)
  })

  it("sem carga planejada não há aderência; duração inválida não conta", () => {
    const semPlano = computeWeeklyPlanAdherence({
      weeklyTargetMinutes: 0,
      now: NOW,
      history: [{ started_at: "2026-12-22T09:00:00-03:00", duration_minutes: 300 }],
    })
    assert.equal(semPlano.adherencePercentage, null)

    const invalido = computeWeeklyPlanAdherence({
      weeklyTargetMinutes: 600,
      now: NOW,
      history: [
        { started_at: "2026-12-22T09:00:00-03:00", duration_minutes: 0 },
        { started_at: "2026-12-22T10:00:00-03:00", duration_minutes: -60 },
        { started_at: null, duration_minutes: 600 },
      ],
    })
    assert.equal(invalido.weeklyStudiedMinutes, 0)
    assert.equal(invalido.adherencePercentage, 0)
  })
})

describe("A1 — primeiro dia da semana (mesma precedência de Estatísticas)", () => {
  it("preferência textual vence week_start_day; padrão é domingo", () => {
    assert.equal(resolveWeekStartDay("Segunda-feira", 0), 1)
    assert.equal(resolveWeekStartDay("Domingo", 1), 0)
    assert.equal(resolveWeekStartDay(undefined, 1), 1)
    assert.equal(resolveWeekStartDay(undefined, null), 0)
    assert.equal(resolveWeekStartDay(null, undefined), 0)
  })
})
