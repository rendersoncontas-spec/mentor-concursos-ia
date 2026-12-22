import type { WidgetConfigItem } from "./dashboard.types"

/**
 * Redimensionar/ocultar widget sem tocar nos vizinhos (frente dashboard,
 * 22/12/2026).
 *
 * Causa do bug auditado: salvar a personalização reescrevia o layout
 * INTEIRO a partir do retrato (snapshot) que o modal tinha ao abrir —
 * `saveDashboardLayoutAction(editedLayout)` fazia upsert em lote de todos
 * os widgets e renumerava `position_order` pelo índice do array. Se um
 * vizinho estava M na tela/servidor mas P nesse retrato (layout recarregado
 * de outra fonte — tabela x profiles.preferences x localStorage — ou
 * alterado depois de o modal abrir), redimensionar "Questões" P→G gravava
 * os vizinhos de volta para P sem o usuário pedir.
 *
 * Correção: o modal reporta só o que mudou em relação à base dele
 * (`diffWidgetLayoutChanges`), a grade aplica essas mudanças sobre o
 * layout ATUAL (`applyWidgetLayoutChanges`) e a persistência grava só os
 * widgets alterados, mesclados sobre o layout atual do servidor. Ordem e
 * tamanhos dos demais ficam intactos na tela e no banco; se salvar falhar,
 * o rollback restaura só os widgets alterados
 * (`rollbackWidgetLayoutChanges`). Reordenar por arrastar/teclado continua
 * no caminho em lote existente, que é quem muda `position_order`.
 */

export interface WidgetLayoutChange {
  widget_id: string
  col_span?: 1 | 2 | 3
  visible?: boolean
}

/** Muda só o tamanho do widget alvo; vizinhos mantêm objeto, ordem e posição. */
export function resizeWidgetLayout(
  layout: WidgetConfigItem[],
  widgetId: string,
  colSpan: 1 | 2 | 3,
): WidgetConfigItem[] {
  return updateWidgetLayoutItem(layout, widgetId, { col_span: colSpan })
}

/** Muda só a visibilidade do widget alvo; vizinhos intactos. */
export function setWidgetVisibility(
  layout: WidgetConfigItem[],
  widgetId: string,
  visible: boolean,
): WidgetConfigItem[] {
  return updateWidgetLayoutItem(layout, widgetId, { visible })
}

function updateWidgetLayoutItem(
  layout: WidgetConfigItem[],
  widgetId: string,
  patch: Partial<Pick<WidgetConfigItem, "col_span" | "visible">>,
): WidgetConfigItem[] {
  let changed = false
  const next = layout.map((item) => {
    if (item.widget_id !== widgetId) return item
    if (
      (patch.col_span === undefined || patch.col_span === item.col_span) &&
      (patch.visible === undefined || patch.visible === item.visible)
    ) {
      return item
    }
    changed = true
    return { ...item, ...patch }
  })
  return changed ? next : layout
}

/**
 * O que o usuário realmente alterou no modal: diff entre a base que o modal
 * tinha ao abrir e o layout editado. Vizinho que já divergia da tela ao
 * abrir (retrato velho) NÃO entra no diff, então não é regravado.
 * `position_order` fica de fora de propósito: o modal não reordena.
 */
export function diffWidgetLayoutChanges(
  baseline: WidgetConfigItem[],
  edited: WidgetConfigItem[],
): WidgetLayoutChange[] {
  const baselineById = new Map<string, WidgetConfigItem>()
  for (const item of baseline) {
    if (!baselineById.has(item.widget_id)) baselineById.set(item.widget_id, item)
  }

  const changes: WidgetLayoutChange[] = []
  const seen = new Set<string>()
  for (const item of edited) {
    if (seen.has(item.widget_id)) continue
    seen.add(item.widget_id)
    const before = baselineById.get(item.widget_id)
    if (!before) {
      changes.push({ widget_id: item.widget_id, col_span: item.col_span, visible: item.visible })
      continue
    }
    const change: WidgetLayoutChange = { widget_id: item.widget_id }
    if (item.col_span !== before.col_span) change.col_span = item.col_span
    if (item.visible !== before.visible) change.visible = item.visible
    if (change.col_span !== undefined || change.visible !== undefined) changes.push(change)
  }
  return changes
}

/**
 * Aplica só as mudanças sobre o layout atual (tela ou servidor), preservando
 * ordem, `position_order` e tamanhos de todos os demais widgets. Mudança
 * para widget ausente do layout atual é ignorada — nunca cria nem apaga
 * vizinho.
 */
export function applyWidgetLayoutChanges(
  layout: WidgetConfigItem[],
  changes: WidgetLayoutChange[],
): WidgetConfigItem[] {
  if (changes.length === 0) return layout
  const changeById = new Map<string, WidgetLayoutChange>()
  for (const change of changes) changeById.set(change.widget_id, change)

  let changed = false
  const next = layout.map((item) => {
    const change = changeById.get(item.widget_id)
    if (!change) return item
    const colSpan = change.col_span ?? item.col_span
    const visible = change.visible ?? item.visible
    if (colSpan === item.col_span && visible === item.visible) return item
    changed = true
    return { ...item, col_span: colSpan, visible }
  })
  return changed ? next : layout
}

/**
 * Rollback de uma persistência que falhou: restaura tamanho/visibilidade só
 * dos widgets alterados, a partir do layout anterior, sobre o layout
 * corrente — qualquer mudança de vizinho feita enquanto salvava (ex.:
 * reordenar) fica intacta.
 */
export function rollbackWidgetLayoutChanges(
  current: WidgetConfigItem[],
  previous: WidgetConfigItem[],
  changes: WidgetLayoutChange[],
): WidgetConfigItem[] {
  const previousById = new Map<string, WidgetConfigItem>()
  for (const item of previous) {
    if (!previousById.has(item.widget_id)) previousById.set(item.widget_id, item)
  }

  const reverse: WidgetLayoutChange[] = []
  for (const change of changes) {
    const before = previousById.get(change.widget_id)
    if (!before) continue
    const restored: WidgetLayoutChange = { widget_id: change.widget_id }
    if (change.col_span !== undefined) restored.col_span = before.col_span
    if (change.visible !== undefined) restored.visible = before.visible
    reverse.push(restored)
  }
  return applyWidgetLayoutChanges(current, reverse)
}
