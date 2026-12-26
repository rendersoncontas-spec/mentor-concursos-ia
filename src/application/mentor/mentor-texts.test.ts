import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import type { SessionRecord } from "@/application/study-analytics/engine/stats-engine"
import { EMPTY_DISCIPLINE_IDENTITY } from "@/domain/disciplines/discipline-identity"

import { buildStudentMentorContext, type MentorContextInput, type MentorStatsInput } from "./student-context.builder"

// Aceite logado 22/12/2026: textos estranhos da tela do Mentor.
// 1) "4 sessões em 1 dias" — pluralização.
// 2) "0 de 1 disciplinas com progresso registrado (50%)" — o percentual é
//    cobertura de tópicos e a contagem era de disciplinas (métricas misturadas).

const NOW = new Date("2026-10-06T15:00:00Z")

let seq = 0
function ses(day: string): SessionRecord {
  seq += 1
  return {
    id: `s${seq}`, disciplineId: "ct", disciplineName: "Matéria ct", disciplineArea: null,
    startedAt: `${day}T15:00:00Z`, finishedAt: null, durationMinutes: 30, activeMinutes: null, pausedMinutes: null,
    completed: true, interrupted: false, focusScore: null, energyLevel: null, difficulty: null, studyType: "TEORIA",
    studySource: "FREE", pagesRead: 0, questionsAnswered: 0, questionsCorrect: 0, flashcardsReviewed: 0,
    topicName: null, focusPercentage: null, plannedMinutes: null, notes: null, focusSound: null,
  }
}

function stats(partial: Partial<MentorStatsInput> = {}): MentorStatsInput {
  return {
    sessions: [], attempts: [], disciplines: [], userDisciplines: [], reviewItems: [], reviewsCompletedLast30: 0,
    activePlan: null, activePlanError: false, weekStartDay: 1, simulados: [], identity: EMPTY_DISCIPLINE_IDENTITY, ...partial,
  }
}

function build(partial: Partial<MentorStatsInput>) {
  const input: MentorContextInput = {
    now: NOW,
    stats: stats(partial),
    cycle: { status: "NO_DATA", overview: null },
    profileGoals: { status: "OK", weeklyStudyHours: null, weeklyQuestionsGoal: 100, weeklyStudyDaysGoal: 6 },
    target: { status: "NO_DATA", examName: null, examDate: null },
    sources: ["teste"],
  }
  return buildStudentMentorContext(input)
}

describe("textos do Mentor — pluralização", () => {
  it("4 sessões em 1 dia (nunca '1 dias')", () => {
    const ctx = build({ sessions: [ses("2026-10-05"), ses("2026-10-05"), ses("2026-10-05"), ses("2026-10-05")] })
    const insight = ctx.insights.find((i) => i.type === "STUDY_LAST_7_DAYS")
    assert.ok(insight)
    assert.match(insight.message, /4 sessões em 1 dia\)/)
    assert.doesNotMatch(insight.message, /1 dias/)
  })

  it("1 sessão em 1 dia", () => {
    const ctx = build({ sessions: [ses("2026-10-05")] })
    const insight = ctx.insights.find((i) => i.type === "STUDY_LAST_7_DAYS")
    assert.ok(insight)
    assert.match(insight.message, /1 sessão em 1 dia\)/)
  })

  it("visão do Mentor usa o helper de plural no hint de sessões/dias", () => {
    const src = readFileSync("src/features/mentor/components/mentor-overview.tsx", "utf8")
    assert.match(src, /pluralize\(study\.last7\.sessions, "sessão", "sessões"\)/)
    assert.match(src, /pluralize\(study\.last7\.studiedDays, "dia", "dias"\)/)
  })
})

describe("textos do Mentor — progresso no edital sem misturar métricas", () => {
  it("1 de 2 tópicos (50%) separado de 0 de 1 disciplina por status", () => {
    const ctx = build({
      sessions: [ses("2026-10-05")],
      userDisciplines: [{ disciplineId: "ct", status: "NOT_STARTED", topicsTotal: 2, topicsCompleted: 1 }],
    })
    assert.equal(ctx.edital.percentage, 50)
    assert.equal(ctx.edital.topicsTotal, 2)
    assert.equal(ctx.edital.topicsCompleted, 1)
    const insight = ctx.insights.find((i) => i.type === "EDITAL_PROGRESS")
    assert.ok(insight)
    assert.match(insight.message, /Tópicos do edital concluídos: 1 de 2 \(50%\)/)
    assert.match(insight.message, /Disciplinas do edital concluídas por status: 0 de 1/)
    assert.doesNotMatch(insight.message, /[Dd]isciplinas[^.]*\(50%\)/)
  })

  it("sem tópicos, o percentual é a leitura por status e o texto acompanha", () => {
    const ctx = build({
      sessions: [ses("2026-10-05")],
      userDisciplines: [
        { disciplineId: "ct", status: "COMPLETED" },
        { disciplineId: "pt", status: "NOT_STARTED" },
      ],
    })
    assert.equal(ctx.edital.percentage, 50)
    const insight = ctx.insights.find((i) => i.type === "EDITAL_PROGRESS")
    assert.ok(insight)
    assert.match(insight.message, /Disciplinas do edital concluídas por status: 1 de 2 \(50%\)/)
  })

  it("cartão Progresso no edital: denominador é total de tópicos, rótulo 'tópicos'", () => {
    // Fase 4D: widgets divididos em arquivos irmãos; a trava lê o conjunto.
    const src = [
      "dashboard-widget-catalog.tsx",
      "dashboard-widgets-tempo.tsx",
      "dashboard-widgets-questoes.tsx",
      "dashboard-widgets-materias.tsx",
      "dashboard-widget-calendario.tsx",
      "dashboard-widget-shared.ts",
    ]
      .map((f) => readFileSync(`src/features/dashboard/components/${f}`, "utf8"))
      .join("\n")
    assert.match(src, /const total = completed \+ \(snapshot\?\.stats\?\.pendingTopics \?\? 0\)/)
    assert.match(src, /pluralWord\(total, "tópico", "tópicos"\)/)
  })
})
