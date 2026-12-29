// Janela inicial das Estatísticas: o recorte no servidor tem que entregar
// exatamente os registros que a tela usa no período padrão de 90 dias e no
// Planejado × Realizado (semana atual inteira) — nem um a menos, senão um
// número exibido muda; e tem que avisar (complete=false) quando ficou
// registro fora, para período maior buscar o histórico completo.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { QuestionAttemptRecord, SessionRecord } from "./engine/stats-engine"
import {
  rangeNeedsFullHistory,
  statisticsInitialWindow,
  statisticsSessionAggregates,
  windowStatisticsRecords,
} from "./statistics-window"

// 28/12/2026 12:00 em America/Sao_Paulo (segunda-feira).
const NOW = new Date("2026-12-28T15:00:00.000Z")

function session(id: string, startedAt: string, extra: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id,
    disciplineId: null,
    disciplineName: null,
    disciplineArea: null,
    startedAt,
    finishedAt: null,
    durationMinutes: 30,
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
    ...extra,
  }
}

function attempt(id: string, answeredAt: string | null): QuestionAttemptRecord {
  return { id, questionId: null, disciplineId: null, correct: true, answeredAt }
}

describe("statisticsInitialWindow", () => {
  it("começa 89 dias antes de hoje e termina no fim da semana atual", () => {
    // Semana começando no domingo: 27/12/2026 (dom) a 02/01/2027 (sáb).
    assert.deepEqual(statisticsInitialWindow(NOW, 0), {
      startKey: "2026-09-30",
      endKey: "2027-01-02",
    })
  })

  it("respeita o início de semana configurado pelo aluno", () => {
    // Semana começando na segunda: 28/12/2026 (seg) a 03/01/2027 (dom).
    assert.equal(statisticsInitialWindow(NOW, 1).endKey, "2027-01-03")
  })
})

describe("windowStatisticsRecords", () => {
  it("inclui o primeiro dia da janela no fuso de São Paulo e exclui a véspera", () => {
    const { sessions, window } = windowStatisticsRecords(
      [
        session("vespera", "2026-09-30T02:59:00.000Z"), // 29/09 23:59 em SP
        session("primeiro-dia", "2026-09-30T03:00:00.000Z"), // 30/09 00:00 em SP
        session("hoje", "2026-12-28T15:00:00.000Z"),
      ],
      [],
      NOW,
      0,
    )
    assert.deepEqual(
      sessions.map((s) => s.id),
      ["primeiro-dia", "hoje"],
    )
    assert.equal(window.complete, false)
  })

  it("inclui dia futuro dentro da semana atual (Planejado) e exclui depois dela", () => {
    const { sessions } = windowStatisticsRecords(
      [
        session("sabado-da-semana", "2027-01-02T15:00:00.000Z"),
        session("semana-que-vem", "2027-01-03T15:00:00.000Z"),
      ],
      [],
      NOW,
      0,
    )
    assert.deepEqual(
      sessions.map((s) => s.id),
      ["sabado-da-semana"],
    )
  })

  it("tentativa sem data continua na janela; tentativa antiga sai", () => {
    const { attempts, window } = windowStatisticsRecords(
      [],
      [attempt("sem-data", null), attempt("antiga", "2026-01-10T15:00:00.000Z")],
      NOW,
      0,
    )
    assert.deepEqual(
      attempts?.map((a) => a.id),
      ["sem-data"],
    )
    assert.equal(window.complete, false)
  })

  it("attempts null (leitura falhou) continua null, nunca lista vazia", () => {
    const { attempts, window } = windowStatisticsRecords(
      [session("hoje", "2026-12-28T15:00:00.000Z")],
      null,
      NOW,
      0,
    )
    assert.equal(attempts, null)
    assert.equal(window.complete, true)
  })

  it("janela com todo o histórico é complete", () => {
    const { window } = windowStatisticsRecords(
      [session("hoje", "2026-12-28T15:00:00.000Z")],
      [attempt("hoje", "2026-12-28T15:00:00.000Z")],
      NOW,
      0,
    )
    assert.equal(window.complete, true)
  })
})

describe("statisticsSessionAggregates", () => {
  it("disciplinas e tipos do histórico inteiro, primeira ocorrência vence", () => {
    const aggregates = statisticsSessionAggregates([
      session("1", "2026-01-01T15:00:00.000Z", {
        disciplineId: "d1",
        disciplineName: "Português",
        disciplineArea: "Linguagens",
        studyType: "TEORIA",
      }),
      session("2", "2026-01-02T15:00:00.000Z", {
        disciplineId: "d1",
        disciplineName: "Nome antigo",
        studyType: "QUESTOES",
      }),
      session("3", "2026-01-03T15:00:00.000Z", { disciplineId: "d2", studyType: "TEORIA" }),
    ])
    assert.deepEqual(aggregates.sessionDisciplines, [
      { id: "d1", name: "Português", area: "Linguagens" },
      { id: "d2", name: "d2", area: null },
    ])
    assert.deepEqual(aggregates.sessionStudyTypes, ["QUESTOES", "TEORIA"])
    assert.equal(aggregates.totalSessions, 3)
  })
})

describe("rangeNeedsFullHistory", () => {
  const incomplete = { startKey: "2026-09-30", endKey: "2027-01-02", complete: false }

  it("períodos dentro da janela não buscam o histórico completo", () => {
    assert.equal(rangeNeedsFullHistory(incomplete, "7", "", ""), false)
    assert.equal(rangeNeedsFullHistory(incomplete, "30", "", ""), false)
    assert.equal(rangeNeedsFullHistory(incomplete, "90", "", ""), false)
    assert.equal(rangeNeedsFullHistory(incomplete, "custom", "2026-10-01", "2026-12-01"), false)
  })

  it("365 dias, Tudo e personalizado fora da janela buscam", () => {
    assert.equal(rangeNeedsFullHistory(incomplete, "365", "", ""), true)
    assert.equal(rangeNeedsFullHistory(incomplete, "all", "", ""), true)
    assert.equal(rangeNeedsFullHistory(incomplete, "custom", "2026-01-01", "2026-12-01"), true)
    assert.equal(rangeNeedsFullHistory(incomplete, "custom", "2026-10-01", "2027-02-01"), true)
  })

  it("sem janela ou janela completa nunca busca", () => {
    assert.equal(rangeNeedsFullHistory(null, "all", "", ""), false)
    assert.equal(rangeNeedsFullHistory(undefined, "all", "", ""), false)
    assert.equal(rangeNeedsFullHistory({ ...incomplete, complete: true }, "all", "", ""), false)
  })
})
