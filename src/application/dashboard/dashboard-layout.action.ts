"use server"

import { type WidgetConfigItem } from "@/domain/dashboard/dashboard.types"
import {
  applyWidgetLayoutChanges,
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

interface LoadedDashboardLayout {
  layout: WidgetConfigItem[]
  // De onde o layout veio. Importa ao salvar só o alvo: a leitura prefere a
  // tabela, então gravar um único widget numa tabela vazia criaria um layout
  // parcial que esconderia os vizinhos salvos em profiles (voltariam ao
  // padrão). Ver saveDashboardWidgetChangesAction.
  source: DashboardLayoutSource
}

async function loadDashboardLayout(
  supabase: SupabaseClient,
  effectiveUserId: string,
): Promise<LoadedDashboardLayout> {
  let loadedLayout: WidgetConfigItem[] = []
  let source: DashboardLayoutSource = "default"

  // 1. Tenta carregar de user_dashboard_layouts
  try {
    const { data, error } = await supabase
      .from("user_dashboard_layouts")
      .select("widget_id, position_order, col_span, row_span, visible")
      .eq("user_id", effectiveUserId)
      .order("position_order")

    if (!error && data && data.length > 0) {
      source = "table"
      loadedLayout = data.map((item) => ({
        widget_id: item.widget_id,
        position_order: item.position_order,
        col_span: (Math.min(3, Math.max(1, item.col_span || 1)) as 1 | 2 | 3),
        row_span: item.row_span || 1,
        visible: Boolean(item.visible),
      }))
    }
  } catch {
    // Ignora erro se a tabela não existir
  }

  // 2. Se não encontrou, tenta carregar de profiles.preferences.dashboard_layout
  if (loadedLayout.length === 0) {
    try {
      const { data: profile } = await supabase
        .from("profiles")
        .select("preferences")
        .eq("id", effectiveUserId)
        .maybeSingle()

      const prefs = profile?.preferences as Record<string, unknown> | null
      if (prefs && Array.isArray(prefs["dashboard_layout"]) && prefs["dashboard_layout"].length > 0) {
        source = "profiles"
        loadedLayout = (prefs["dashboard_layout"] as WidgetConfigItem[]).map((item, idx) => ({
          widget_id: item.widget_id,
          position_order: item.position_order ?? idx + 1,
          col_span: (Math.min(3, Math.max(1, item.col_span || 1)) as 1 | 2 | 3),
          row_span: item.row_span || 1,
          visible: Boolean(item.visible),
        }))
      }
    } catch {
      // Ignora
    }
  }

  // 3. Se ainda vazio, usa a configuração padrão
  if (loadedLayout.length === 0) {
    loadedLayout = getDashboardLayoutConfig()
  }

  // Garante que novos widgets criados no futuro estejam presentes na lista do usuário
  const existingIds = new Set(loadedLayout.map((w) => w.widget_id))
  getDashboardLayoutConfig().forEach((defaultW) => {
    if (!existingIds.has(defaultW.widget_id)) {
      loadedLayout.push({ ...defaultW, position_order: loadedLayout.length + 1 })
    }
  })

  return {
    layout: loadedLayout.sort((a, b) => a.position_order - b.position_order),
    source,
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

/**
 * Grava nos dois destinos históricos (tabela + profiles.preferences).
 * Conta como salvo só se o destino que a leitura vai usar confirmou: a
 * leitura prefere a tabela, então, se ela já tinha linhas e o upsert
 * falhou, um profiles salvo não seria lido — dizer "sucesso" faria o
 * próximo refresh reverter a tela (vizinhos inclusive) fingindo que salvou.
 * Nesse caso retorna false e o cliente faz rollback só do alvo.
 */
async function persistDashboardLayout(
  supabase: SupabaseClient,
  effectiveUserId: string,
  recordsToUpsert: LayoutRecord[],
  profilesLayout: LayoutRecord[],
  tableHadRows: boolean,
): Promise<boolean> {
  let tableSaved = false
  let profilesSaved = false

  // 1. Tenta salvar na tabela user_dashboard_layouts
  try {
    const { error } = await supabase
      .from("user_dashboard_layouts")
      .upsert(recordsToUpsert, { onConflict: "user_id,widget_id" })
    if (!error) tableSaved = true
  } catch {
    // Ignora se tabela não existir
  }

  // 2. Salva em profiles.preferences.dashboard_layout (no banco, sem inflar cookies)
  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("preferences")
      .eq("id", effectiveUserId)
      .maybeSingle()

    const currentPrefs = (profile?.preferences as Record<string, unknown>) || {}
    const { error } = await supabase
      .from("profiles")
      .update({
        preferences: {
          ...currentPrefs,
          dashboard_layout: profilesLayout,
        },
      })
      .eq("id", effectiveUserId)
    if (!error) profilesSaved = true
    else console.warn("Aviso ao salvar layout em profiles.preferences:", error)
  } catch (prefErr) {
    console.warn("Aviso ao salvar layout em profiles.preferences:", prefErr)
  }

  return tableSaved || (!tableHadRows && profilesSaved)
}

export async function getDashboardLayoutAction(): Promise<{
  success: boolean
  data: WidgetConfigItem[]
}> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { success: true, data: getDashboardLayoutConfig() }

    const { layout } = await loadDashboardLayout(supabase, effectiveUserId)
    return { success: true, data: layout }
  } catch (err) {
    console.error("Erro ao carregar layout do dashboard:", err)
    return { success: true, data: getDashboardLayoutConfig() }
  }
}

export async function saveDashboardLayoutAction(
  layoutItems: WidgetConfigItem[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "SAVE_DASHBOARD_LAYOUT" })
    if (!effectiveUserId) return { success: false, error: "Usuário não autenticado." }

    // Reordenar (arrastar/teclado) continua em lote e renumerando
    // position_order pela nova ordem — é o único caminho que muda ordem.
    // Redimensionar/ocultar usa saveDashboardWidgetChangesAction, que grava
    // só o alvo e não renumera nada.
    const recordsToUpsert = layoutItems.map((item, index) =>
      toLayoutRecord(effectiveUserId, item, index + 1),
    )

    let tableHadRows = false
    try {
      tableHadRows =
        (await loadDashboardLayout(supabase, effectiveUserId)).source === "table"
    } catch {
      // Sem saber a fonte, mantém o critério antigo (qualquer destino).
    }

    const saved = await persistDashboardLayout(
      supabase,
      effectiveUserId,
      recordsToUpsert,
      recordsToUpsert,
      tableHadRows,
    )
    if (!saved) {
      return { success: false, error: "Não foi possível salvar a personalização." }
    }
    return { success: true }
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
): Promise<{ success: boolean; error?: string }> {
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
      if (normalized.col_span !== undefined || normalized.visible !== undefined) {
        normalizedById.set(normalized.widget_id, normalized)
      }
    }
    const normalizedChanges = [...normalizedById.values()]
    if (normalizedChanges.length === 0) return { success: true }

    const current = await loadDashboardLayout(supabase, effectiveUserId)
    const merged = applyWidgetLayoutChanges(current.layout, normalizedChanges)

    const currentById = new Map(current.layout.map((item) => [item.widget_id, item]))
    const changedRecords = merged
      .filter((item) => {
        if (!normalizedById.has(item.widget_id)) return false
        const before = currentById.get(item.widget_id)
        return !before || before.col_span !== item.col_span || before.visible !== item.visible
      })
      .map((item) => toLayoutRecord(effectiveUserId, item))
    // Servidor já estava no estado pedido: nada a gravar, vizinhos intactos.
    if (changedRecords.length === 0) return { success: true }

    const mergedRecords = merged.map((item) => toLayoutRecord(effectiveUserId, item))
    // Tabela ainda sem linhas (fonte profiles/padrão): gravar só o alvo
    // criaria um layout parcial na tabela, que a leitura prefere — os
    // vizinhos salvos em profiles sumiriam e voltariam ao padrão. A primeira
    // materialização grava o merged completo (com os valores atuais dos
    // vizinhos); com a tabela populada, só os widgets alterados.
    const recordsToUpsert = current.source === "table" ? changedRecords : mergedRecords

    const saved = await persistDashboardLayout(
      supabase,
      effectiveUserId,
      recordsToUpsert,
      mergedRecords,
      current.source === "table",
    )
    if (!saved) {
      return { success: false, error: "Não foi possível salvar a personalização." }
    }
    return { success: true }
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
    if (effectiveUserId) {
      try {
        await supabase.from("user_dashboard_layouts").delete().eq("user_id", effectiveUserId)
      } catch {
        // Ignora se tabela não existir
      }
      try {
        const { data: profile } = await supabase
          .from("profiles")
          .select("preferences")
          .eq("id", effectiveUserId)
          .maybeSingle()

        const currentPrefs = (profile?.preferences as Record<string, unknown>) || {}
        delete currentPrefs["dashboard_layout"]
        await supabase
          .from("profiles")
          .update({
            preferences: currentPrefs,
          })
          .eq("id", effectiveUserId)
      } catch {
        // Ignora
      }
    }
    return { success: true, data: getDashboardLayoutConfig() }
  } catch (err) {
    console.error("Erro em resetDashboardLayoutAction:", err)
    return { success: false, data: getDashboardLayoutConfig(), error: "Erro ao redefinir layout." }
  }
}
