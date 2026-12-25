"use server"

import { type WidgetConfigItem } from "@/domain/dashboard/dashboard.types"
import {
  applyWidgetLayoutChanges,
  dashboardLayoutVersion,
  decideDashboardLayoutLoad,
  isMissingDashboardLayoutFunctionError,
  isMissingDashboardLayoutTableError,
  mergeDashboardLayoutPreferences,
  removeDashboardLayoutPreference,
  type WidgetLayoutChange,
} from "@/domain/dashboard/dashboard-widget-layout"
import { createClient } from "@/infrastructure/supabase/server"
import { getEffectiveUserId } from "@/application/admin/auth-guard"

// Separação de configuração e server actions
// Ordem padrão editorial (Fase 7/8 do redesign visual): reflete a hierarquia de prioridade
// solicitada — 1) estudo de hoje, 2) progresso, 3) próxima ação, 4) desempenho,
// 5) planejamento, 6) informações secundárias. Esta função só define os valores
// PADRÃO usados quando o usuário ainda não tem um layout salvo (ver getDashboardLayoutAction
// abaixo); a personalização por drag-and-drop do usuário (posição/tamanho/visibilidade
// salvos em user_dashboard_layouts / profiles.preferences) continua intacta e sempre
// tem prioridade sobre esta configuração padrão.
function getDashboardLayoutConfig(): WidgetConfigItem[] {
  return [
    // 1) Estudo de hoje
    { widget_id: "ciclo_estudo", position_order: 1, col_span: 3 as const, visible: true },
    { widget_id: "estudos_hoje", position_order: 2, col_span: 3 as const, visible: true },
    // 2) Progresso
    { widget_id: "progresso_edital", position_order: 3, col_span: 2 as const, visible: true },
    { widget_id: "tempo_estudo", position_order: 4, col_span: 1 as const, visible: true },
    { widget_id: "constancia", position_order: 5, col_span: 1 as const, visible: true },
    // 3) Próxima ação
    // Fase I.2 / decisão D6: o widget "revisoes" saiu do Dashboard — revisões
    // vivem somente na página /dashboard/reviews. Quem já tinha esse widget
    // salvo em user_dashboard_layouts / profiles.preferences não precisa de
    // migração: o id deixou de existir no WIDGET_REGISTRY e o Dashboard
    // simplesmente não renderiza nada para ele (a linha salva é ignorada).
    { widget_id: "metas_estudo", position_order: 6, col_span: 2 as const, visible: true },
    // 4) Desempenho
    { widget_id: "desempenho", position_order: 7, col_span: 2 as const, visible: true },
    { widget_id: "desempenho_materia", position_order: 8, col_span: 3 as const, visible: true },
    { widget_id: "questoes", position_order: 9, col_span: 1 as const, visible: true },
    { widget_id: "ranking", position_order: 10, col_span: 1 as const, visible: true },
    // 5) Planejamento
    { widget_id: "calendario", position_order: 11, col_span: 2 as const, visible: true },
    { widget_id: "data_prova", position_order: 12, col_span: 1 as const, visible: true },
    // 6) Informações secundárias
    { widget_id: "conquistas", position_order: 13, col_span: 1 as const, visible: true },
    { widget_id: "ultimas_atividades", position_order: 14, col_span: 1 as const, visible: true },
    { widget_id: "lembretes", position_order: 15, col_span: 1 as const, visible: true },
    { widget_id: "mensagem_dia", position_order: 16, col_span: 2 as const, visible: true },
  ]
}

type DashboardLayoutSource = "table" | "profiles" | "default"
type SupabaseClient = Awaited<ReturnType<typeof createClient>>

const LAYOUT_LOAD_ERROR =
  "Não foi possível carregar sua personalização agora. Nada foi alterado; recarregue a página."
const LAYOUT_CONFLICT_ERROR =
  "Sua personalização foi alterada em outra aba. Recarregue a página e tente novamente — nada foi sobrescrito."

/** Registro canônico (só campos do layout) para comparação na RPC. */
interface CanonicalLayoutRecord {
  widget_id: string
  position_order: number
  col_span: number
  row_span: number
  visible: boolean
}

type LoadedDashboardLayout =
  | {
      status: "ok"
      layout: WidgetConfigItem[]
      // De onde o layout veio. Importa ao salvar só o alvo: a leitura
      // prefere a tabela, então gravar um único widget numa tabela vazia
      // criaria um layout parcial que esconderia os vizinhos salvos em
      // profiles (voltariam ao padrão). Ver saveDashboardWidgetChangesAction.
      source: DashboardLayoutSource
      /** Versão do layout completo exibido (com defaults anexados). */
      version: string
      /** Linhas cruas da tabela (antes dos defaults) para o CAS da RPC. */
      tableRows: CanonicalLayoutRecord[]
      /** Layout cru de profiles quando ele foi a fonte (ou null). */
      profilesLayout: CanonicalLayoutRecord[] | null
    }
  | { status: "error" }

function normalizeLayoutItem(raw: unknown, fallbackIndex: number): WidgetConfigItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (typeof item["widget_id"] !== "string" || item["widget_id"].length === 0) return null
  const position = Number(item["position_order"])
  const colSpan = Number(item["col_span"])
  const rowSpan = Number(item["row_span"])
  return {
    widget_id: item["widget_id"],
    position_order: Number.isFinite(position) && position > 0 ? position : fallbackIndex + 1,
    col_span: (Math.min(3, Math.max(1, Number.isFinite(colSpan) ? colSpan : 1)) as 1 | 2 | 3),
    row_span: Number.isFinite(rowSpan) && rowSpan > 0 ? rowSpan : 1,
    visible: Boolean(item["visible"]),
  }
}

function toCanonical(layout: readonly WidgetConfigItem[]): CanonicalLayoutRecord[] {
  return layout
    .map((item) => ({
      widget_id: item.widget_id,
      position_order: item.position_order,
      col_span: item.col_span,
      row_span: item.row_span || 1,
      visible: Boolean(item.visible),
    }))
    .sort((a, b) => a.widget_id.localeCompare(b.widget_id))
}

/**
 * Fase 2C (item 5): erro de leitura NUNCA vira layout vazio/padrão.
 * Antes, qualquer erro na tabela caía para profiles e qualquer erro em
 * profiles caía para o padrão — e o próximo salvar (dual-write)
 * sobrescrevia o layout real com esse padrão. Agora só tabela
 * ausente/vazia desce para profiles e só profiles sem layout desce
 * para o padrão; o resto é erro honesto e nenhum salvar acontece.
 */
async function loadDashboardLayout(
  supabase: SupabaseClient,
  effectiveUserId: string,
): Promise<LoadedDashboardLayout> {
  let loadedLayout: WidgetConfigItem[] = []
  let source: DashboardLayoutSource = "default"
  let tableRows: CanonicalLayoutRecord[] = []
  let profilesLayout: CanonicalLayoutRecord[] | null = null

  // 1. Tenta carregar de user_dashboard_layouts
  const tableRes = await supabase
    .from("user_dashboard_layouts")
    .select("widget_id, position_order, col_span, row_span, visible")
    .eq("user_id", effectiveUserId)
    .order("position_order")
  const tableData = tableRes.data ?? []

  const tableDecision = decideDashboardLayoutLoad({
    tableError: tableRes.error,
    tableRowCount: tableData.length,
    profilesError: null,
    profilesLayoutCount: null,
  })
  if (tableDecision.kind === "error") return { status: "error" }

  if (tableDecision.kind === "table") {
    const normalized = tableData.map((item, idx) => normalizeLayoutItem(item, idx))
    if (normalized.some((item) => item === null)) return { status: "error" }
    loadedLayout = normalized as WidgetConfigItem[]
    source = "table"
    tableRows = toCanonical(loadedLayout)
  } else {
    // 2. Tabela vazia/ausente: tenta profiles.preferences.dashboard_layout
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("preferences")
      .eq("id", effectiveUserId)
      .maybeSingle()
    const prefs =
      profile?.preferences && typeof profile.preferences === "object" && !Array.isArray(profile.preferences)
        ? (profile.preferences as Record<string, unknown>)
        : null
    const rawProfilesLayout = prefs ? prefs["dashboard_layout"] : undefined
    // Layout gravado mas malformado é dado corrompido, não "sem layout":
    // tratar como vazio faria o próximo salvar apagar o que existe.
    if (rawProfilesLayout !== undefined && !Array.isArray(rawProfilesLayout)) {
      return { status: "error" }
    }
    const decision = decideDashboardLayoutLoad({
      tableError: tableRes.error,
      tableRowCount: 0,
      profilesError: profileError,
      profilesLayoutCount: Array.isArray(rawProfilesLayout) ? rawProfilesLayout.length : null,
    })
    if (decision.kind === "error") return { status: "error" }
    if (decision.kind === "profiles" && Array.isArray(rawProfilesLayout)) {
      const normalized = rawProfilesLayout.map((item, idx) => normalizeLayoutItem(item, idx))
      if (normalized.some((item) => item === null)) return { status: "error" }
      loadedLayout = normalized as WidgetConfigItem[]
      source = "profiles"
      profilesLayout = toCanonical(loadedLayout)
    } else {
      loadedLayout = getDashboardLayoutConfig()
      source = "default"
      profilesLayout = Array.isArray(rawProfilesLayout) ? [] : null
    }
  }

  // Garante que novos widgets criados no futuro estejam presentes na lista do usuário
  const existingIds = new Set(loadedLayout.map((w) => w.widget_id))
  getDashboardLayoutConfig().forEach((defaultW) => {
    if (!existingIds.has(defaultW.widget_id)) {
      loadedLayout.push({ ...defaultW, position_order: loadedLayout.length + 1 })
    }
  })

  const layout = loadedLayout.sort((a, b) => a.position_order - b.position_order)
  return {
    status: "ok",
    layout,
    source,
    version: dashboardLayoutVersion(layout),
    tableRows,
    profilesLayout,
  }
}

function toLayoutRecord(
  effectiveUserId: string,
  item: WidgetConfigItem,
  positionOrder: number = item.position_order,
) {
  return {
    user_id: effectiveUserId,
    widget_id: item.widget_id,
    position_order: positionOrder,
    col_span: Math.min(3, Math.max(1, item.col_span || 1)),
    row_span: item.row_span || 1,
    visible: Boolean(item.visible),
    updated_at: new Date().toISOString(),
  }
}

type LayoutRecord = ReturnType<typeof toLayoutRecord>

interface PersistLayoutPlan {
  mode: "reorder" | "changes"
  /** Linhas para a tabela (reorder/materialização: todas; changes: só alvos). */
  records: LayoutRecord[]
  changes: WidgetLayoutChange[]
  order: string[]
  /** Layout completo mesclado: semente da cópia em profiles. */
  seedProfilesLayout: LayoutRecord[]
  tableHadRows: boolean
  expectedTable: CanonicalLayoutRecord[]
  expectedProfilesLayout: CanonicalLayoutRecord[] | null
  checkProfilesLayout: boolean
}

interface PersistLayoutResult {
  saved: boolean
  conflict?: boolean
}

type RpcFn = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>

function rpc(supabase: SupabaseClient): RpcFn {
  return supabase.rpc.bind(supabase) as unknown as RpcFn
}

/**
 * Dual-write atômico (migration fase2c): tabela + profiles na MESMA
 * transação, com CAS sobre o estado lido e merge das preferences sobre
 * a linha travada — alteração concorrente (layout de outra aba ou
 * preferência de privacidade) não é apagada; no máximo vira conflito.
 *
 * Pré-migration (RPC ausente) cai para o caminho legado melhorado:
 * merge pontual sobre leitura fresca das preferences. A janela
 * ler-gravar desse caminho é o resíduo até a migration ser aplicada.
 */
async function persistDashboardLayout(
  supabase: SupabaseClient,
  effectiveUserId: string,
  plan: PersistLayoutPlan,
): Promise<PersistLayoutResult> {
  const { data, error } = await rpc(supabase)("save_dashboard_layout_atomic", {
    p_user_id: effectiveUserId,
    p_mode: plan.mode,
    p_records: plan.records,
    p_changes: plan.changes,
    p_order: plan.order,
    p_seed_profiles_layout: plan.seedProfilesLayout,
    p_expected_table: plan.expectedTable,
    p_expected_profiles_layout: plan.expectedProfilesLayout,
    p_check_profiles_layout: plan.checkProfilesLayout,
  })
  if (!error) {
    const result = (data ?? {}) as { table_saved?: boolean; profiles_saved?: boolean }
    const tableSaved = result.table_saved === true
    const profilesSaved = result.profiles_saved === true
    // Conta como salvo só se o destino que a leitura vai usar confirmou:
    // a leitura prefere a tabela; se ela tinha linhas e não gravou, um
    // profiles salvo não seria lido e o refresh reverteria a tela.
    return { saved: tableSaved || (!plan.tableHadRows && profilesSaved) }
  }
  if ((error.message ?? "").includes("dashboard_layout_conflict")) {
    return { saved: false, conflict: true }
  }
  if (!isMissingDashboardLayoutFunctionError(error)) {
    console.error("Erro na RPC save_dashboard_layout_atomic:", error)
    return { saved: false }
  }
  return persistDashboardLayoutLegacy(supabase, effectiveUserId, plan)
}

async function persistDashboardLayoutLegacy(
  supabase: SupabaseClient,
  effectiveUserId: string,
  plan: PersistLayoutPlan,
): Promise<PersistLayoutResult> {
  let tableSaved = false
  let profilesSaved = false

  try {
    const { error } = await supabase
      .from("user_dashboard_layouts")
      .upsert(plan.records, { onConflict: "user_id,widget_id" })
    if (!error) tableSaved = true
  } catch {
    // Tabela ausente pré-migration: profiles assume.
  }

  try {
    const { data: profile, error: readError } = await supabase
      .from("profiles")
      .select("preferences")
      .eq("id", effectiveUserId)
      .maybeSingle()
    // Sem leitura fresca confirmada, nunca gravar preferences por cima:
    // era assim que preferência concorrente (privacidade) sumia.
    if (!readError && profile) {
      const existingLayout = mergeProfilesLayoutCopy(
        profile.preferences,
        plan,
      )
      const mergedPrefs = mergeDashboardLayoutPreferences(profile.preferences, existingLayout)
      if (mergedPrefs) {
        const { data: updated, error } = await supabase
          .from("profiles")
          .update({ preferences: mergedPrefs })
          .eq("id", effectiveUserId)
          .select("id")
        if (!error && (updated?.length ?? 0) > 0) profilesSaved = true
        else if (error) console.warn("Aviso ao salvar layout em profiles.preferences:", error)
      }
    }
  } catch (prefErr) {
    console.warn("Aviso ao salvar layout em profiles.preferences:", prefErr)
  }

  return { saved: tableSaved || (!plan.tableHadRows && profilesSaved) }
}

/**
 * Cópia de profiles sem apagar o vizinho: em "changes" só os widgets
 * alterados mudam na cópia existente; em "reorder" só a ordem muda
 * (tamanho/visibilidade gravados são preservados). Sem cópia, semeia
 * com o layout completo mesclado.
 */
function mergeProfilesLayoutCopy(preferences: unknown, plan: PersistLayoutPlan): unknown {
  const prefs =
    preferences && typeof preferences === "object" && !Array.isArray(preferences)
      ? (preferences as Record<string, unknown>)
      : null
  const existing = prefs?.["dashboard_layout"]
  if (!Array.isArray(existing) || existing.length === 0) return plan.seedProfilesLayout

  const seedById = new Map(plan.seedProfilesLayout.map((item) => [item.widget_id, item]))
  if (plan.mode === "changes") {
    const changeById = new Map(plan.changes.map((change) => [change.widget_id, change]))
    const merged = existing.map((entry) => {
      if (!entry || typeof entry !== "object") return entry
      const record = entry as Record<string, unknown>
      const change = changeById.get(String(record["widget_id"] ?? ""))
      if (!change) return entry
      return {
        ...record,
        ...(change.col_span !== undefined ? { col_span: change.col_span } : {}),
        ...(change.visible !== undefined ? { visible: change.visible } : {}),
      }
    })
    const present = new Set(
      merged.map((entry) =>
        entry && typeof entry === "object"
          ? String((entry as Record<string, unknown>)["widget_id"] ?? "")
          : "",
      ),
    )
    for (const change of plan.changes) {
      if (!present.has(change.widget_id)) {
        const seed = seedById.get(change.widget_id)
        if (seed) merged.push(seed)
      }
    }
    return merged
  }

  const orderIndex = new Map(plan.order.map((widgetId, index) => [widgetId, index]))
  const reordered = [...existing].sort((a, b) => {
    const aId = a && typeof a === "object" ? String((a as Record<string, unknown>)["widget_id"] ?? "") : ""
    const bId = b && typeof b === "object" ? String((b as Record<string, unknown>)["widget_id"] ?? "") : ""
    return (orderIndex.get(aId) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(bId) ?? Number.MAX_SAFE_INTEGER)
  })
  const present = new Set(
    reordered.map((entry) =>
      entry && typeof entry === "object"
        ? String((entry as Record<string, unknown>)["widget_id"] ?? "")
        : "",
    ),
  )
  for (const seed of plan.seedProfilesLayout) {
    if (!present.has(seed.widget_id)) reordered.push(seed)
  }
  return reordered.map((entry, index) =>
    entry && typeof entry === "object"
      ? { ...(entry as Record<string, unknown>), position_order: index + 1 }
      : entry,
  )
}

export async function getDashboardLayoutAction(): Promise<{
  success: boolean
  data: WidgetConfigItem[]
  error?: string
}> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { success: true, data: getDashboardLayoutConfig() }

    const loaded = await loadDashboardLayout(supabase, effectiveUserId)
    if (loaded.status === "error") {
      // Data vazia de propósito: a grade cai para o cache local real em
      // vez de exibir (e depois gravar por cima) o layout padrão.
      return { success: false, data: [], error: LAYOUT_LOAD_ERROR }
    }
    return { success: true, data: loaded.layout }
  } catch (err) {
    console.error("Erro ao carregar layout do dashboard:", err)
    return { success: false, data: [], error: LAYOUT_LOAD_ERROR }
  }
}

export async function saveDashboardLayoutAction(
  layoutItems: WidgetConfigItem[],
  /**
   * Fase 2C (item 5): versão do layout que a tela exibiu antes de
   * reordenar. Aba velha é detectada e recusada sem sobrescrever a
   * alteração concorrente (redimensionar/ocultar/reordenar).
   */
  expectedVersion?: string,
): Promise<{ success: boolean; error?: string; version?: string }> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "SAVE_DASHBOARD_LAYOUT" })
    if (!effectiveUserId) return { success: false, error: "Usuário não autenticado." }
    if (!Array.isArray(layoutItems) || layoutItems.length === 0) {
      return { success: false, error: "Layout inválido." }
    }

    const current = await loadDashboardLayout(supabase, effectiveUserId)
    if (current.status === "error") return { success: false, error: LAYOUT_LOAD_ERROR }
    if (expectedVersion !== undefined && expectedVersion !== current.version) {
      return { success: false, error: LAYOUT_CONFLICT_ERROR }
    }

    // Reordenar (arrastar/teclado) continua em lote e renumerando
    // position_order pela nova ordem — é o único caminho que muda ordem.
    // Redimensionar/ocultar usa saveDashboardWidgetChangesAction, que grava
    // só o alvo e não renumera nada. Na RPC, o upsert de reorder só toca
    // position_order das linhas existentes: tamanho/visibilidade de
    // outra aba não são revertidos pelo retrato desta tela.
    const seen = new Set<string>()
    const deduped = layoutItems.filter((item) => {
      if (!item || typeof item.widget_id !== "string" || seen.has(item.widget_id)) return false
      seen.add(item.widget_id)
      return true
    })
    const records = deduped.map((item, index) => toLayoutRecord(effectiveUserId, item, index + 1))

    const result = await persistDashboardLayout(supabase, effectiveUserId, {
      mode: "reorder",
      records,
      changes: [],
      order: records.map((record) => record.widget_id),
      seedProfilesLayout: records,
      tableHadRows: current.source === "table",
      expectedTable: current.tableRows,
      expectedProfilesLayout: current.profilesLayout,
      checkProfilesLayout: current.source !== "table",
    })
    if (result.conflict) return { success: false, error: LAYOUT_CONFLICT_ERROR }
    if (!result.saved) {
      return { success: false, error: "Não foi possível salvar a personalização." }
    }
    return {
      success: true,
      version: dashboardLayoutVersion(
        records.map((record) => ({
          widget_id: record.widget_id,
          position_order: record.position_order,
          col_span: record.col_span as 1 | 2 | 3,
          row_span: record.row_span,
          visible: record.visible,
        })),
      ),
    }
  } catch (err) {
    console.error("Erro em saveDashboardLayoutAction:", err)
    return { success: false, error: "Erro interno ao salvar preferências." }
  }
}

/**
 * Persiste só os widgets alterados (redimensionar P/M/G, ocultar/mostrar),
 * mesclados sobre o layout atual do servidor. Ordem, `position_order` e
 * tamanhos dos vizinhos não são reescritos a partir do retrato do cliente —
 * era isso que encolhia vizinho M para P ao redimensionar outro widget.
 */
export async function saveDashboardWidgetChangesAction(
  changes: WidgetLayoutChange[],
): Promise<{ success: boolean; error?: string; version?: string }> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "SAVE_DASHBOARD_LAYOUT" })
    if (!effectiveUserId) return { success: false, error: "Usuário não autenticado." }

    const normalizedById = new Map<string, WidgetLayoutChange>()
    for (const change of changes) {
      if (!change || typeof change.widget_id !== "string" || change.widget_id.length === 0) {
        continue
      }
      const normalized: WidgetLayoutChange = { widget_id: change.widget_id }
      if (typeof change.col_span === "number" && Number.isFinite(change.col_span)) {
        normalized.col_span = Math.min(3, Math.max(1, Math.round(change.col_span))) as 1 | 2 | 3
      }
      if (typeof change.visible === "boolean") normalized.visible = change.visible
      if (typeof change.expected_col_span === "number" && Number.isFinite(change.expected_col_span)) {
        normalized.expected_col_span = Math.min(
          3,
          Math.max(1, Math.round(change.expected_col_span)),
        ) as 1 | 2 | 3
      }
      if (typeof change.expected_visible === "boolean") {
        normalized.expected_visible = change.expected_visible
      }
      if (normalized.col_span !== undefined || normalized.visible !== undefined) {
        normalizedById.set(normalized.widget_id, normalized)
      }
    }
    const normalizedChanges = [...normalizedById.values()]
    if (normalizedChanges.length === 0) return { success: true }

    const current = await loadDashboardLayout(supabase, effectiveUserId)
    if (current.status === "error") return { success: false, error: LAYOUT_LOAD_ERROR }

    // Fase 2C: se outra aba mudou o MESMO widget depois que o modal
    // abriu (gravado ≠ esperado da tela e ≠ desejado), recusar em vez
    // de apagar a alteração dela. Vizinho alterado não bloqueia: a
    // escrita é pontual e a RPC confere o estado dentro da transação.
    const currentById = new Map(current.layout.map((item) => [item.widget_id, item]))
    for (const change of normalizedChanges) {
      const before = currentById.get(change.widget_id)
      if (!before) continue
      if (
        change.col_span !== undefined &&
        change.expected_col_span !== undefined &&
        before.col_span !== change.expected_col_span &&
        before.col_span !== change.col_span
      ) {
        return { success: false, error: LAYOUT_CONFLICT_ERROR }
      }
      if (
        change.visible !== undefined &&
        change.expected_visible !== undefined &&
        before.visible !== change.expected_visible &&
        before.visible !== change.visible
      ) {
        return { success: false, error: LAYOUT_CONFLICT_ERROR }
      }
    }

    const merged = applyWidgetLayoutChanges(current.layout, normalizedChanges)
    const changedRecords = merged
      .filter((item) => {
        if (!normalizedById.has(item.widget_id)) return false
        const before = currentById.get(item.widget_id)
        return !before || before.col_span !== item.col_span || before.visible !== item.visible
      })
      .map((item) => toLayoutRecord(effectiveUserId, item))
    // Servidor já estava no estado pedido: nada a gravar, vizinhos intactos.
    if (changedRecords.length === 0) {
      return { success: true, version: current.version }
    }

    const mergedRecords = merged.map((item) => toLayoutRecord(effectiveUserId, item))
    // Tabela ainda sem linhas (fonte profiles/padrão): gravar só o alvo
    // criaria um layout parcial na tabela, que a leitura prefere — os
    // vizinhos salvos em profiles sumiriam e voltariam ao padrão. A primeira
    // materialização grava o merged completo (com os valores atuais dos
    // vizinhos); com a tabela populada, só os widgets alterados.
    const recordsToUpsert = current.source === "table" ? changedRecords : mergedRecords

    const result = await persistDashboardLayout(supabase, effectiveUserId, {
      mode: "changes",
      records: recordsToUpsert,
      changes: normalizedChanges,
      order: [],
      seedProfilesLayout: mergedRecords,
      tableHadRows: current.source === "table",
      expectedTable: current.tableRows,
      expectedProfilesLayout: current.profilesLayout,
      checkProfilesLayout: current.source !== "table",
    })
    if (result.conflict) return { success: false, error: LAYOUT_CONFLICT_ERROR }
    if (!result.saved) {
      return { success: false, error: "Não foi possível salvar a personalização." }
    }
    return { success: true, version: dashboardLayoutVersion(merged) }
  } catch (err) {
    console.error("Erro em saveDashboardWidgetChangesAction:", err)
    return { success: false, error: "Erro interno ao salvar preferências." }
  }
}

export async function resetDashboardLayoutAction(): Promise<{
  success: boolean
  data: WidgetConfigItem[]
  error?: string
}> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "RESET_DASHBOARD_LAYOUT" })
    if (!effectiveUserId) {
      return { success: false, data: [], error: "Usuário não autenticado." }
    }

    // Fase 2C: reset também é dual-write — apagar só um destino faz o
    // outro ressuscitar o layout na próxima leitura, e ler-modificar-
    // gravar as preferences apagava preferência concorrente. A RPC faz
    // os dois na mesma transação (`preferences - 'dashboard_layout'`
    // preserva as outras chaves); sucesso exige os dois destinos.
    const { data, error } = await rpc(supabase)("reset_dashboard_layout_atomic", {
      p_user_id: effectiveUserId,
    })
    if (!error) {
      const result = (data ?? {}) as { table_deleted?: boolean; profiles_cleared?: boolean }
      if (result.table_deleted === true && result.profiles_cleared === true) {
        return { success: true, data: getDashboardLayoutConfig() }
      }
      return { success: false, data: [], error: "Não foi possível restaurar o layout." }
    }
    if (!isMissingDashboardLayoutFunctionError(error)) {
      console.error("Erro na RPC reset_dashboard_layout_atomic:", error)
      return { success: false, data: [], error: "Não foi possível restaurar o layout." }
    }

    // Legado pré-migration, com confirmação dos dois destinos.
    let tableDeleted = false
    const deleteRes = await supabase
      .from("user_dashboard_layouts")
      .delete()
      .eq("user_id", effectiveUserId)
      .select("widget_id")
    if (!deleteRes.error || isMissingDashboardLayoutTableError(deleteRes.error)) {
      tableDeleted = true
    }

    let profilesCleared = false
    const { data: profile, error: readError } = await supabase
      .from("profiles")
      .select("preferences")
      .eq("id", effectiveUserId)
      .maybeSingle()
    if (!readError && !profile) {
      profilesCleared = true
    } else if (!readError && profile) {
      const nextPrefs = removeDashboardLayoutPreference(profile.preferences)
      if (nextPrefs) {
        const { data: updated, error: updateError } = await supabase
          .from("profiles")
          .update({ preferences: nextPrefs })
          .eq("id", effectiveUserId)
          .select("id")
        profilesCleared = !updateError && (updated?.length ?? 0) > 0
      }
    }

    if (tableDeleted && profilesCleared) {
      return { success: true, data: getDashboardLayoutConfig() }
    }
    return { success: false, data: [], error: "Não foi possível restaurar o layout." }
  } catch (err) {
    console.error("Erro em resetDashboardLayoutAction:", err)
    return { success: false, data: [], error: "Erro ao redefinir layout." }
  }
}
