import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { EMPTY_DISCIPLINE_IDENTITY } from "@/domain/disciplines/discipline-identity"
import type { SimuladoRecord, SimuladoRecordSubject } from "@/domain/simulados/types"

import { buildStudentMentorContext, type MentorContextInput, type MentorStatsInput } from "./student-context.builder"

// Fase 3B item 3 (frente B) — Mentor: média única acertos ÷ questões,
// ponderada/máxima/corte/CEBRASPE quando existirem e metas reais do
// usuário (100 questões/6 dias, sem descartar por coincidir com o padrão).

const NOW = new Date("2026-12-25T15:00:00Z")

function subj(name: string, q: number, c: number, weight?: number): SimuladoRecordSubject {
  return {
    disciplineId: name.toLowerCase(),
    disciplineName: name,
    questionsCount: q,
    correctCount: c,
    wrongCount: q - c,
    blankCount: 0,
    accuracy: Math.round((c / q) * 1000) / 10,
    ...(weight !== undefined ? { weight } : {}),
  }
}

function rec(partial: Partial<SimuladoRecord> & Pick<SimuladoRecord, "id" | "simuladoDate" | "totalQuestions" | "totalCorrect" | "subjects">): SimuladoRecord {
  const q = partial.totalQuestions
  const c = partial.totalCorrect
  return {
    userId: "u",
    name: partial.id,
    examName: "",
    roleName: "",
    source: "TEC",
    sourceCustom: null,
    exam_board: null,
    exam_board_custom: null,
    totalWrong: q - c,
    totalBlank: 0,
    accuracy: Math.round((c / q) * 1000) / 10,
    timeSpentSeconds: null,
    notes: null,
    scoringRule: "PERCENTUAL",
    penaltyScore: null,
    createdAt: `${partial.simuladoDate}T12:00:00Z`,
    updatedAt: `${partial.simuladoDate}T12:00:00Z`,
    ...partial,
  }
}

function stats(partial: Partial<MentorStatsInput> = {}): MentorStatsInput {
  return {
    sessions: [],
    attempts: [],
    disciplines: [],
    userDisciplines: [],
    reviewItems: [],
    reviewsCompletedLast30: 0,
    activePlan: null,
    activePlanError: false,
    weekStartDay: 1,
    simulados: [],
    identity: EMPTY_DISCIPLINE_IDENTITY,
    ...partial,
  }
}

function build(partial: Partial<MentorContextInput> = {}) {
  return buildStudentMentorContext({
    now: NOW,
    stats: stats(),
    cycle: { status: "NO_DATA", overview: null },
    profileGoals: { status: "OK", weeklyStudyHours: null, weeklyQuestionsGoal: 100, weeklyStudyDaysGoal: 6 },
    target: { status: "NO_DATA", examName: null, examDate: null },
    sources: ["teste"],
    ...partial,
  })
}

describe("fase3b item 3 — Mentor", () => {
  it("metas reais 100 questões/6 dias não são descartadas e viram fato", () => {
    const c = build()
    assert.equal(c.goals.weeklyQuestions?.target, 100)
    assert.equal(c.goals.weeklyDays?.target, 6)
    assert.equal(c.goals.status, "OK")
    const messages = c.insights.filter((i) => i.type === "GOAL_PROGRESS").map((i) => i.message)
    assert.ok(messages.some((m) => m.includes("0 de 100")), messages.join(" | "))
    assert.ok(messages.some((m) => m.includes("0 de 6")), messages.join(" | "))
    const ids = c.insights.map((i) => i.id)
    assert.equal(new Set(ids).size, ids.length, "ids de insight únicos")
  })

  it("média única acertos ÷ questões com numerador/denominador", () => {
    const c = build({
      stats: stats({
        simulados: [
          rec({ id: "pequeno", simuladoDate: "2026-12-01", totalQuestions: 10, totalCorrect: 10, subjects: [] }),
          rec({ id: "grande", simuladoDate: "2026-12-08", totalQuestions: 90, totalCorrect: 72, subjects: [] }),
        ],
      }),
    })
    assert.equal(c.simulations.averageAccuracy, 82)
    assert.equal(c.simulations.totalCorrect, 82)
    assert.equal(c.simulations.totalQuestions, 100)
    // Sem peso/máxima/corte/CEBRASPE, ponderada não é inventada.
    assert.equal(c.simulations.weighted, null)
    const last = c.insights.find((i) => i.type === "LAST_SIMULADO")
    assert.ok(last && !/ponderada|corte|CEBRASPE/.test(last.message), last?.message)
  })

  it("ponderada, máxima, corte e CEBRASPE do último simulado quando existirem", () => {
    const c = build({
      stats: stats({
        simulados: [
          rec({
            id: "primeiro",
            simuladoDate: "2026-12-01",
            totalQuestions: 10,
            totalCorrect: 10,
            subjects: [subj("Português", 10, 10)],
          }),
          rec({
            id: "cebraspe",
            simuladoDate: "2026-12-08",
            totalQuestions: 20,
            totalCorrect: 14,
            subjects: [subj("Português", 10, 8, 2), subj("Matemática", 10, 6, 1)],
            scoringRule: "CEBRASPE",
            penaltyPerWrong: 1,
            maxScore: 60,
            cutoffScore: 30,
          }),
        ],
      }),
    })
    // Média simples única: 24/30 = 80.
    assert.equal(c.simulations.averageAccuracy, 80)
    const w = c.simulations.weighted
    assert.ok(w)
    // Ponderada média: (10 + 14) ÷ (10 + 30) = 60.
    assert.equal(w.averageAccuracy, 60)
    // Último: ((8−2)×2 + (6−4)×1) ÷ 30 = 46,7%; nota 46,7% de 60 = 28,02.
    assert.equal(w.lastAccuracy, 46.7)
    assert.equal(w.lastScore, 28.02)
    assert.equal(w.lastMaxScore, 60)
    assert.equal(w.lastCutoffScore, 30)
    assert.equal(w.lastCutoffAccuracy, 50)
    assert.equal(w.lastScoringRule, "CEBRASPE")
    // Líquido CEBRASPE: (14 − 6) ÷ 20 = 40%.
    assert.equal(w.lastNetAccuracy, 40)
    assert.equal(w.hasWeightedSubjects, true)

    const last = c.insights.find((i) => i.type === "LAST_SIMULADO")
    assert.ok(last)
    assert.match(last.message, /nota ponderada 28,02 de 60/)
    assert.match(last.message, /corte 30, abaixo por 1,98/)
    assert.match(last.message, /CEBRASPE: líquido 40%/)
  })

  it("wiring fase 3 fechamento: payload das Estatísticas carrega máxima/corte/pesos/regra até o builder", () => {
    // Leitura: select * do simulado (max_score/cutoff_score/scoring_rule)
    // + weight das matérias, mapeados para maxScore/cutoffScore/scoringRule.
    const read = readFileSync("src/application/simulados/simulado-records.read.ts", "utf8")
    assert.match(read, /\.select\("\*"\)/)
    assert.match(read, /weight/)
    assert.match(read, /maxScore,\s*\n\s*cutoffScore,/)
    assert.match(read, /scoringRule,/)
    // Payload das Estatísticas: simulados canonizados sem descartar campos
    // (spread do registro) e entregues inteiros ao builder do Mentor.
    const statsAction = readFileSync(
      "src/application/study-analytics/statistics-center.action.ts",
      "utf8",
    )
    assert.match(statsAction, /simulados: canonical\.simulados/)
    const identity = readFileSync("src/application/simulados/simulado-identity.ts", "utf8")
    assert.match(identity, /return \{ \.\.\.record, subjects:/)
    const mentorAction = readFileSync("src/application/mentor/student-context.action.ts", "utf8")
    assert.match(mentorAction, /stats: statsResult\.data/)
  })

  it("wiring: overview mostra metas 100/6, média com acertos/questões e ponderada", () => {
    const ui = readFileSync("src/features/mentor/components/mentor-overview.tsx", "utf8")
    assert.match(ui, /weeklyQuestions/)
    assert.match(ui, /weeklyDays/)
    assert.match(ui, /totalCorrect/)
    assert.match(ui, /Nota ponderada \(último simulado\)/)
  })
})
