import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import type { AchievementsFacts } from "@/application/achievements/achievements.action"
import { ACHIEVEMENTS_LIST } from "@/domain/achievements/achievements.types"

/**
 * Fase 3D (itens 6 e 8) — conquistas: fechar a fila de celebração de uma
 * vez, sem texto interno, progresso parcial visível e "—" sem base.
 * Preserva a Fase 2: falha não é zero, permanente, primeira visita sem
 * enxurrada (cobertos em conquistas-fase2-tela.test.ts).
 */
process.env["NEXT_PUBLIC_SUPABASE_URL"] = "https://mock.supabase.co"
process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] = "mock-anon-key"

function viewSource(): string {
  return fs.readFileSync(
    path.join(process.cwd(), "src/features/conquistas/components/conquistas-view.tsx"),
    "utf-8",
  )
}

function facts(overrides: Record<string, unknown> = {}): AchievementsFacts {
  return {
    userId: "usuario-1",
    streak: 0,
    longestStreak: 0,
    totalMinutes: 0,
    totalQuestions: 0,
    overallAccuracy: 0,
    reviews: 0,
    simulados: 0,
    simuladoAvgScore: 0,
    sessions: 0,
    plans: 0,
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
  } as unknown as AchievementsFacts
}

function def(id: string) {
  const found = ACHIEVEMENTS_LIST.find((item) => item.id === id)
  assert.ok(found, id)
  return found
}

describe("Fase 3D — celebração fecha de uma vez", () => {
  it("Fechar todas esvazia a fila; Ver próxima avança uma", async () => {
    const { advanceCelebrationQueue, dismissAllCelebrations } = await import("./conquistas-view")
    const queue = ["A", "B", "C"]
    assert.deepEqual(advanceCelebrationQueue(queue), ["B", "C"])
    assert.deepEqual(dismissAllCelebrations(queue), [])
    assert.deepEqual(dismissAllCelebrations([]), [])
    const src = viewSource()
    assert.ok(src.includes("Fechar todas"), "botão de fechar a fila inteira")
    assert.ok(src.includes("dismissAllCelebrations(queue)"), "botão usa o helper puro")
  })
})

describe("Fase 3D — progresso parcial visível", () => {
  it("Semana Planejada 1/6 é 17% em andamento, não 0%/bloqueada", async () => {
    const { evaluateAchievement, achievementVisualState } = await import("./conquistas-view")
    const result = evaluateAchievement(
      def("PLAN_WEEK_DONE"),
      facts({ planDaysDone: 1, planDaysTotal: 6 }),
    )
    assert.equal(result.unlocked, false)
    assert.equal(result.progressPct, 17)
    assert.equal(result.progressLabel, "17%")
    assert.match(result.progressText, /1 de 6/)
    assert.equal(achievementVisualState(result.unlocked, result.progressPct), "em_andamento")
  })

  it("Semana Planejada completa desbloqueia; sem plano é — sem base", async () => {
    const { evaluateAchievement } = await import("./conquistas-view")
    const done = evaluateAchievement(
      def("PLAN_WEEK_DONE"),
      facts({ planDaysDone: 6, planDaysTotal: 6 }),
    )
    assert.equal(done.unlocked, true)
    assert.equal(done.progressLabel, "100%")
    const noPlan = evaluateAchievement(def("PLAN_WEEK_DONE"), facts())
    assert.equal(noPlan.progressPct, 0)
    assert.equal(noPlan.progressLabel, "—")
    assert.equal(/0 de 0/.test(noPlan.progressText), false)
  })

  it("amostra de acurácia e simulados mostram o parcial", async () => {
    const { evaluateAchievement } = await import("./conquistas-view")
    const accuracy = evaluateAchievement(
      def("ACCURACY_70"),
      facts({ totalQuestions: 15, overallAccuracy: 90 }),
    )
    assert.equal(accuracy.unlocked, false)
    assert.equal(accuracy.progressPct, 50)
    const simulados = evaluateAchievement(def("PERFORMANCE_APPROVAL_RANGE"), facts({ simulados: 1 }))
    assert.equal(simulados.progressPct, 33)
  })
})

describe("Fase 3D — zero sem base é — e sem texto interno", () => {
  it("replanejamento: texto honesto ao usuário, sem 'Ainda não medida'", async () => {
    const { evaluateAchievement } = await import("./conquistas-view")
    for (const id of ["REPLAN_FAST_RECOVERY", "REPLAN_ROUTE_TURN"]) {
      const result = evaluateAchievement(def(id), facts())
      assert.equal(result.unlocked, false)
      assert.equal(result.progressLabel, "—")
      assert.match(result.progressText, /ainda não pode ser desbloqueada/)
    }
    assert.equal(viewSource().includes("Ainda não medida"), false)
  })

  it("aderência/cobertura/disciplina sem base mostram —, não 0%", async () => {
    const { evaluateAchievement } = await import("./conquistas-view")
    assert.equal(evaluateAchievement(def("PLAN_ADHERENCE_80"), facts()).progressLabel, "—")
    assert.equal(evaluateAchievement(def("COVERAGE_25_PCT"), facts()).progressLabel, "—")
    assert.equal(evaluateAchievement(def("DISCIPLINE_STRONG_POINT"), facts()).progressLabel, "—")
    // Com base, 0% continua 0% (aderência medida de verdade).
    const measured = evaluateAchievement(
      def("PLAN_ADHERENCE_80"),
      facts({ planDaysTotal: 6, adherencePercentage: 0 }),
    )
    assert.equal(measured.progressLabel, "0%")
  })

  it("filtros carregando continuam sem contagem zerada (Fase 2 preservada)", () => {
    const src = viewSource()
    assert.ok(src.includes("formatStatusFilterLabel(label, hasFacts ? count : null)"))
    assert.ok(src.includes("ConquistasSummarySkeleton"))
    assert.ok(src.includes("{progressLabel}"), "card mostra o rótulo honesto")
  })
})
