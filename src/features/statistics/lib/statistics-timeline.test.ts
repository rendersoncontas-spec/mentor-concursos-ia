// Linha do tempo por matéria: períodos, granularidade e empilhamento.
// 28/12/2026 é segunda-feira; semana começando no domingo = 27/12 a 02/01.

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { SessionRecord } from "@/application/study-analytics/engine/stats-engine"

import { buildTimelineData, resolveTimelinePeriod } from "./statistics-timeline"

const NOW = new Date("2026-12-28T15:00:00.000Z") // 12:00 em São Paulo

function session(
  id: string,
  startedAt: string,
  minutes: number,
  extra: Partial<SessionRecord> = {},
): SessionRecord {
  return {
    id,
    disciplineId: "d1",
    disciplineName: "Português",
    disciplineArea: null,
    startedAt,
    finishedAt: null,
    durationMinutes: minutes,
    activeMinutes: null,
    pausedMinutes: null,
    completed: true,
    interrupted: false,
    focusScore: null,
    energyLevel: null,
    difficulty: null,
    studyType: "TEORIA",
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

describe("resolveTimelinePeriod", () => {
  it("semana: 7 dias a partir do início de semana configurado", () => {
    const period = resolveTimelinePeriod("week", 0, NOW, 0, "", "")
    assert.equal(period.startKey, "2026-12-27")
    assert.equal(period.endKey, "2027-01-02")
    assert.equal(period.granularity, "day")
    assert.equal(period.periodDays, 7)
    const previous = resolveTimelinePeriod("week", -1, NOW, 0, "", "")
    assert.equal(previous.startKey, "2026-12-20")
  })

  it("mês: mês inteiro com barras por semana; ano: por mês", () => {
    const month = resolveTimelinePeriod("month", 0, NOW, 0, "", "")
    assert.deepEqual([month.startKey, month.endKey, month.granularity, month.periodDays], [
      "2026-12-01",
      "2026-12-31",
      "week",
      31,
    ])
    const year = resolveTimelinePeriod("year", -1, NOW, 0, "", "")
    assert.deepEqual([year.startKey, year.endKey, year.granularity], [
      "2025-01-01",
      "2025-12-31",
      "month",
    ])
  })

  it("total: do primeiro ao último ano estudado, barras por ano", () => {
    const period = resolveTimelinePeriod("total", 0, NOW, 0, "", "", [
      "2024-05-01",
      "2026-12-28",
    ])
    assert.deepEqual([period.startKey, period.endKey, period.granularity], [
      "2024-01-01",
      "2026-12-31",
      "year",
    ])
  })

  it("customizar: granularidade pelo tamanho; sem datas, últimos 30 dias", () => {
    assert.equal(
      resolveTimelinePeriod("custom", 0, NOW, 0, "2026-12-01", "2026-12-28").granularity,
      "day",
    )
    assert.equal(
      resolveTimelinePeriod("custom", 0, NOW, 0, "2026-01-01", "2026-12-28").granularity,
      "month",
    )
    const fallback = resolveTimelinePeriod("custom", 0, NOW, 0, "", "")
    assert.deepEqual([fallback.startKey, fallback.endKey], ["2026-11-29", "2026-12-28"])
  })
})

describe("buildTimelineData", () => {
  it("empilha por matéria no dia e soma o total do período", () => {
    const period = resolveTimelinePeriod("week", 0, NOW, 0, "", "")
    const data = buildTimelineData(
      [
        session("1", "2026-12-28T15:00:00.000Z", 60),
        session("2", "2026-12-28T18:00:00.000Z", 30, {
          disciplineId: "d2",
          disciplineName: "Matemática",
        }),
        session("3", "2026-12-20T15:00:00.000Z", 999), // fora da semana
      ],
      period,
      "discipline",
      0,
    )
    assert.equal(data.totalMinutes, 90)
    assert.equal(data.studiedDays, 1)
    const monday = data.buckets.find((b) => b.key === "2026-12-28")
    assert.deepEqual(monday?.values, { d1: 60, d2: 30 })
    assert.equal(data.buckets.length, 7)
    assert.equal(data.series[0]?.name, "Português")
    assert.ok(Math.abs((data.series[0]?.sharePct ?? 0) - 66.666) < 0.01)
  })

  it("mês agrupa por semana sem perder sessão da primeira semana parcial", () => {
    const period = resolveTimelinePeriod("month", 0, NOW, 0, "", "")
    const data = buildTimelineData(
      [session("1", "2026-12-01T15:00:00.000Z", 45)],
      period,
      "discipline",
      0,
    )
    assert.equal(data.totalMinutes, 45)
    assert.equal(data.buckets[0]?.totalMinutes, 45)
    assert.equal(data.buckets[0]?.label, "1 dez")
  })

  it("conteúdos: só tópicos da matéria escolhida; sem tópico vira série própria", () => {
    const period = resolveTimelinePeriod("week", 0, NOW, 0, "", "")
    const data = buildTimelineData(
      [
        session("1", "2026-12-28T15:00:00.000Z", 60, { topicName: "Crase" }),
        session("2", "2026-12-28T18:00:00.000Z", 20),
        session("3", "2026-12-28T20:00:00.000Z", 999, {
          disciplineId: "d2",
          topicName: "Funções",
        }),
      ],
      period,
      "topic",
      0,
      new Map(),
      "d1",
    )
    assert.equal(data.totalMinutes, 80)
    assert.deepEqual(
      data.series.map((s) => s.name),
      ["Crase", "Sem tópico"],
    )
  })

  it("acima de 8 matérias, o restante vira Outros e a pilha fecha o total", () => {
    const period = resolveTimelinePeriod("week", 0, NOW, 0, "", "")
    const sessions = Array.from({ length: 10 }, (_, i) =>
      session(String(i), "2026-12-28T15:00:00.000Z", 100 - i * 10, {
        disciplineId: `d${i}`,
        disciplineName: `Matéria ${i}`,
      }),
    )
    const data = buildTimelineData(sessions, period, "discipline", 0)
    assert.equal(data.series.length, 9)
    assert.equal(data.series.at(-1)?.name, "Outros")
    const stacked = data.buckets.reduce((acc, b) => acc + b.totalMinutes, 0)
    assert.equal(stacked, data.totalMinutes)
    const seriesSum = data.series.reduce((acc, s) => acc + s.minutes, 0)
    assert.equal(seriesSum, data.totalMinutes)
  })

  it("período sem estudo: total zero e nenhuma série (vazio honesto)", () => {
    const period = resolveTimelinePeriod("week", -4, NOW, 0, "", "")
    const data = buildTimelineData([], period, "discipline", 0)
    assert.equal(data.totalMinutes, 0)
    assert.deepEqual(data.series, [])
    assert.equal(data.studiedDays, 0)
  })
})
