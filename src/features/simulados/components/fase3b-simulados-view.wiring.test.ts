import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

// Fase 3B (frente B) — ligação da tela de Simulados com os números
// honestos. O comportamento (média única acertos÷questões, breakdown
// somando o total com resíduo rotulado, resíduo fora dos gargalos) já é
// testado por comportamento em
// src/application/simulados/fase3b-simulados-numeros.test.ts e a nota
// ponderada em simulado-weighted.test.ts.
//
// Fase 4 (qualidade, 25/12/2026): removidas as travas de texto exato da
// tela (rótulos e frases), que quebravam em ajuste de redação sem
// proteger número nenhum. Sobrou só a ligação: a tela usa as funções
// compartilhadas em vez de recalcular por conta própria.

const view = readFileSync("src/features/simulados/components/simulados-view.tsx", "utf8")

describe("fase3b — simulados-view (ligação mínima)", () => {
  it("média e breakdown vêm das funções compartilhadas, não de conta local", () => {
    assert.match(view, /computePanelStats\(/)
    assert.match(view, /buildSubjectBreakdown\(filteredAnalysisRecords\)/)
    assert.match(view, /subjectBreakdown\.undetailed/)
  })

  it("a seção por matéria aparece mesmo só com simulados sem detalhamento", () => {
    assert.match(view, /subjectAnalysis\.length > 0 \|\| subjectBreakdown\.undetailed/)
  })

  it("ponderada/corte continuam nas funções compartilhadas", () => {
    assert.match(view, /computeWeightedPanelStats/)
    assert.match(view, /computeWeightedResult/)
  })
})
