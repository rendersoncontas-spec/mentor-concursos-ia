import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { SimuladoRecord, SimuladoRecordSubject } from "@/domain/simulados/types"

import {
  buildSubjectBreakdown,
  computePanelStats,
  findBottlenecks,
  UNDETAILED_SUBJECT_LABEL,
} from "./simulado-stats.service"

// Fase 3B — números honestos 2 (frente B).
// Item 3: média única acertos ÷ questões. Item 5-parcial: o desempenho
// por matéria soma o total, com o resíduo rotulado sem inventar matéria.

function subj(name: string, q: number, c: number): SimuladoRecordSubject {
  return {
    disciplineId: name.toLowerCase(),
    disciplineName: name,
    questionsCount: q,
    correctCount: c,
    wrongCount: q - c,
    blankCount: 0,
    accuracy: q > 0 ? Math.round((c / q) * 1000) / 10 : null,
  }
}

function rec(
  id: string,
  date: string,
  totalQuestions: number,
  totalCorrect: number,
  subjects: SimuladoRecordSubject[] = [],
): SimuladoRecord {
  return {
    id,
    userId: "u",
    name: id,
    examName: "",
    roleName: "",
    simuladoDate: date,
    source: "TEC",
    sourceCustom: null,
    exam_board: null,
    exam_board_custom: null,
    totalQuestions,
    totalCorrect,
    totalWrong: totalQuestions - totalCorrect,
    totalBlank: 0,
    accuracy: totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 1000) / 10 : null,
    timeSpentSeconds: null,
    notes: null,
    scoringRule: "PERCENTUAL",
    penaltyScore: null,
    subjects,
    createdAt: `${date}T12:00:00Z`,
    updatedAt: `${date}T12:00:00Z`,
  }
}

describe("fase3b item 3 — média única de simulados", () => {
  it("acertos ÷ questões, não média simples dos percentuais (82, não 90)", () => {
    // 10 questões a 100% + 90 questões a 80%: média simples = 90%;
    // acertos ÷ questões = 82/100 = 82%.
    const records = [rec("pequeno", "2026-12-01", 10, 10), rec("grande", "2026-12-08", 90, 72)]
    const stats = computePanelStats(records)
    assert.equal(stats.totalCorrect, 82)
    assert.equal(stats.totalQuestions, 100)
    assert.equal(stats.averageAccuracy, 82)
  })
})

describe("fase3b item 5-parcial — detalhamento soma o total", () => {
  it("caso ao vivo: total 40/29, matérias 20/13, resíduo rotulado 20/16", () => {
    const records = [
      rec("detalhado", "2026-12-01", 20, 13, [subj("Português", 10, 7), subj("Matemática", 10, 6)]),
      rec("sem-detalhe", "2026-12-08", 20, 16),
    ]
    const breakdown = buildSubjectBreakdown(records)
    assert.equal(breakdown.totalQuestions, 40)
    assert.equal(breakdown.totalCorrect, 29)
    assert.equal(breakdown.detailedQuestions, 20)
    assert.equal(breakdown.detailedCorrect, 13)
    assert.equal(breakdown.undetailed?.disciplineName, UNDETAILED_SUBJECT_LABEL)
    assert.equal(breakdown.undetailed?.totalQuestions, 20)
    assert.equal(breakdown.undetailed?.totalCorrect, 16)
    assert.equal(breakdown.undetailed?.accuracy, 80)
    assert.equal(breakdown.undetailed?.simuladosCount, 1)
    // A soma fecha com o total do painel.
    assert.equal(
      breakdown.detailedQuestions + (breakdown.undetailed?.totalQuestions ?? 0),
      breakdown.totalQuestions,
    )
    assert.equal(
      breakdown.detailedCorrect + (breakdown.undetailed?.totalCorrect ?? 0),
      breakdown.totalCorrect,
    )
  })

  it("detalhamento parcial: só a parte sem matéria vira resíduo", () => {
    const records = [rec("parcial", "2026-12-01", 30, 21, [subj("Português", 10, 9)])]
    const breakdown = buildSubjectBreakdown(records)
    assert.equal(breakdown.subjects.length, 1)
    assert.equal(breakdown.undetailed?.totalQuestions, 20)
    assert.equal(breakdown.undetailed?.totalCorrect, 12)
    assert.equal(breakdown.undetailed?.simuladosCount, 1)
  })

  it("tudo detalhado: sem linha de resíduo", () => {
    const records = [rec("ok", "2026-12-01", 20, 13, [subj("Português", 20, 13)])]
    const breakdown = buildSubjectBreakdown(records)
    assert.equal(breakdown.undetailed, null)
    assert.equal(breakdown.detailedQuestions, breakdown.totalQuestions)
  })

  it("só simulados sem detalhamento: nenhuma matéria inventada", () => {
    const records = [rec("a", "2026-12-01", 20, 16), rec("b", "2026-12-08", 20, 13)]
    const breakdown = buildSubjectBreakdown(records)
    assert.deepEqual(breakdown.subjects, [])
    assert.equal(breakdown.undetailed?.totalQuestions, 40)
    assert.equal(breakdown.undetailed?.totalCorrect, 29)
    assert.equal(breakdown.undetailed?.simuladosCount, 2)
  })

  it("resíduo fora dos gargalos: atenção continua só com matéria real", () => {
    const records = [
      rec("detalhado", "2026-12-01", 20, 13, [subj("Português", 10, 7), subj("Matemática", 10, 6)]),
      rec("sem-detalhe", "2026-12-08", 20, 16),
    ]
    const breakdown = buildSubjectBreakdown(records)
    const report = findBottlenecks(breakdown.subjects, computePanelStats(records).averageAccuracy)
    assert.ok(report.items.every((i) => i.disciplineName !== UNDETAILED_SUBJECT_LABEL))
  })

  it("matérias somando mais que o total não geram resíduo negativo", () => {
    const records = [rec("inconsistente", "2026-12-01", 10, 5, [subj("Português", 20, 13)])]
    const breakdown = buildSubjectBreakdown(records)
    assert.equal(breakdown.undetailed, null)
    assert.equal(breakdown.detailedQuestions, 20)
    assert.equal(breakdown.totalQuestions, 10)
  })
})
