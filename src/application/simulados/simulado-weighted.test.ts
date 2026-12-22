import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { must } from "@/lib/testing/must"

import type { SimuladoRecord, SimuladoRecordSubject } from "@/domain/simulados/types"

import { canonicalizeSimuladoRecords } from "./simulado-identity"
import {
  buildEvolutionPoints,
  buildSubjectWeightedContributions,
  computePanelStats,
  computeSubjects,
  computeWeightedPanelStats,
  computeWeightedResult,
  cutoffAccuracyOf,
  hasWeightedSubjects,
  netAccuracyOf,
  subjectWeightOf,
  weightedAccuracyOfRecord,
  weightedAccuracyOfSubjects,
  weightedScoreOf,
} from "./simulado-stats.service"

// Nota ponderada / máxima / corte (cálculo puro). Peso ausente vale 1;
// CEBRASPE pode negativar sem piso 0 no cálculo (piso é da exibição).
// nota ponderada e corte — verificação final 22/12/2026

function subj(
  name: string,
  q: number,
  c: number,
  opts?: { id?: string | null; wrong?: number; weight?: number },
): SimuladoRecordSubject {
  const wrong = opts?.wrong ?? q - c
  return {
    disciplineId: opts?.id ?? null,
    disciplineName: name,
    questionsCount: q,
    correctCount: c,
    wrongCount: wrong,
    blankCount: q - c - wrong,
    accuracy: q > 0 ? Math.round((c / q) * 1000) / 10 : null,
    ...(opts?.weight !== undefined ? { weight: opts.weight } : {}),
  }
}

function rec(
  id: string,
  date: string,
  q: number,
  c: number,
  subjects: SimuladoRecordSubject[] = [],
  opts?: Partial<SimuladoRecord>,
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
    exam_board: "FGV",
    exam_board_custom: null,
    totalQuestions: q,
    totalCorrect: c,
    totalWrong: q - c,
    totalBlank: 0,
    accuracy: Math.round((c / q) * 1000) / 10,
    timeSpentSeconds: null,
    notes: null,
    scoringRule: "PERCENTUAL",
    penaltyScore: null,
    subjects,
    createdAt: `${date}T12:00:00Z`,
    updatedAt: `${date}T12:00:00Z`,
    ...opts,
  }
}

// A peso 1,5 (10/20) + B peso 1 (20/20): ponderada 35/50 = 70; simples 30/40 = 75.
const weightedSubjects = () => [subj("A", 20, 10, { weight: 1.5 }), subj("B", 20, 20)]

describe("nota ponderada básica", () => {
  it("todos os pesos 1 (ou ausentes): ponderada é exatamente a simples", () => {
    const subjects = [subj("A", 20, 14, { weight: 1 }), subj("B", 30, 18)]
    const record = rec("s1", "2026-09-01", 50, 32, subjects)
    assert.equal(record.accuracy, 64)
    assert.equal(weightedAccuracyOfSubjects(subjects), 64)
    assert.equal(weightedAccuracyOfRecord(record), record.accuracy)
    assert.equal(hasWeightedSubjects(subjects), false)
    // Painel simples intacto e painel ponderado coincidem.
    assert.equal(computePanelStats([record]).averageAccuracy, 64)
    assert.equal(computeWeightedPanelStats([record]).averageWeightedAccuracy, 64)
  })

  it("peso decimal 1,5 entra no numerador e no denominador", () => {
    const record = rec("s1", "2026-09-01", 40, 30, weightedSubjects())
    assert.equal(record.accuracy, 75)
    assert.equal(weightedAccuracyOfRecord(record), 70) // (10×1,5 + 20) ÷ (20×1,5 + 20)
    assert.equal(hasWeightedSubjects(record.subjects), true)
  })

  it("sem matérias detalhadas: ponderada = accuracy, sem nota nem corte", () => {
    const record = rec("s1", "2026-09-01", 100, 72)
    assert.equal(weightedAccuracyOfSubjects([]), null)
    assert.equal(weightedAccuracyOfRecord(record), 72)
    assert.deepEqual(computeWeightedResult(record), {
      weightedAccuracy: 72,
      weightedScore: null,
      cutoffAccuracy: null,
    })
  })

  it("sem matérias mas com ponderada gravada: usa a gravada", () => {
    const record = rec("s1", "2026-09-01", 100, 72, [], { weightedAccuracy: 80 })
    assert.equal(weightedAccuracyOfRecord(record), 80)
  })

  it("detalhamento parcial: denominador é a soma das matérias informadas", () => {
    const record = rec("s1", "2026-09-01", 100, 50, weightedSubjects())
    assert.equal(weightedAccuracyOfRecord(record), 70)
  })

  it("peso inválido (0, negativo, NaN, ausente) vale 1 — não exclui matéria", () => {
    assert.equal(subjectWeightOf({}), 1)
    assert.equal(subjectWeightOf({ weight: 0 }), 1)
    assert.equal(subjectWeightOf({ weight: -2 }), 1)
    assert.equal(subjectWeightOf({ weight: Number.NaN }), 1)
    assert.equal(subjectWeightOf({ weight: 1.5 }), 1.5)
  })

  it("computeSubjects propaga o peso só quando informado (forma antiga intacta)", () => {
    const [comPeso, semPeso, pesoInvalido] = computeSubjects([
      { disciplineName: "A", questionsCount: 20, correctCount: 10, wrongCount: 10, weight: 1.5 },
      { disciplineName: "B", questionsCount: 20, correctCount: 10, wrongCount: 10 },
      { disciplineName: "C", questionsCount: 20, correctCount: 10, wrongCount: 10, weight: 0 },
    ])
    assert.equal(comPeso?.weight, 1.5)
    assert.equal(semPeso && "weight" in semPeso, false)
    assert.equal(pesoInvalido?.weight, 1)
  })
})

describe("CEBRASPE com peso", () => {
  it("líquido por matéria × peso: Σ((acertos − erros)×peso) ÷ Σ(questões×peso)", () => {
    const subjects = [
      subj("A", 20, 12, { wrong: 8, weight: 2 }), // líquido 4 × 2 = 8 de 40
      subj("B", 10, 9, { wrong: 1 }), // líquido 8 de 10
    ]
    const record = rec("s1", "2026-09-01", 30, 21, subjects, { scoringRule: "CEBRASPE" })
    assert.equal(weightedAccuracyOfRecord(record), 32) // 16/50
  })

  it("penalidade personalizada por erro também é ponderada", () => {
    const subjects = [subj("A", 10, 6, { wrong: 4, weight: 2 })]
    assert.equal(
      weightedAccuracyOfSubjects(subjects, { scoringRule: "CEBRASPE", penaltyPerWrong: 0.5 }),
      40, // (6 − 4×0,5) × 2 = 8 de 20
    )
  })

  it("pode ficar negativa: sem piso 0 no cálculo (piso é da exibição)", () => {
    const subjects = [subj("A", 10, 2, { wrong: 8, weight: 1.5 })]
    const record = rec("s1", "2026-09-01", 10, 2, subjects, {
      scoringRule: "CEBRASPE",
      maxScore: 120,
    })
    assert.equal(weightedAccuracyOfRecord(record), -60) // (2 − 8) × 1,5 = −9 de 15
    assert.equal(computeWeightedResult(record).weightedScore, -72)
    // Onde a exibição já faz piso, continua fazendo:
    assert.equal(netAccuracyOf(-6, 10), 0)
  })
})

describe("máxima e corte", () => {
  it("weightedScore = ponderada/100 × máxima; cutoffAccuracy = corte/máxima × 100", () => {
    const record = rec("s1", "2026-09-01", 40, 30, weightedSubjects(), {
      maxScore: 120,
      cutoffScore: 72,
    })
    assert.deepEqual(computeWeightedResult(record), {
      weightedAccuracy: 70,
      weightedScore: 84,
      cutoffAccuracy: 60,
    })
  })

  it("sem máxima ou sem corte: null, nunca número inventado", () => {
    assert.equal(weightedScoreOf(70, null), null)
    assert.equal(weightedScoreOf(70, undefined), null)
    assert.equal(weightedScoreOf(70, 0), null)
    assert.equal(weightedScoreOf(null, 120), null)
    assert.equal(cutoffAccuracyOf(72, null), null)
    assert.equal(cutoffAccuracyOf(null, 120), null)
    assert.equal(cutoffAccuracyOf(undefined, undefined), null)
    assert.equal(cutoffAccuracyOf(0, 120), 0)
  })
})

describe("contribuição ponderada por matéria", () => {
  it("pontos, máximo e % do máximo ponderado; % somam a ponderada", () => {
    const contributions = buildSubjectWeightedContributions(weightedSubjects())
    assert.deepEqual(contributions, [
      {
        disciplineId: null,
        disciplineName: "A",
        weight: 1.5,
        weightedPoints: 15,
        weightedMaxPoints: 30,
        percentOfWeightedMax: 30,
      },
      {
        disciplineId: null,
        disciplineName: "B",
        weight: 1,
        weightedPoints: 20,
        weightedMaxPoints: 20,
        percentOfWeightedMax: 40,
      },
    ])
    const somaPercent = contributions.reduce((acc, c) => acc + (c.percentOfWeightedMax ?? 0), 0)
    assert.equal(somaPercent, 70)
  })

  it("CEBRASPE: contribuição pode ser negativa", () => {
    const [a] = buildSubjectWeightedContributions([subj("A", 10, 2, { wrong: 8, weight: 1.5 })], {
      scoringRule: "CEBRASPE",
    })
    assert.equal(a?.weightedPoints, -9)
    assert.equal(a?.weightedMaxPoints, 15)
    assert.equal(a?.percentOfWeightedMax, -60)
  })
})

describe("evolução e painel ponderados", () => {
  it("buildEvolutionPoints traz ponderada e corte em % por ponto", () => {
    const s1 = rec("s1", "2026-08-01", 50, 32, [subj("A", 20, 14, { weight: 1 }), subj("B", 30, 18)], {
      maxScore: 100,
      cutoffScore: 50,
    })
    const s2 = rec("s2", "2026-09-01", 40, 30, weightedSubjects())
    const points = buildEvolutionPoints([s2, s1])
    assert.deepEqual(
      points.map((p) => [p.simuladoId, p.accuracy, p.weightedAccuracy, p.cutoffAccuracy]),
      [
        ["s1", 64, 64, 50],
        ["s2", 75, 70, null],
      ],
    )
  })

  it("média/melhor/pior/primeiro/último ponderados (média pelo tamanho)", () => {
    const records = [
      rec("s1", "2026-08-01", 40, 30, weightedSubjects()), // ponderada 70 (35/50)
      rec("s2", "2026-08-10", 40, 30, [subj("A", 20, 20, { weight: 1.5 }), subj("B", 20, 10)]), // 80 (40/50)
      rec("s3", "2026-08-20", 100, 60), // sem matérias: 60 (60/100)
    ]
    const stats = computeWeightedPanelStats(records)
    assert.equal(stats.totalSimulados, 3)
    assert.equal(stats.averageWeightedAccuracy, 67.5) // 135/200
    assert.equal(stats.bestWeightedAccuracy, 80)
    assert.equal(stats.worstWeightedAccuracy, 60)
    assert.equal(stats.firstWeightedAccuracy, 70)
    assert.equal(stats.lastWeightedAccuracy, 60)
    assert.equal(stats.last5AverageWeightedAccuracy, 67.5)
    assert.equal(stats.firstToLastWeightedPp, -10)
    assert.equal(stats.weightedTrend, "DOWN")
  })

  it("0 simulados: painel ponderado todo nulo, sem divisão por zero", () => {
    assert.deepEqual(computeWeightedPanelStats([]), {
      totalSimulados: 0,
      averageWeightedAccuracy: null,
      bestWeightedAccuracy: null,
      worstWeightedAccuracy: null,
      lastWeightedAccuracy: null,
      last5AverageWeightedAccuracy: null,
      firstWeightedAccuracy: null,
      firstToLastWeightedPp: null,
      evolutionWeightedPp: null,
      weightedTrend: null,
      weightedTrendMessage: null,
    })
  })
})

describe("fusão alias + canônica não corrompe o peso", () => {
  const identity = {
    canonicalOf: { alias: "canon" },
    displayName: { canon: "X" },
    memberNames: { canon: ["Noções de X", "X"] },
  }

  it("pesos diferentes: somas ponderadas exatas preservadas na cópia fundida", () => {
    const original = rec("s1", "2026-09-01", 40, 24, [
      subj("Noções de X", 10, 9, { id: "alias", weight: 2 }), // 18 de 20
      subj("X", 30, 15, { id: "canon" }), // 15 de 30
    ])
    assert.equal(weightedAccuracyOfRecord(original), 66) // 33/50

    const [copia] = canonicalizeSimuladoRecords([original], identity)
    const fundida = must(copia?.subjects[0])
    assert.equal(copia?.subjects.length, 1)
    assert.equal(fundida.questionsCount, 40)
    assert.equal(fundida.correctCount, 24)
    assert.equal(fundida.weightedPoints, 33)
    assert.equal(fundida.weightedMaxPoints, 50)
    assert.equal(fundida.weight, 1.25) // peso efetivo médio, só exibição
    assert.equal(weightedAccuracyOfRecord(must(copia)), 66)
    // Original intacto.
    assert.equal(original.subjects.length, 2)
    assert.equal(original.subjects[0]?.weight, 2)
  })

  it("pesos iguais: funde mantendo o peso, sem somas explícitas", () => {
    const original = rec("s1", "2026-09-01", 20, 15, [
      subj("Noções de X", 10, 5, { id: "alias", weight: 2 }),
      subj("X", 10, 10, { id: "canon", weight: 2 }),
    ])
    const [copia] = canonicalizeSimuladoRecords([original], identity)
    const fundida = must(copia?.subjects[0])
    assert.equal(fundida.weight, 2)
    assert.equal(fundida.weightedPoints, undefined)
    assert.equal(weightedAccuracyOfRecord(must(copia)), 75) // 30/40
    assert.equal(weightedAccuracyOfRecord(original), 75)
  })
})
