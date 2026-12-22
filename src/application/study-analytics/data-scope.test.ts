import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  isPlanInActiveTargetScope,
  isUserDisciplineInScope,
  sessionQuestionTotals,
} from "./data-scope"

describe("data-scope (P0-1: escopo único dos números)", () => {
  it("disciplinas: com concurso ativo, só entram as dele (legado sem concurso fica fora)", () => {
    assert.equal(isUserDisciplineInScope("alvo-1", "alvo-1"), true)
    assert.equal(isUserDisciplineInScope("alvo-2", "alvo-1"), false)
    assert.equal(isUserDisciplineInScope(null, "alvo-1"), false)
    assert.equal(isUserDisciplineInScope(undefined, "alvo-1"), false)
  })

  it("disciplinas: sem concurso ativo, vale o conjunto do usuário", () => {
    assert.equal(isUserDisciplineInScope("alvo-1", null), true)
    assert.equal(isUserDisciplineInScope(null, null), true)
    assert.equal(isUserDisciplineInScope(null, undefined), true)
  })

  it("plano: plano de outro concurso não é o plano do concurso ativo; legado sem vínculo vale", () => {
    assert.equal(isPlanInActiveTargetScope("alvo-1", "alvo-1"), true)
    assert.equal(isPlanInActiveTargetScope("alvo-2", "alvo-1"), false)
    assert.equal(isPlanInActiveTargetScope(null, "alvo-1"), true)
    assert.equal(isPlanInActiveTargetScope("alvo-2", null), true)
  })

  it("questões da sessão: acertos nunca passam das respondidas e erros nunca são negativos", () => {
    assert.deepEqual(
      sessionQuestionTotals({ questions_answered: 10, questions_correct: 8 }),
      { answered: 10, correct: 8, wrong: 2, accuracyPercentage: 80 },
    )
    assert.deepEqual(
      sessionQuestionTotals({ questions_answered: 10, questions_correct: 12 }),
      { answered: 10, correct: 10, wrong: 0, accuracyPercentage: 100 },
    )
    assert.deepEqual(sessionQuestionTotals(null), {
      answered: 0,
      correct: 0,
      wrong: 0,
      accuracyPercentage: null,
    })
    assert.deepEqual(
      sessionQuestionTotals({ questions_answered: "abc", questions_correct: -3 }),
      { answered: 0, correct: 0, wrong: 0, accuracyPercentage: null },
    )
  })
})
