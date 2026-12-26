import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type {
  DailyBucket,
  MetricComparison,
} from "@/application/study-analytics/engine/stats-engine"
import type { StatisticsCenterPayload } from "@/application/study-analytics/statistics-center.action"

import {
  adherenceClass,
  buildChartData,
  dateFromToday,
  daysSinceLastStudyLabel,
  filterSessions,
  focusBarCls,
  formatDecimal,
  formatEvolutionValue,
  formatPlanningSubtitle,
  metricCmpValue,
  rangeDays,
  shortDate,
  typeLabel,
} from "./statistics-center-format"

/**
 * Fase 4D (qualidade) — comportamento dos helpers puros extraídos de
 * statistics-center-view.tsx. A extração não pode mudar nenhum texto/número
 * exibido: cada ramo (inclusive os de "sem base"/indisponível) fica travado.
 */

describe("rangeDays", () => {
  it("períodos fixos e 'tudo' (0 = sem recorte)", () => {
    assert.equal(rangeDays("all", "", ""), 0)
    assert.equal(rangeDays("7", "", ""), 7)
    assert.equal(rangeDays("90", "", ""), 90)
    assert.equal(rangeDays("365", "", ""), 365)
  })

  it("personalizado conta os dois extremos", () => {
    assert.equal(rangeDays("custom", "2026-12-01", "2026-12-01"), 1)
    assert.equal(rangeDays("custom", "2026-12-01", "2026-12-07"), 7)
  })

  it("personalizado inválido ou invertido cai no padrão de 30 dias", () => {
    assert.equal(rangeDays("custom", "", ""), 30)
    assert.equal(rangeDays("custom", "2026-12-07", "2026-12-01"), 30)
  })
})

describe("metricCmpValue", () => {
  const cmp = (current: number | null) =>
    ({ current }) as unknown as MetricComparison

  it("sem comparação ou sem base vira —, nunca 0", () => {
    assert.equal(metricCmpValue(undefined, "questions"), "—")
    assert.equal(metricCmpValue(cmp(null), "accuracy"), "—")
  })

  it("acurácia/foco em percentual arredondado; contagens arredondadas", () => {
    assert.equal(metricCmpValue(cmp(82.6), "accuracy"), "83%")
    assert.equal(metricCmpValue(cmp(49.4), "focus"), "49%")
    assert.equal(metricCmpValue(cmp(12.5), "questions"), "13")
  })

  it("minutos usam o formatador de duração do motor", () => {
    assert.match(metricCmpValue(cmp(90), "minutes"), /min|h/)
    assert.notEqual(metricCmpValue(cmp(90), "minutes"), "90")
  })
})

describe("formatPlanningSubtitle", () => {
  it("meta semanal completa, com pluralização", () => {
    const label = formatPlanningSubtitle({
      weeklyTargetMinutes: 600,
      weeklyTargetQuestions: 1,
      weeklyTargetDays: 1,
    })
    assert.match(label, /^Meta semanal: /)
    assert.match(label, /1 questão · 1 dia$/)
  })

  it("meta sugerida e sem meta de questões/dias", () => {
    const label = formatPlanningSubtitle({
      weeklyTargetMinutes: 300,
      weeklyTargetQuestions: 0,
      weeklyTargetDays: 0,
      weeklyTargetSource: "suggested",
    })
    assert.match(label, /^Meta sugerida: /)
    assert.match(label, /sem meta de questões$/)
  })
})

describe("formatDecimal / adherenceClass / daysSinceLastStudyLabel", () => {
  it("decimal pt-BR com vírgula, no máximo 1 casa", () => {
    assert.equal(formatDecimal(12.34), "12,3")
    assert.equal(formatDecimal(100), "100")
  })

  it("aderência sem base é neutra; faixas 100/50 mudam a cor", () => {
    assert.equal(adherenceClass(null), "text-muted-foreground")
    assert.equal(adherenceClass(Number.NaN), "text-muted-foreground")
    assert.match(adherenceClass(100), /emerald/)
    assert.match(adherenceClass(50), /amber/)
    assert.match(adherenceClass(49.9), /rose/)
  })

  it("último estudo: nunca/hoje/Nd", () => {
    assert.equal(daysSinceLastStudyLabel(null), "nunca")
    assert.equal(daysSinceLastStudyLabel(0), "hoje")
    assert.equal(daysSinceLastStudyLabel(3), "3d")
  })
})

describe("dateFromToday / shortDate / typeLabel / focusBarCls", () => {
  it("desloca a chave de data em UTC, inclusive virada de mês/ano", () => {
    assert.equal(dateFromToday("2026-12-25", 0), "2026-12-25")
    assert.equal(dateFromToday("2026-12-31", 1), "2027-01-01")
    assert.equal(dateFromToday("2026-01-01", -1), "2025-12-31")
  })

  it("shortDate e typeLabel (desconhecido passa como veio)", () => {
    assert.equal(shortDate("2026-12-05"), "05/12")
    assert.equal(typeLabel("QUESTOES"), "Questões")
    assert.equal(typeLabel("TIPO_NOVO"), "TIPO_NOVO")
  })

  it("barra de foco: sem base neutra, >=50 marca, abaixo atenção", () => {
    assert.equal(focusBarCls(null), "bg-muted")
    assert.equal(focusBarCls(50), "bg-primary")
    assert.equal(focusBarCls(49), "bg-accent")
  })
})

describe("filterSessions", () => {
  type Session = StatisticsCenterPayload["sessions"][number]
  const session = (partial: Partial<Session>) =>
    ({
      disciplineId: "d1",
      studyType: "TEORIA",
      startedAt: "2026-12-20T12:00:00.000Z",
      ...partial,
    }) as Session
  const sessions = [
    session({ disciplineId: "d1", studyType: "TEORIA" }),
    session({ disciplineId: "d2", studyType: "QUESTOES" }),
    session({
      disciplineId: "d1",
      studyType: "QUESTOES",
      startedAt: "2026-11-01T12:00:00.000Z",
    }),
  ]

  it("período 'tudo' filtra só disciplina/tipo, sem recorte de data", () => {
    assert.equal(
      filterSessions(sessions, [], "all", "all", "America/Sao_Paulo", true)
        .length,
      3,
    )
    assert.equal(
      filterSessions(sessions, [], "d1", "all", "America/Sao_Paulo", true)
        .length,
      2,
    )
    assert.equal(
      filterSessions(sessions, [], "all", "QUESTOES", "America/Sao_Paulo", true)
        .length,
      2,
    )
  })

  it("período fechado recorta pela chave de data no fuso", () => {
    const keys = ["2026-12-19", "2026-12-20", "2026-12-21"]
    assert.equal(
      filterSessions(sessions, keys, "all", "all", "America/Sao_Paulo", false)
        .length,
      2,
    )
  })
})

describe("buildChartData / formatEvolutionValue", () => {
  const bucket = (partial: Partial<DailyBucket>) =>
    ({
      date: "2026-12-22",
      minutes: 60,
      sessions: 2,
      questions: 10,
      correct: 8,
      wrong: 2,
      pages: 5,
      focusSum: 160,
      focusCount: 2,
      accuracy: 80,
      focusAvg: 80,
      ...partial,
    }) as DailyBucket

  it("por dia: acurácia/foco null sem base, nunca 0 inventado", () => {
    const [point] = buildChartData(
      [bucket({ accuracy: null, focusAvg: null, minutes: 59.6 })],
      30,
      "America/Sao_Paulo",
    )
    assert.equal(point?.label, "22/12")
    assert.equal(point?.minutos, 60)
    assert.equal(point?.acuracia, null)
    assert.equal(point?.foco, null)
  })

  it("acima de 90 dias agrega por semana (segunda-feira)", () => {
    const data = buildChartData(
      [
        bucket({ date: "2026-12-22" }), // terça
        bucket({ date: "2026-12-23", minutes: 30, questions: 10, correct: 2 }),
      ],
      365,
      "America/Sao_Paulo",
    )
    assert.equal(data.length, 1)
    assert.equal(data[0]?.minutos, 90)
    assert.equal(data[0]?.questoes, 20)
    assert.equal(data[0]?.acuracia, 50)
  })

  it("valor de evolução por métrica", () => {
    assert.equal(formatEvolutionValue("acuracia", 82.6), "83%")
    assert.equal(formatEvolutionValue("questoes", 12.4), "12")
    assert.match(formatEvolutionValue("minutos", 90), /min|h/)
  })
})
