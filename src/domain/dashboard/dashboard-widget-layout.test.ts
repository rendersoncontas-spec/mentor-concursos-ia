import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { WidgetConfigItem } from "./dashboard.types"
import {
  applyWidgetLayoutChanges,
  diffWidgetLayoutChanges,
  resizeWidgetLayout,
  rollbackWidgetLayoutChanges,
  setWidgetVisibility,
} from "./dashboard-widget-layout"

// Cenário da auditoria: "Questões" entre "Ranking" e "Calendário", os dois
// vizinhos em M (2). Redimensionar Questões não pode encolher os vizinhos.
function layoutComVizinhosM(questoesSpan: 1 | 2 | 3): WidgetConfigItem[] {
  return [
    { widget_id: "desempenho_materia", position_order: 8, col_span: 3, visible: true },
    { widget_id: "questoes", position_order: 9, col_span: questoesSpan, visible: true },
    { widget_id: "ranking", position_order: 10, col_span: 2, visible: true },
    { widget_id: "calendario", position_order: 11, col_span: 2, visible: true },
    { widget_id: "data_prova", position_order: 12, col_span: 1, visible: true },
  ]
}

function spans(layout: WidgetConfigItem[]): Record<string, number> {
  return Object.fromEntries(layout.map((item) => [item.widget_id, item.col_span]))
}

describe("redimensionar widget não encolhe vizinho", () => {
  it("P→G preserva vizinhos M, ordem e position_order", () => {
    const before = layoutComVizinhosM(1)
    const after = resizeWidgetLayout(before, "questoes", 3)

    assert.deepEqual(spans(after), {
      desempenho_materia: 3,
      questoes: 3,
      ranking: 2,
      calendario: 2,
      data_prova: 1,
    })
    assert.deepEqual(
      after.map((item) => [item.widget_id, item.position_order]),
      before.map((item) => [item.widget_id, item.position_order]),
    )
    // Vizinhos são os mesmos objetos: nada neles foi reescrito.
    for (const item of after) {
      if (item.widget_id === "questoes") continue
      assert.equal(item, before.find((b) => b.widget_id === item.widget_id))
    }
  })

  it("G→P preserva vizinhos M, ordem e position_order", () => {
    const before = layoutComVizinhosM(3)
    const after = resizeWidgetLayout(before, "questoes", 1)

    assert.deepEqual(spans(after), {
      desempenho_materia: 3,
      questoes: 1,
      ranking: 2,
      calendario: 2,
      data_prova: 1,
    })
    assert.deepEqual(
      after.map((item) => item.widget_id),
      before.map((item) => item.widget_id),
    )
  })

  it("mesmo tamanho ou widget ausente não muda o layout", () => {
    const before = layoutComVizinhosM(1)
    assert.equal(resizeWidgetLayout(before, "questoes", 1), before)
    assert.equal(resizeWidgetLayout(before, "nao_existe", 3), before)
    assert.equal(setWidgetVisibility(before, "ranking", true), before)
  })
})

describe("persistência só do alvo", () => {
  it("diff do modal contém só o widget redimensionado", () => {
    const baseline = layoutComVizinhosM(1)
    const edited = resizeWidgetLayout(baseline, "questoes", 3)

    assert.deepEqual(diffWidgetLayoutChanges(baseline, edited), [
      { widget_id: "questoes", col_span: 3, expected_col_span: 1 },
    ])
  })

  it("vizinho divergente no retrato do modal não entra no diff nem é regravado", () => {
    // Retrato que o modal tinha ao abrir: vizinhos em P (fonte velha), mas na
    // tela/servidor eles já estão em M. O usuário só mexeu em Questões.
    const baselineDoModal: WidgetConfigItem[] = [
      { widget_id: "questoes", position_order: 9, col_span: 1, visible: true },
      { widget_id: "ranking", position_order: 10, col_span: 1, visible: true },
      { widget_id: "calendario", position_order: 11, col_span: 1, visible: true },
    ]
    const edited = resizeWidgetLayout(baselineDoModal, "questoes", 3)
    const changes = diffWidgetLayoutChanges(baselineDoModal, edited)
    assert.deepEqual(changes, [{ widget_id: "questoes", col_span: 3, expected_col_span: 1 }])

    // Aplicar sobre o layout atual (vizinhos M) preserva os M.
    const atual = layoutComVizinhosM(1)
    const merged = applyWidgetLayoutChanges(atual, changes)
    assert.equal(spans(merged)["questoes"], 3)
    assert.equal(spans(merged)["ranking"], 2)
    assert.equal(spans(merged)["calendario"], 2)
    assert.deepEqual(
      merged.map((item) => [item.widget_id, item.position_order]),
      atual.map((item) => [item.widget_id, item.position_order]),
    )
  })

  it("G→P também persiste só o alvo e preserva vizinhos M no merge", () => {
    const baseline = layoutComVizinhosM(3)
    const edited = resizeWidgetLayout(baseline, "questoes", 1)
    const changes = diffWidgetLayoutChanges(baseline, edited)
    assert.deepEqual(changes, [{ widget_id: "questoes", col_span: 1, expected_col_span: 3 }])

    const merged = applyWidgetLayoutChanges(layoutComVizinhosM(3), changes)
    assert.equal(spans(merged)["questoes"], 1)
    assert.equal(spans(merged)["ranking"], 2)
    assert.equal(spans(merged)["calendario"], 2)
  })

  it("ocultar/mostrar entra no diff só com visible, sem mexer em tamanho", () => {
    const baseline = layoutComVizinhosM(1)
    const edited = setWidgetVisibility(baseline, "ranking", false)
    assert.deepEqual(diffWidgetLayoutChanges(baseline, edited), [
      { widget_id: "ranking", visible: false, expected_visible: true },
    ])
  })

  it("mudança para widget ausente do layout atual é ignorada", () => {
    const atual = layoutComVizinhosM(1)
    assert.equal(
      applyWidgetLayoutChanges(atual, [{ widget_id: "nao_existe", col_span: 3 }]),
      atual,
    )
  })
})

describe("rollback só do alvo", () => {
  it("falha ao salvar restaura Questões e preserva vizinho alterado enquanto salvava", () => {
    const previous = layoutComVizinhosM(1)
    const changes = diffWidgetLayoutChanges(previous, resizeWidgetLayout(previous, "questoes", 3))
    const optimistic = applyWidgetLayoutChanges(previous, changes)
    // Enquanto salvava, o vizinho mudou (ex.: reordenar/ocultar em paralelo).
    const current = setWidgetVisibility(optimistic, "calendario", false)

    const rolled = rollbackWidgetLayoutChanges(current, previous, changes)
    assert.equal(spans(rolled)["questoes"], 1)
    assert.equal(spans(rolled)["ranking"], 2)
    assert.equal(spans(rolled)["calendario"], 2)
    assert.equal(rolled.find((item) => item.widget_id === "calendario")?.visible, false)
    assert.deepEqual(
      rolled.map((item) => item.widget_id),
      current.map((item) => item.widget_id),
    )
  })
})
