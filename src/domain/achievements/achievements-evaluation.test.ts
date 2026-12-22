// Fase 2 (conquistas confiáveis) — comportamento da avaliação pura:
// recorde de sequência, permanência do desbloqueio persistido e a guarda
// que impede marcar vistas/celebrar quando uma fonte falhou.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { ACHIEVEMENTS_LIST } from "./achievements.types"
import {
  achievementsResultAllowsCelebration,
  derivedUnlockedAchievementIds,
  evaluateAchievementUnlock,
  mergeUnlockedAchievementIds,
  newlyUnlockedAchievementIds,
  type AchievementFactsInput,
} from "./achievements-evaluation"

function facts(overrides: Partial<AchievementFactsInput> = {}): AchievementFactsInput {
  return {
    streak: 0,
    longestStreak: 0,
    totalMinutes: 0,
    totalQuestions: 0,
    overallAccuracy: 0,
    reviews: 0,
    simulados: 0,
    simuladoAvgScore: 0,
    plans: 0,
    sessions: 0,
    onboardingCompleted: false,
    morningSessions: 0,
    afternoonSessions: 0,
    nightSessions: 0,
    distinctTopicsStudied: 0,
    bestDisciplineAcc30: 0,
    bestDisciplineAcc50: 0,
    planDaysTotal: 0,
    planDaysDone: 0,
    adherencePercentage: 0,
    replanRecoveredCount: 0,
    editalTopicsTotal: 0,
    editalTopicsStudied: 0,
    ...overrides,
  }
}

function def(id: string) {
  const found = ACHIEVEMENTS_LIST.find((item) => item.id === id)
  assert.ok(found, id)
  return found
}

describe("Fase 2 — constância avalia pelo recorde, não pela sequência atual", () => {
  it("sequência quebrada (atual 1) com recorde 7 mantém STREAK_7_DAYS", () => {
    const result = evaluateAchievementUnlock(
      def("STREAK_7_DAYS"),
      facts({ streak: 1, longestStreak: 7 }),
    )
    assert.equal(result.unlocked, true)
    assert.equal(result.currentValue, 7)
  })

  it("recorde abaixo da meta não desbloqueia, mesmo com sequência atual igual", () => {
    const result = evaluateAchievementUnlock(
      def("STREAK_7_DAYS"),
      facts({ streak: 6, longestStreak: 6 }),
    )
    assert.equal(result.unlocked, false)
    assert.equal(result.currentValue, 6)
  })

  it("fixture antigo sem longestStreak cai para a sequência atual", () => {
    const withoutRecord = facts({ streak: 3 })
    // exactOptionalPropertyTypes: ausência é delete, não undefined.
    delete withoutRecord.longestStreak
    assert.equal(evaluateAchievementUnlock(def("STREAK_3_DAYS"), withoutRecord).unlocked, true)
  })

  it("PLAN_MASTER_4_WEEKS usa o recorde de 28 dias", () => {
    const result = evaluateAchievementUnlock(
      def("PLAN_MASTER_4_WEEKS"),
      facts({ streak: 2, longestStreak: 28, adherencePercentage: 95 }),
    )
    assert.equal(result.unlocked, true)
    assert.equal(result.currentValue, 4)
  })
})

describe("Fase 2 — desbloqueio persistido é permanente", () => {
  it("sobrevive à queda dos fatos (acurácia, simulados, sequência)", () => {
    // Antes: acurácia 85% em 100 questões + 5 simulados desbloqueavam.
    const before = derivedUnlockedAchievementIds(
      facts({ totalQuestions: 100, overallAccuracy: 85, simulados: 5, streak: 7, longestStreak: 7 }),
    )
    assert.ok(before.includes("ACCURACY_85"))
    assert.ok(before.includes("SIMULADOS_5"))

    // Depois: acurácia caiu, simulado foi excluído, sequência quebrou.
    const after = derivedUnlockedAchievementIds(
      facts({ totalQuestions: 100, overallAccuracy: 40, simulados: 0, streak: 0, longestStreak: 7 }),
    )
    assert.equal(after.includes("ACCURACY_85"), false)
    assert.equal(after.includes("SIMULADOS_5"), false)

    const merged = mergeUnlockedAchievementIds(after, before)
    assert.ok(merged.includes("ACCURACY_85"), "persistida não volta a cinza")
    assert.ok(merged.includes("SIMULADOS_5"), "persistida não volta a cinza")
    assert.ok(merged.includes("STREAK_7_DAYS"))
  })

  it("merge ignora id desconhecido e segue a ordem do catálogo", () => {
    const merged = mergeUnlockedAchievementIds(["HOURS_10"], ["NAO_EXISTE", "FIRST_ACCOUNT"])
    assert.deepEqual(merged, ["FIRST_ACCOUNT", "HOURS_10"])
  })

  it("newlyUnlocked só traz o que ainda não está persistido (idempotente)", () => {
    assert.deepEqual(
      newlyUnlockedAchievementIds(["FIRST_ACCOUNT", "HOURS_10"], ["FIRST_ACCOUNT"]),
      ["HOURS_10"],
    )
    assert.deepEqual(newlyUnlockedAchievementIds(["FIRST_ACCOUNT"], ["FIRST_ACCOUNT"]), [])
  })

  it("sem persistência (migração não aplicada) vale só a derivação, sem quebrar", () => {
    const derived = derivedUnlockedAchievementIds(facts({ sessions: 1 }))
    assert.deepEqual(mergeUnlockedAchievementIds(derived, []), derived)
    assert.ok(derived.includes("FIRST_SESSION"))
  })
})

describe("Fase 2 — falha não marca vistas nem celebra", () => {
  it("primeira visita com falha (data null + fonte indisponível) não celebra", () => {
    assert.equal(
      achievementsResultAllowsCelebration({ data: null, unavailableSources: ["history"] }),
      false,
    )
  })

  it("data presente mas com fonte indisponível também não celebra", () => {
    assert.equal(
      achievementsResultAllowsCelebration({
        data: facts(),
        unavailableSources: ["editalCoverage"],
      }),
      false,
    )
  })

  it("sem dados ainda (zeros legítimos, nenhuma fonte indisponível) pode marcar vistas", () => {
    assert.equal(
      achievementsResultAllowsCelebration({ data: facts(), unavailableSources: [] }),
      true,
    )
  })
})
