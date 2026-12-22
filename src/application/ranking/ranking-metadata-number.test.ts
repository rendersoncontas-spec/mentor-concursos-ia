import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { formatMinutesToHours, safeMetadataNumber } from "./public-study-profile.utils"

/**
 * A0 item 4 — cast seguro de metadata no perfil público do ranking.
 * Antes: Number(metadata.questions_answered) com "abc"/objeto virava
 * NaN e contaminava totalQuestions e o agrupamento por disciplina
 * (existing.totalQuestions += NaN), mesmo com o total geral protegido
 * pelo `if (qAnswered > 0)`.
 */
describe("safeMetadataNumber", () => {
  it("valores válidos passam intactos", () => {
    assert.equal(safeMetadataNumber(30), 30)
    assert.equal(safeMetadataNumber(12.5), 12.5)
    assert.equal(safeMetadataNumber("30"), 30)
    assert.equal(safeMetadataNumber(" 12.5 "), 12.5)
    assert.equal(safeMetadataNumber(0), 0)
  })

  it('inválidos viram 0: "abc", null, NaN, objeto, negativo e afins', () => {
    for (const invalid of [
      "abc",
      "",
      "30abc",
      null,
      undefined,
      NaN,
      Infinity,
      -Infinity,
      -10,
      "-10",
      {},
      { questions_answered: 30 },
      [],
      [30],
      true,
    ]) {
      assert.equal(safeMetadataNumber(invalid), 0, `esperado 0 para ${String(invalid)}`)
    }
  })

  it("soma de sessões com metadata inválido mantém o restante intacto, sem NaN", () => {
    const rows: Array<Record<string, unknown>> = [
      { questions_answered: 20, questions_correct: 15 },
      { questions_answered: "abc", questions_correct: {} },
      { questions_answered: null, questions_correct: NaN },
      { questions_answered: -5, questions_correct: -1 },
      { questions_answered: 10, questions_correct: 99 },
    ]
    let totalQuestions = 0
    let correctQuestions = 0
    for (const metadata of rows) {
      const qAnswered = safeMetadataNumber(metadata["questions_answered"])
      const qCorrect = Math.min(
        safeMetadataNumber(metadata["questions_correct"]),
        qAnswered,
      )
      totalQuestions += qAnswered
      correctQuestions += qCorrect
    }
    assert.equal(totalQuestions, 30)
    // 15 + 0 + 0 + 0 + min(99, 10)
    assert.equal(correctQuestions, 25)
    assert.ok(Number.isFinite(totalQuestions))
    assert.ok(Number.isFinite(correctQuestions))
  })
})

describe("formatMinutesToHours com valor inválido", () => {
  it("NaN/Infinity/negativo exibem 0min, nunca NaN", () => {
    assert.equal(formatMinutesToHours(NaN), "0min")
    assert.equal(formatMinutesToHours(Infinity), "0min")
    assert.equal(formatMinutesToHours(-30), "0min")
    assert.equal(formatMinutesToHours(90), "1h 30min")
  })
})
