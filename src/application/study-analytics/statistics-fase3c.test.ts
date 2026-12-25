import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  computePlanning,
  computeTopicStats,
  normalizeTopicNameKey,
  type DailyBucket,
  type SessionRecord,
} from "./engine/stats-engine"

/**
 * Fase 3C (números honestos 2) — Estatísticas: questões da semana
 * batendo com o Dashboard (ao vivo 10 × 20 no Planejado × Realizado),
 * tempo do tópico coerente, código cru fora da tela e sequência
 * rotulada com escopo/período.
 */

function bucket(date: string, minutes: number, questions: number): DailyBucket {
  return {
    date,
    minutes,
    activeMinutes: minutes,
    pausedMinutes: 0,
    sessions: minutes > 0 || questions > 0 ? 1 : 0,
    completedSessions: 0,
    interruptedSessions: 0,
    pages: 0,
    questions,
    correct: 0,
    wrong: questions,
    accuracy: questions > 0 ? 0 : null,
    flashcards: 0,
    focusSum: 0,
    focusCount: 0,
    focusAvg: null,
    attempts: 0,
  }
}

function session(partial: Partial<SessionRecord>): SessionRecord {
  return {
    id: "s1",
    disciplineId: "disc-1",
    disciplineName: "Constitucional",
    disciplineArea: null,
    startedAt: "2026-12-24T15:00:00-03:00",
    finishedAt: null,
    durationMinutes: 60,
    activeMinutes: null,
    pausedMinutes: null,
    completed: true,
    interrupted: false,
    focusScore: null,
    energyLevel: null,
    difficulty: null,
    studyType: null,
    studySource: null,
    pagesRead: 0,
    questionsAnswered: 0,
    questionsCorrect: 0,
    flashcardsReviewed: 0,
    topicName: null,
    focusPercentage: null,
    plannedMinutes: null,
    notes: null,
    focusSound: null,
    ...partial,
  }
}

// Sexta 25/12/2026; semana começando no domingo = 20/12 a 26/12.
const NOW = new Date("2026-12-25T15:00:00-03:00")
const PLAN = {
  weeklyHours: 10,
  weeklyQuestions: 50,
  weeklyDays: 5,
  items: [{ dayOfWeek: 1, durationMinutes: 120, disciplineId: "disc-1" }],
}

describe("questões da semana × Dashboard (fase 3C)", () => {
  it("dia só de questões (0 minutos) conta: 10 + 10 = 20, não 10", () => {
    const planning = computePlanning(
      PLAN,
      [bucket("2026-12-22", 0, 10), bucket("2026-12-24", 60, 10)],
      NOW,
      "America/Sao_Paulo",
      0,
    )
    assert.equal(planning.actualWeekQuestions, 20)
    assert.equal(planning.actualWeekMinutes, 60)
    // Dia ativo continua exigindo minutos > 0 (como o Dashboard).
    assert.equal(planning.actualWeekDays, 1)
  })

  it("questões fora da semana não entram; dia futuro dentro da semana entra", () => {
    const planning = computePlanning(
      PLAN,
      [
        bucket("2026-12-19", 60, 7),
        bucket("2026-12-26", 0, 3),
        bucket("2026-12-27", 60, 5),
      ],
      NOW,
      "America/Sao_Paulo",
      0,
    )
    assert.equal(planning.actualWeekQuestions, 3)
  })

  it("wiring: Planejado × Realizado usa histórico sem filtro da tela", () => {
    const view = readFileSync(
      "src/features/statistics/components/statistics-center-view.tsx",
      "utf8",
    )
    assert.match(view, /const planningBuckets = useMemo/)
    assert.match(view, /payload\?\.sessions \?\? \[\],\s+payload\?\.attempts \?\? \[\]/)
    assert.match(view, /computePlanning\(payload\?\.activePlan \?\? null, planningBuckets/)
    assert.match(view, /semana atual, mesma conta do Dashboard/)
  })

  it("wiring: início da semana pela mesma resolução do Dashboard", () => {
    const action = readFileSync(
      "src/application/study-analytics/statistics-center.action.ts",
      "utf8",
    )
    assert.match(action, /resolveWeekStartDay\(\s+prefs\?\.\["firstDayOfWeek"\]/)
    assert.doesNotMatch(action, /prefs\?\.\["primeiroDia"\]/)
  })
})

describe("tempo do tópico coerente (fase 3C)", () => {
  it("mesmo tópico digitado de dois jeitos é uma linha só, com clamp", () => {
    const topics = computeTopicStats(
      [
        session({
          id: "a",
          topicName: "Função Administrativa",
          durationMinutes: 90.5,
          questionsAnswered: 10,
          questionsCorrect: 12,
          pagesRead: -5,
        }),
        session({
          id: "b",
          topicName: "  funcao   administrativa ",
          durationMinutes: -30,
          questionsAnswered: 2,
          questionsCorrect: 1,
          pagesRead: 3,
        }),
      ],
      NOW,
      "America/Sao_Paulo",
    )
    assert.equal(topics.length, 1)
    // Tempo = duration_minutes clampado/arredondado, como no resto.
    assert.equal(topics[0]?.minutes, 91)
    assert.equal(topics[0]?.sessions, 2)
    assert.equal(topics[0]?.questions, 12)
    // Acertos limitados às respondidas por sessão: erros nunca < 0.
    assert.equal(topics[0]?.correct, 11)
    assert.equal(topics[0]?.wrong, 1)
    assert.equal(topics[0]?.pages, 3)
  })

  it("tópico com :: no nome não é cortado; disciplinas distintas não fundem", () => {
    const topics = computeTopicStats(
      [
        session({ id: "a", topicName: "Parte :: Geral", disciplineId: "disc-1" }),
        session({ id: "b", topicName: "Parte :: Geral", disciplineId: "disc-2" }),
      ],
      NOW,
      "America/Sao_Paulo",
    )
    assert.equal(topics.length, 2)
    assert.equal(topics[0]?.topicName, "Parte :: Geral")
    assert.equal(normalizeTopicNameKey("  Função   X "), "funcao x")
  })
})

describe("rótulos pt-BR e escopo da sequência (fase 3C)", () => {
  it("wiring: sem código cru EM_ESTUDO/NOT_STARTED e sequência no período", () => {
    const view = readFileSync(
      "src/features/statistics/components/statistics-center-view.tsx",
      "utf8",
    )
    assert.doesNotMatch(view, /hint="status (EM_ESTUDO|NOT_STARTED)"/)
    assert.match(view, /hint="disciplinas em estudo"/)
    assert.match(view, /hint="disciplinas não iniciadas"/)
    // Sequência rotulada com período/filtros: não contradiz o recorde
    // do histórico inteiro fora do período selecionado.
    assert.match(view, /Sequência e frequência no período selecionado \(\$\{exportPeriodLabel\}\)/)
    assert.match(view, /Maior sequência no período/)
    assert.match(view, /label: "Maior sequência \(no período\)"/)
  })
})
