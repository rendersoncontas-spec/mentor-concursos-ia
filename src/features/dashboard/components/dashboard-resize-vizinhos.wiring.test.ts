// ============================================================================
// Redimensionar widget não encolhe vizinho (22/12/2026): o modal reporta só
// o diff contra a base de abertura, a grade aplica/persiste só os alterados
// e o rollback restaura só o alvo. A lógica pura é testada em
// domain/dashboard/dashboard-widget-layout.test.ts; aqui é a fiação.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

function read(relativePath: string): string {
  return readFileSync(relativePath, "utf8")
}

const modal = read("src/features/dashboard/components/dashboard-customization-modal.tsx")
const widgetsGrid = read("src/features/dashboard/components/dashboard-widgets-grid.tsx")
const layoutAction = read("src/application/dashboard/dashboard-layout.action.ts")

describe("resize só do alvo — modal reporta diff, não o layout inteiro", () => {
  it("modal salva diffWidgetLayoutChanges(baseline, edited)", () => {
    assert.match(modal, /onSave\(diffWidgetLayoutChanges\(baselineLayout, editedLayout\)\)/)
    assert.doesNotMatch(modal, /onSave\(editedLayout\)/)
    assert.match(modal, /setBaselineLayout\(layout\)/)
  })

  it("P/M/G e visibilidade mexem só no widget alvo", () => {
    assert.match(modal, /resizeWidgetLayout\(prev, widgetId, colSpan\)/)
    assert.match(modal, /setWidgetVisibility\(prev, widgetId, visible\)/)
  })
})

describe("resize só do alvo — grade aplica e persiste só os alterados", () => {
  it("handleSaveLayout aplica mudanças sobre o layout atual e persiste só elas", () => {
    assert.match(widgetsGrid, /applyWidgetLayoutChanges\(layout, changes\)/)
    assert.match(widgetsGrid, /saveDashboardWidgetChangesAction\(changes\)/)
    // O retrato do modal não substitui mais a tela nem é regravado em lote.
    assert.doesNotMatch(widgetsGrid, /saveDashboardLayoutAction\(newLayout\)/)
    assert.doesNotMatch(widgetsGrid, /setLayout\(newLayout\)/)
  })

  it("falha ao salvar faz rollback só dos alterados, sobre o layout corrente", () => {
    assert.match(widgetsGrid, /rollbackWidgetLayoutChanges\(current, previous, changes\)/)
  })

  it("reordenar por arrastar/teclado continua no salvamento em lote", () => {
    assert.match(widgetsGrid, /saveDashboardLayoutAction\(merged, layoutVersionRef\.current\)/)
  })
})

describe("resize só do alvo — servidor mescla sobre o layout atual", () => {
  it("ação de mudanças mescla no servidor e grava só os registros alterados", () => {
    assert.match(layoutAction, /export async function saveDashboardWidgetChangesAction/)
    assert.match(layoutAction, /applyWidgetLayoutChanges\(current\.layout, normalizedChanges\)/)
    // Com a tabela populada, upsert só do alvo; tabela vazia materializa o
    // merged completo para não esconder vizinhos salvos em profiles.
    assert.match(
      layoutAction,
      /current\.source === "table" \? changedRecords : mergedRecords/,
    )
  })

  it("mudança não renumera position_order dos vizinhos", () => {
    // toLayoutRecord preserva a posição atual; só o lote de reordenar passa
    // index + 1 explicitamente.
    assert.match(layoutAction, /positionOrder: number = item\.position_order/)
    assert.match(layoutAction, /toLayoutRecord\(effectiveUserId, item, index \+ 1\)/)
  })

  it("sucesso exige o destino que a leitura usa (tabela com linhas)", () => {
    assert.match(layoutAction, /tableSaved \|\| \(!plan\.tableHadRows && profilesSaved\)/)
  })
})
