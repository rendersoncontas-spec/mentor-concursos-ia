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
  /**
   * Fase 2C (item 5): valor que a tela tinha ao abrir o modal para o
   * campo alterado. O servidor só aplica se o gravado ainda for esse
   * (ou já for o desejado); se outra aba mudou o mesmo widget, é
   * conflito honesto em vez de apagar a alteração dela.
   */
  expected_col_span?: 1 | 2 | 3
  expected_visible?: boolean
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
    if (item.col_span !== before.col_span) {
      change.col_span = item.col_span
      change.expected_col_span = before.col_span
    }
    if (item.visible !== before.visible) {
      change.visible = item.visible
      change.expected_visible = before.visible
    }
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

/**
 * Fase 2C (item 5) — integridade transacional do layout.
 *
 * Três falhas fechadas aqui (a parte pura; a escrita atômica mora na
 * RPC `save_dashboard_layout_atomic` da migration fase2c):
 * 1. Erro de LEITURA virava layout padrão/vazio e o próximo salvar
 *    sobrescrevia o layout real com o padrão. Agora erro de leitura é
 *    erro (decisão abaixo), nunca "vazio": só tabela ausente
 *    (pré-migration) ou layout genuinamente inexistente cai para a
 *    próxima fonte/padrão.
 * 2. Reordenar mandava a lista inteira da tela sem versão: aba velha
 *    apagava redimensionar/ocultar/reordenar de outra aba. A tela manda
 *    `dashboardLayoutVersion` do layout que exibiu; o servidor confere.
 * 3. O dual-write (tabela + profiles.preferences) fazia
 *    ler-modificar-gravar das preferences inteiras: preferência de
 *    privacidade (ou qualquer outra chave) alterada no meio era apagada
 *    pela cópia velha. O merge abaixo preserva as outras chaves e a RPC
 *    faz o mesmo dentro da transação, sobre a linha travada.
 */

function fingerprintLayout(canonical: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** Versão determinística do layout exibido (ordem, tamanho, visibilidade). */
export function dashboardLayoutVersion(layout: readonly WidgetConfigItem[]): string {
  const canonical = JSON.stringify(
    [...layout]
      .sort((a, b) => a.position_order - b.position_order || a.widget_id.localeCompare(b.widget_id))
      .map((item) => [
        item.widget_id,
        item.position_order,
        item.col_span,
        item.row_span ?? 1,
        Boolean(item.visible),
      ]),
  )
  return `v1:${fingerprintLayout(canonical)}`
}

interface SupabaseErrorLike {
  code?: string | null
  message?: string | null
}

function errorText(error: unknown): { code: string; message: string } {
  if (!error || typeof error !== "object") return { code: "", message: String(error ?? "") }
  const like = error as SupabaseErrorLike
  return { code: like.code ?? "", message: like.message ?? "" }
}

/** Tabela ainda não criada (pré-migration) — único erro que permite fallback. */
export function isMissingDashboardLayoutTableError(error: unknown): boolean {
  const { code, message } = errorText(error)
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /user_dashboard_layouts.*(does not exist|schema cache)|Could not find the table/i.test(message)
  )
}

/** RPC fase2c ainda não aplicada — o caminho legado assume (ver action). */
export function isMissingDashboardLayoutFunctionError(error: unknown): boolean {
  const { code, message } = errorText(error)
  return (
    code === "42883" ||
    code === "PGRST202" ||
    /(save|reset)_dashboard_layout_atomic.*(does not exist|schema cache)|Could not find the function/i.test(
      message,
    )
  )
}

export type DashboardLayoutLoadDecision =
  | { kind: "table" }
  | { kind: "profiles" }
  | { kind: "default" }
  | { kind: "error"; reason: "table-read" | "profiles-read" }

/**
 * De onde o layout pode vir sem mentir: erro de leitura da fonte
 * primária (tabela) NÃO cai para profiles/padrão — a cópia de profiles
 * pode estar velha e o próximo salvar a promoveria por cima do real.
 * Tabela vazia/ausente é o único caminho para profiles; profiles sem
 * layout é o único caminho para o padrão.
 */
export function decideDashboardLayoutLoad(input: {
  tableError: unknown
  tableRowCount: number
  profilesError: unknown
  profilesLayoutCount: number | null
}): DashboardLayoutLoadDecision {
  if (input.tableError && !isMissingDashboardLayoutTableError(input.tableError)) {
    return { kind: "error", reason: "table-read" }
  }
  if (!input.tableError && input.tableRowCount > 0) return { kind: "table" }
  if (input.profilesError) return { kind: "error", reason: "profiles-read" }
  if (input.profilesLayoutCount !== null && input.profilesLayoutCount > 0) {
    return { kind: "profiles" }
  }
  return { kind: "default" }
}

/**
 * Merge das preferences preservando TODAS as outras chaves (privacidade
 * inclusive): só `dashboard_layout` é substituído. Preferences
 * corrompidas (não-objeto) não são "consertadas" apagando o resto —
 * quem chama decide recusar.
 */
export function mergeDashboardLayoutPreferences(
  preferences: unknown,
  layout: unknown,
): Record<string, unknown> | null {
  if (preferences === null || preferences === undefined) {
    return { dashboard_layout: layout }
  }
  if (typeof preferences !== "object" || Array.isArray(preferences)) return null
  return { ...(preferences as Record<string, unknown>), dashboard_layout: layout }
}

/** Remove só `dashboard_layout`, preservando as outras preferências. */
export function removeDashboardLayoutPreference(
  preferences: unknown,
): Record<string, unknown> | null {
  if (preferences === null || preferences === undefined) return {}
  if (typeof preferences !== "object" || Array.isArray(preferences)) return null
  const next = { ...(preferences as Record<string, unknown>) }
  delete next["dashboard_layout"]
  return next
}
