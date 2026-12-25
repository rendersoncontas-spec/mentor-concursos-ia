import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { simuladoAverageScore } from "./achievements-evaluation"

// Fase 3B item 3 — média de simulados das conquistas é a MESMA de
// Simulados/Mentor: acertos totais ÷ questões totais. Antes era a média
// simples dos percentuais (90% aqui contra 82% em Simulados).

describe("fase3b item 3 — simuladoAverageScore", () => {
  it("82/100 = 82, não a média simples dos percentuais (90)", () => {
    const rows = [
      { total_questions: 10, total_correct: 10 },
      { total_questions: 90, total_correct: 72 },
    ]
    assert.equal(simuladoAverageScore(rows), 82)
  })

  it("simulado grande pesa mais que o pequeno", () => {
    const rows = [
      { total_questions: 100, total_correct: 50 },
      { total_questions: 10, total_correct: 10 },
    ]
    // Simples seria 75; acertos ÷ questões = 60/110 = 55 (inteiro).
    assert.equal(simuladoAverageScore(rows), 55)
  })

  it("linha sem questões válidas fica fora; sem nenhuma válida, 0", () => {
    assert.equal(
      simuladoAverageScore([
        { total_questions: null, total_correct: null },
        { total_questions: 0, total_correct: 0 },
        { total_questions: 20, total_correct: 16 },
      ]),
      80,
    )
    assert.equal(simuladoAverageScore([]), 0)
    assert.equal(simuladoAverageScore([{ total_questions: null, total_correct: 5 }]), 0)
  })

  it("acertos inconsistentes são presos ao total de questões da linha", () => {
    assert.equal(simuladoAverageScore([{ total_questions: 10, total_correct: 99 }]), 100)
    assert.equal(simuladoAverageScore([{ total_questions: 10, total_correct: -3 }]), 0)
  })

  it("wiring: a action usa a definição única, sem média de percentuais", () => {
    const action = readFileSync("src/application/achievements/achievements.action.ts", "utf8")
    assert.match(action, /simuladoAverageScore\(simuladosRes\.data\)/)
    assert.doesNotMatch(action, /totalSimPct|simuladoPercentage/)
  })
})
