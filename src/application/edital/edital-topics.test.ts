import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  computeTopicCoverage,
  mergeTopicsForPersistence,
  normalizeCustomEdital,
  parseMainStudySource,
} from "./edital-topics"

describe("edital-topics (fonte única de tópicos)", () => {
  it("faz parse seguro do JSON de main_study_source, inclusive quando corrompido", () => {
    const ok = parseMainStudySource(
      JSON.stringify({
        examName: "PRF",
        customEdital: {
          d1: [{ id: "t1", title: "Tópico 1", number: 1 }],
        },
      }),
    )
    assert.equal(ok.valid, true)
    assert.equal(ok.meta["examName"], "PRF")
    assert.equal(ok.customEdital["d1"]?.length, 1)
    assert.equal(ok.customEdital["d1"]?.[0]?.title, "Tópico 1")

    const broken = parseMainStudySource("{ isso não é json")
    assert.equal(broken.valid, false)
    assert.deepEqual(broken.customEdital, {})

    const empty = parseMainStudySource(null)
    assert.equal(empty.valid, true)
  })

  it("normaliza tópicos, descarta entradas inválidas e duplicadas por id", () => {
    const normalized = normalizeCustomEdital({
      d1: [
        { id: "t1", title: "A", number: 1 },
        { id: "t1", title: "Duplicado", number: 2 },
        { id: "", title: "Sem id" },
        { id: "t2", title: "  " },
        "inválido",
      ],
    })
    assert.deepEqual(
      normalized["d1"]?.map((t) => [t.id, t.title]),
      [["t1", "A"]],
    )
  })

  it("calcula cobertura real como razão entre tópicos concluídos e tópicos existentes", () => {
    const coverage = computeTopicCoverage(
      [
        {
          id: "d1",
          name: "Constitucional",
          topics: [
            { id: "t1", number: 1, title: "A", correct: 0, wrong: 0, questions: 0, accuracy: 0, lastStudy: null, studyCount: 0 },
            { id: "t2", number: 2, title: "B", correct: 0, wrong: 0, questions: 0, accuracy: 0, lastStudy: null, studyCount: 0 },
          ],
        },
      ],
      { t1: true, t2: false, topicoRemovido: true },
    )
    assert.equal(coverage.topicsTotal, 2)
    assert.equal(coverage.topicsCompleted, 1)
    assert.equal(coverage.percentage, 50)
    assert.equal(coverage.byDiscipline[0]?.percentage, 50)
  })

  it("preserva estatísticas ao mesclar tópicos editados e gera ids estáveis para novos", () => {
    const existing = [
      { id: "t1", number: 1, title: "Antigo", correct: 3, wrong: 1, questions: 4, accuracy: 75, lastStudy: "2026-12-01", studyCount: 2, link: "https://a" },
    ]
    const merged = mergeTopicsForPersistence(
      existing,
      [
        { id: "t1", title: "Renomeado" },
        { title: "Novo tópico" },
        { title: "Outro novo" },
      ],
      1000,
    )
    assert.equal(merged.length, 3)
    assert.equal(merged[0]?.id, "t1")
    assert.equal(merged[0]?.title, "Renomeado")
    assert.equal(merged[0]?.correct, 3)
    assert.equal(merged[0]?.link, "https://a")
    assert.equal(merged[0]?.number, 1)
    assert.equal(merged[1]?.id, "custom-1000-1")
    assert.equal(merged[2]?.id, "custom-1000-2")
    assert.equal(merged[2]?.number, 3)
  })
})
