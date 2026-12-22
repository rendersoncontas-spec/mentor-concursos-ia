import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { getAreaRanking, getDisciplineRanking } from "./rankings"
import type { AnalyticsContext } from "./types"

/**
 * A0 item 4 — duração inválida não propaga NaN no ranking de
 * disciplinas/áreas. Antes: duration_minutes || 0 deixava passar
 * "abc"/objeto/negativo, contaminando somas, tendência e ordenação.
 */
function ctxWith(history: Array<Record<string, unknown>>): AnalyticsContext {
  return {
    history,
    periodDays: 30,
    timezone: "America/Sao_Paulo",
    cache: new Map(),
    getCache: (_key: string, computeFn: () => unknown) => computeFn(),
  } as unknown as AnalyticsContext
}

function session(
  disciplineId: string,
  name: string,
  area: string,
  durationMinutes: unknown,
  startedAt: string = new Date().toISOString(),
): Record<string, unknown> {
  return {
    discipline_id: disciplineId,
    duration_minutes: durationMinutes,
    started_at: startedAt,
    disciplines: { name, area },
  }
}

describe("getDisciplineRanking com duração inválida", () => {
  it('"abc"/null/objeto/negativo viram 0 e a ordem dos válidos fica intacta', () => {
    const ranking = getDisciplineRanking(
      ctxWith([
        session("a", "Português", "Linguagens", 60),
        session("a", "Português", "Linguagens", "abc"),
        session("a", "Português", "Linguagens", null),
        session("b", "Matemática", "Exatas", 30),
        session("b", "Matemática", "Exatas", -10),
        session("c", "História", "Humanas", {}),
        session("c", "História", "Humanas", NaN),
      ]),
    )
    assert.deepEqual(
      ranking.map((item) => [item.id, item.value]),
      [
        ["a", 60],
        ["b", 30],
        ["c", 0],
      ],
    )
    for (const item of ranking) {
      assert.ok(Number.isFinite(item.value))
      assert.ok(Number.isFinite(item.trend?.percentage ?? 0))
    }
  })
})

describe("rankings com duração fracionária (A1 fechamento: fonte única)", () => {
  it("fração arredonda como nas outras telas; string numérica simples continua passando", () => {
    const ranking = getDisciplineRanking(
      ctxWith([
        session("a", "Português", "Linguagens", 60.6),
        session("a", "Português", "Linguagens", "30.4"),
        session("b", "Matemática", "Exatas", 45.5),
      ]),
    )
    assert.deepEqual(
      ranking.map((item) => [item.id, item.value]),
      [
        ["a", 91],
        ["b", 46],
      ],
    )
  })
})

describe("rankings sem sessão futura (A1)", () => {
  const now = new Date("2026-12-22T15:00:00.000Z")
  const tomorrow = "2026-12-23T15:00:00.000Z"
  const today = "2026-12-22T14:00:00.000Z"

  it("disciplina: sessão de amanhã não soma minutos nem sessões", () => {
    const ranking = getDisciplineRanking(
      ctxWith([
        session("a", "Português", "Linguagens", 60, today),
        session("a", "Português", "Linguagens", 600, tomorrow),
        session("b", "Matemática", "Exatas", 30, tomorrow),
      ]),
      now,
    )
    assert.deepEqual(
      ranking.map((item) => [item.id, item.value, item.secondaryValue]),
      [["a", 60, 1]],
    )
  })

  it("área: sessão de amanhã não soma minutos nem sessões", () => {
    const ranking = getAreaRanking(
      ctxWith([
        session("a", "Português", "Linguagens", 45, today),
        session("a", "Português", "Linguagens", 450, tomorrow),
      ]),
      now,
    )
    assert.deepEqual(
      ranking.map((item) => [item.id, item.value, item.secondaryValue]),
      [["Linguagens", 45, 1]],
    )
  })
})

describe("getAreaRanking com duração inválida", () => {
  it("soma só os valores válidos, sem NaN", () => {
    const ranking = getAreaRanking(
      ctxWith([
        session("a", "Português", "Linguagens", 45),
        session("a", "Português", "Linguagens", "abc"),
        session("b", "Matemática", "Exatas", null),
      ]),
    )
    assert.deepEqual(
      ranking.map((item) => [item.id, item.value]),
      [
        ["Linguagens", 45],
        ["Exatas", 0],
      ],
    )
  })
})
