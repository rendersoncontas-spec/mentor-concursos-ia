import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { SimuladoRecord } from "@/domain/simulados/types"

import { buildSimuladoQuickTemplate } from "./simulado-quick-template"

// Lançamento rápido genérico: o site é para qualquer usuário/concurso.
// O molde vem do último simulado DO ALUNO — aqui, propositalmente, um
// concurso que não é PRF e uma banca que não é Cebraspe, para travar que
// nenhum padrão específico entra no fluxo (vale para qualquer usuário).
function record(overrides: Partial<SimuladoRecord> = {}): SimuladoRecord {
  return {
    id: "rec-1",
    userId: "user-1",
    name: "Simulado Receita Federal — rodada 3",
    examName: "Receita Federal",
    roleName: "Auditor Fiscal",
    simuladoDate: "2026-12-20",
    source: "GRAN",
    sourceCustom: null,
    exam_board: "FGV",
    exam_board_custom: null,
    totalQuestions: 80,
    totalCorrect: 56,
    totalWrong: 20,
    totalBlank: 4,
    accuracy: 70,
    timeSpentSeconds: 3 * 3600,
    notes: "foi difícil",
    scoringRule: "PERCENTUAL",
    penaltyPerWrong: null,
    penaltyScore: null,
    maxScore: 120,
    cutoffScore: 84,
    subjects: [
      {
        disciplineId: "d-pt",
        disciplineName: "Língua Portuguesa",
        questionsCount: 20,
        correctCount: 17,
        wrongCount: 2,
        blankCount: 1,
        accuracy: 85,
        weight: 1,
      },
      {
        disciplineId: "d-dt",
        disciplineName: "Direito Tributário",
        questionsCount: 60,
        correctCount: 39,
        wrongCount: 18,
        blankCount: 3,
        accuracy: 65,
        weight: 2,
      },
    ],
    createdAt: "2026-12-20T12:00:00.000Z",
    updatedAt: "2026-12-20T12:00:00.000Z",
    ...overrides,
  }
}

describe("simulado rápido — molde do último simulado do aluno", () => {
  it("reaproveita concurso/banca/fonte/matérias/pesos/máxima/corte sem assumir padrão", () => {
    const template = buildSimuladoQuickTemplate(record(), "2026-12-26")
    assert.ok(template)
    assert.equal(template.examName, "Receita Federal")
    assert.equal(template.roleName, "Auditor Fiscal")
    assert.equal(template.examBoard, "FGV")
    assert.equal(template.source, "GRAN")
    assert.equal(template.maxScore, 120)
    assert.equal(template.cutoffScore, 84)
    assert.equal(template.entryMode, "DETALHADO")
    assert.deepEqual(template.subjects, [
      { disciplineId: "d-pt", disciplineName: "Língua Portuguesa", questionsCount: 20, weight: 1 },
      { disciplineId: "d-dt", disciplineName: "Direito Tributário", questionsCount: 60, weight: 2 },
    ])
  })

  it("data nasce hoje e resultado não viaja (acertos/brancos não são copiados)", () => {
    const template = buildSimuladoQuickTemplate(record(), "2026-12-26")
    assert.ok(template)
    assert.equal(template.simuladoDate, "2026-12-26")
    // O molde nem carrega acertos/brancos/tempo/notas do anterior.
    assert.equal("totalCorrect" in template, false)
    assert.equal("totalBlank" in template, false)
    assert.equal("notes" in template, false)
    for (const subject of template.subjects) {
      assert.equal("correctCount" in subject, false)
      assert.equal("blankCount" in subject, false)
    }
  })

  it("sem simulado anterior devolve null — nenhum dado inventado", () => {
    assert.equal(buildSimuladoQuickTemplate(null, "2026-12-26"), null)
    assert.equal(buildSimuladoQuickTemplate(undefined, "2026-12-26"), null)
  })

  it("anterior sem detalhamento cai no modo geral com o total de questões", () => {
    const template = buildSimuladoQuickTemplate(
      record({ subjects: [], exam_board: "VUNESP", examName: "TJ-SP", roleName: "Escrevente" }),
      "2026-12-26",
    )
    assert.ok(template)
    assert.equal(template.entryMode, "GERAL")
    assert.equal(template.totalQuestions, 80)
    assert.equal(template.examBoard, "VUNESP")
    assert.equal(template.examName, "TJ-SP")
  })

  it("banca/fonte personalizadas e regra do aluno são preservadas como gravadas", () => {
    const template = buildSimuladoQuickTemplate(
      record({
        source: "OUTRO",
        sourceCustom: "Curso da cidade",
        exam_board: "Banca Municipal",
        exam_board_custom: "Banca Municipal",
        scoringRule: "PENALIZACAO",
        penaltyScore: 62.5,
      }),
      "2026-12-26",
    )
    assert.ok(template)
    assert.equal(template.source, "OUTRO")
    assert.equal(template.sourceCustom, "Curso da cidade")
    assert.equal(template.examBoard, "Banca Municipal")
    assert.equal(template.scoringRule, "PENALIZACAO")
    assert.equal(template.penaltyScore, 62.5)
  })
})
