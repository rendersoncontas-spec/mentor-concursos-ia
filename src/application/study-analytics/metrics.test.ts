import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { buildDisciplineIdentity } from "@/domain/disciplines/discipline-identity"

import {
  accuracyPercentage,
  clampCount,
  combineQuestionTotals,
  formatPercentOrDash,
  groupByCanonicalDiscipline,
  percentOf,
  sessionMinutes,
  sessionQuestionTotals,
  sumSessionMinutes,
} from "./metrics"

describe("metrics (A1: fonte única de métricas)", () => {
  it("clamp: lixo, NaN, negativo e fracionário viram contagem inteira >= 0", () => {
    assert.equal(clampCount("abc"), 0)
    assert.equal(clampCount(Number.NaN), 0)
    assert.equal(clampCount(Number.POSITIVE_INFINITY), 0)
    assert.equal(clampCount(-3), 0)
    assert.equal(clampCount(null), 0)
    assert.equal(clampCount(undefined), 0)
    assert.equal(clampCount(10.6), 11)
    assert.equal(clampCount("12"), 12)
  })

  it("clamp: acertos nunca passam das respondidas (sem acurácia > 100% nem erro negativo)", () => {
    assert.deepEqual(sessionQuestionTotals({ questions_answered: 10, questions_correct: 12 }), {
      answered: 10,
      correct: 10,
      wrong: 0,
      accuracyPercentage: 100,
    })
    assert.deepEqual(sessionQuestionTotals({ questions_answered: "abc", questions_correct: -3 }), {
      answered: 0,
      correct: 0,
      wrong: 0,
      accuracyPercentage: null,
    })
    assert.equal(accuracyPercentage(15, 10), 100)
    assert.equal(accuracyPercentage(Number.NaN, 10), 0)
  })

  it("attempts + metadata: a mesma soma em todo lugar", () => {
    const attempts = [{ correct: true }, { correct: false }, { correct: true }]
    const metadatas = [
      { questions_answered: 10, questions_correct: 8 },
      { questions_answered: 5, questions_correct: 9 },
      null,
    ]
    // 3 attempts (2 acertos) + 10/8 + 5/5 (clamp) = 18 questões, 15 acertos.
    assert.deepEqual(combineQuestionTotals(attempts, metadatas), {
      answered: 18,
      correct: 15,
      wrong: 3,
      accuracyPercentage: 83,
    })
    // Histórico (só metadata das sessões filtradas) usa a mesma conta.
    assert.deepEqual(combineQuestionTotals([], metadatas), {
      answered: 15,
      correct: 13,
      wrong: 2,
      accuracyPercentage: 87,
    })
  })

  it("alias: alias e canônica caem no mesmo grupo, nunca contam como duas", () => {
    const identity = buildDisciplineIdentity({
      catalog: [
        { id: "canonica", name: "Raciocínio Lógico-Matemático" },
        { id: "alias", name: "Raciocínio Lógico e Matemático", canonicalDisciplineId: "canonica" },
        { id: "outra", name: "Português" },
      ],
    })
    const groups = groupByCanonicalDiscipline(
      [
        { disciplineId: "alias", minutes: 30 },
        { disciplineId: "canonica", minutes: 45 },
        { disciplineId: "outra", minutes: 10 },
        { disciplineId: null, minutes: 99 },
      ],
      identity,
    )
    assert.equal(groups.size, 2)
    assert.equal(groups.get("canonica")?.length, 2)
    assert.equal(
      groups.get("canonica")?.reduce((acc, r) => acc + r.minutes, 0),
      75,
    )
  })

  it("tempo: uma definição só (duration_minutes inteiro >= 0)", () => {
    assert.equal(sessionMinutes(90), 90)
    assert.equal(sessionMinutes(-30), 0)
    assert.equal(sessionMinutes("abc"), 0)
    assert.equal(sessionMinutes(null), 0)
    assert.equal(
      sumSessionMinutes([{ duration_minutes: 60 }, { duration_minutes: -10 }, { durationMinutes: 30.4 }]),
      90,
    )
  })

  it("sem base: percentual é null e o texto é \"—\", nunca \"0%\"", () => {
    assert.equal(percentOf(0, 0), null)
    assert.equal(accuracyPercentage(0, 0), null)
    assert.equal(formatPercentOrDash(null), "—")
    assert.equal(formatPercentOrDash(0, false), "—")
    assert.equal(formatPercentOrDash(Number.NaN), "—")
    assert.equal(combineQuestionTotals([], []).accuracyPercentage, null)
  })

  it("com base: percentual continua igual, pt-BR com vírgula quando decimal", () => {
    assert.equal(percentOf(0, 10), 0)
    assert.equal(formatPercentOrDash(0), "0%")
    assert.equal(formatPercentOrDash(75), "75%")
    assert.equal(formatPercentOrDash(66.7), "66,7%")
    assert.equal(accuracyPercentage(2, 3), 67)
  })
})
