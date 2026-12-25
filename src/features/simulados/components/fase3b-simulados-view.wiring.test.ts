import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

// Fase 3B (frente B) — wiring da tela de Simulados: média única rotulada
// com acertos/questões (item 3) e desempenho por matéria somando o total
// com o resíduo sem matéria rotulado (item 5-parcial), preservando a nota
// ponderada/corte da fase anterior.

const view = readFileSync("src/features/simulados/components/simulados-view.tsx", "utf8")

describe("fase3b — simulados-view", () => {
  it("item 3: média de acertos mostra o numerador/denominador", () => {
    assert.match(view, /label="Média de acertos"/)
    assert.match(view, /\$\{stats\.totalCorrect\}\/\$\{stats\.totalQuestions\} acertos/)
  })

  it("item 5-parcial: breakdown com resíduo rotulado e soma conferindo com o total", () => {
    assert.match(view, /buildSubjectBreakdown\(filteredAnalysisRecords\)/)
    assert.match(view, /subjectBreakdown\.undetailed/)
    assert.match(view, /Soma do detalhamento:/)
    assert.match(view, /não entra no ranking de matérias/)
    // A seção aparece mesmo quando só há simulados sem detalhamento.
    assert.match(view, /subjectAnalysis\.length > 0 \|\| subjectBreakdown\.undetailed/)
  })

  it("ponderada/corte da fase anterior preservados", () => {
    assert.match(view, /computeWeightedPanelStats/)
    assert.match(view, /computeWeightedResult/)
    assert.match(view, /Nota ponderada:/)
    assert.match(view, /corte/)
  })
})
