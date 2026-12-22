"use server"

import { revalidatePath } from "next/cache"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"

import { createClient } from "@/infrastructure/supabase/server"
import { getEffectiveUserId } from "@/application/admin/auth-guard"
import {
  computeWeeklyPlanAdherence,
  isSamePlanTarget,
  resolvePlanTargetInfo,
} from "@/application/study-plan/plan-card-scope"
import type { PlanStatus, PlanType } from "@/domain/study-plan/study-plan.types"
import { isMaintenanceMode } from "@/lib/maintenance"
import { startOfDayInSaoPauloMs } from "@/lib/sao-paulo"
import { getSaoPauloWeekRange, resolveWeekStartDay } from "@/lib/study-time-calculator"

export interface PlanDisciplineSummary {
  id: string
  name: string
  area: string | null
  weeklyMinutes: number
  itemsCount: number
}

export interface PlanCardData {
  id: string
  name: string
  description: string | null
  version: number
  planType: PlanType
  status: PlanStatus
  active: boolean
  generatedReason: string
  generatedAt: string
  startDate: string | null
  endDate: string | null
  totalMinutes: number
  disciplinesCount: number
  itemsCount: number
  disciplines: PlanDisciplineSummary[]
  // A1 — concurso do plano: nome dele (ou "Sem vínculo (plano legado)"),
  // nunca o nome do concurso ativo emprestado para plano de outro concurso.
  targetId: string | null
  targetExamName: string | null
  targetLabel: string
  /** Pode ser o plano vigente do concurso ativo (legado sem vínculo vale). */
  belongsToActiveTarget: boolean
  /** Plano de outro concurso: o selo "ativo" não o torna o plano atual. */
  isOtherTarget: boolean
  // A1 — aderência da SEMANA CORRENTE (ver plan-card-scope.ts): realizado
  // na semana ÷ carga semanal planejada, sem teto de 100%.
  weeklyTargetMinutes: number
  weeklyStudiedMinutes: number
  /** Compat: mesmo valor de weeklyStudiedMinutes (antes era acumulado). */
  studiedMinutes: number
  adherencePercentage: number | null
  // Histórico de versões do mesmo grupo
  versionsCount: number
  previousVersions: {
    id: string
    version: number
    generatedAt: string
    weeklyMinutes: number
    status: PlanStatus
  }[]
}

export async function listPlansAction(): Promise<{ data: PlanCardData[] | null; error: string | null }> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }

    // Busca todos os planos do usuário.
    // Usamos select com fallback gracioso para colunas que podem não existir antes da migration.
    const { data: rawPlans, error } = await supabase
      .from("study_plans")
      .select("*")
      .eq("user_id", effectiveUserId)
      .order("generated_at", { ascending: false })
      .order("id", { ascending: false })

    if (error) return { data: null, error: error.message }
    if (!rawPlans || rawPlans.length === 0) return { data: [], error: null }

    const rawTyped = rawPlans as Record<string, unknown>[]

    // A1 — aderência é da SEMANA CORRENTE (ver plan-card-scope.ts), então o
    // histórico lido é só o da semana (antes: todo o histórico, acumulado
    // desde a criação de cada plano e travado em 100%). A semana começa no
    // primeiro dia preferido do aluno, no fuso America/Sao_Paulo — a mesma
    // semana de Estatísticas/Mentor. Fase F.1 mantida: leitura paginada e
    // em paralelo; erro → sem histórico, como antes.
    const { data: profile } = await supabase
      .from("profiles")
      .select("week_start_day, preferences")
      .eq("id", effectiveUserId)
      .maybeSingle()
    const profilePrefs = profile?.preferences as Record<string, unknown> | null | undefined
    const weekStartDay = resolveWeekStartDay(
      profilePrefs?.["firstDayOfWeek"] ?? profilePrefs?.["primeiroDia"],
      typeof profile?.week_start_day === "number" ? profile.week_start_day : null,
    )
    const { mondayKey: weekStartKey } = getSaoPauloWeekRange(new Date(), weekStartDay)
    const weekStartIso = new Date(startOfDayInSaoPauloMs(weekStartKey)).toISOString()

    const [historyResult, { data: userTargets }] = await Promise.all([
      fetchAllRowsPaged<{ discipline_id: string; duration_minutes: number; started_at: string }>(
        (withCount) =>
          supabase
            .from("study_history")
            .select("discipline_id, duration_minutes, started_at", countOption(withCount))
            .eq("user_id", effectiveUserId)
            .not("duration_minutes", "is", null)
            .gte("started_at", weekStartIso),
        [
          { column: "started_at", ascending: true },
          { column: "id", ascending: true },
        ],
      ),
      // A1 — TODOS os concursos do aluno, para identificar a qual concurso
      // cada plano pertence. Antes só o ativo era lido e o nome dele era
      // emprestado para qualquer plano sem nome, inclusive de outro
      // concurso. Erro → sem nomes (rótulo honesto de não encontrado/
      // sem vínculo), nunca o nome do concurso errado.
      supabase
        .from("user_targets")
        .select("id, target_exam, is_active")
        .eq("user_id", effectiveUserId),
    ])

    const historyRows = historyResult.error ? [] : historyResult.data

    const targetNames = new Map<string, string>()
    let activeTargetId: string | null = null
    for (const target of userTargets ?? []) {
      const id = String(target.id)
      if (target.target_exam) targetNames.set(id, String(target.target_exam))
      if (target.is_active) activeTargetId = id
    }

    // 1. Processar cada plano individualmente
    const processedMap = new Map<string, PlanCardData>()

    // G1.8 — N+1 eliminado: antes, 1 query de itens POR plano (N versões =
    // N idas ao banco). Agora 1 única query com IN + agrupamento em memória.
    // Mesmas colunas, mesma agregação, mesma ordenação de exibição.
    const planIds = rawTyped.map((plan) => String(plan["id"]))
    const { data: allItems } = await supabase
      .from("study_plan_items")
      .select("id, study_plan_id, discipline_id, duration_minutes, disciplines ( id, name, area )")
      .in("study_plan_id", planIds)
      .order("id", { ascending: true })
    type CardItemRow = {
      id: string
      discipline_id: string
      duration_minutes: number
      disciplines: { id: string; name: string; area: string | null } | { id: string; name: string; area: string | null }[]
    }
    const itemsByPlan = new Map<string, CardItemRow[]>()
    for (const row of ((allItems ?? []) as unknown as (CardItemRow & { study_plan_id: string })[])) {
      const list = itemsByPlan.get(row.study_plan_id)
      if (list) list.push(row)
      else itemsByPlan.set(row.study_plan_id, [row])
    }

    for (const plan of rawTyped) {
      const planId = String(plan["id"])
      const version = Number(plan["version"]) || 1
      const active = Boolean(plan["active"])
      const generatedAt = String(plan["generated_at"] ?? plan["created_at"] ?? new Date().toISOString())
      const reason = String(plan["generated_reason"] ?? "")

      // Fallbacks graciosos para colunas novas
      const planTypeRaw = String(plan["plan_type"] ?? "")
      const planType: PlanType =
        planTypeRaw === "CICLO_ROTATIVO" || reason === "cycle_wizard"
          ? "CICLO_ROTATIVO"
          : "CRONOGRAMA_SEMANAL"

      let status: PlanStatus = "ARCHIVED"
      if (plan["status"]) {
        status = String(plan["status"]) as PlanStatus
      } else if (active) {
        status = "ACTIVE"
      }

      // A1 — concurso DESTE plano (legado sem vínculo continua valendo
      // para o concurso ativo; plano de outro concurso é identificado
      // como tal, nunca apresentado como o vigente do concurso atual).
      const planTargetId = typeof plan["target_id"] === "string" ? plan["target_id"] : null
      const targetInfo = resolvePlanTargetInfo(planTargetId, activeTargetId, targetNames)

      // Nome do plano: sem nome gravado, usa o concurso DO PLANO — antes
      // usava o concurso ativo para todos, vestindo plano de outro
      // concurso com o nome do atual.
      let name = String(plan["name"] ?? "").trim()
      if (!name) {
        name = `${targetInfo.targetExamName ?? "Plano de Estudos"} — v${version}`
      }

      const description = plan["description"] ? String(plan["description"]) : null
      const startDate = plan["start_date"] ? String(plan["start_date"]) : null
      const endDate = plan["end_date"] ? String(plan["end_date"]) : null

      // Itens do plano (lote único buscado antes do loop — sem N+1).
      const itemRows = itemsByPlan.get(planId) ?? []

      const byDiscipline = new Map<string, PlanDisciplineSummary>()
      let itemMinutes = 0

      for (const row of itemRows) {
        const disc = Array.isArray(row.disciplines) ? row.disciplines[0] : row.disciplines
        itemMinutes += row.duration_minutes
        const current = byDiscipline.get(row.discipline_id)
        if (current) {
          current.weeklyMinutes += row.duration_minutes
          current.itemsCount += 1
        } else {
          byDiscipline.set(row.discipline_id, {
            id: row.discipline_id,
            name: disc?.name ?? "Disciplina",
            area: disc?.area ?? null,
            weeklyMinutes: row.duration_minutes,
            itemsCount: 1,
          })
        }
      }

      // A1 — aderência da semana corrente, sem teto (definição completa
      // em plan-card-scope.ts). Antes: acumulado desde a criação do plano
      // ÷ carga semanal, travado em 100% — "100% cumprido" para sempre,
      // mesmo sem estudar na semana, ao lado dos 122% da meta semanal de
      // Estatísticas.
      const adherence = computeWeeklyPlanAdherence({
        weeklyTargetMinutes: itemMinutes,
        history: historyRows,
        weekStartDay,
      })

      processedMap.set(planId, {
        id: planId,
        name,
        description,
        version,
        planType,
        status,
        active,
        generatedReason: reason,
        generatedAt,
        startDate,
        endDate,
        totalMinutes: itemMinutes,
        disciplinesCount: byDiscipline.size,
        itemsCount: itemRows.length,
        disciplines: [...byDiscipline.values()].sort((a, b) => b.weeklyMinutes - a.weeklyMinutes),
        targetId: targetInfo.targetId,
        targetExamName: targetInfo.targetExamName,
        targetLabel: targetInfo.targetLabel,
        belongsToActiveTarget: targetInfo.belongsToActiveTarget,
        isOtherTarget: targetInfo.isOtherTarget,
        weeklyTargetMinutes: adherence.weeklyTargetMinutes,
        weeklyStudiedMinutes: adherence.weeklyStudiedMinutes,
        studiedMinutes: adherence.weeklyStudiedMinutes,
        adherencePercentage: adherence.adherencePercentage,
        versionsCount: 1,
        previousVersions: [],
      })
    }

    const allCards = [...processedMap.values()]

    // 2. Agrupar por versão (versões técnicas do mesmo plano ficam agrupadas na lista de versões)
    // O plano ativo (ou o mais recente de um grupo) é a "cabeça" do grupo.
    const groupedCards: PlanCardData[] = []
    const seenGroupHead = new Set<string>()

    // Ordenação de exibição: 1º ATIVO, 2º PAUSADO, 3º mais recentes
    const sortedAll = [...allCards].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1
      if (a.status !== b.status) {
        if (a.status === "ACTIVE") return -1
        if (b.status === "ACTIVE") return 1
        if (a.status === "PAUSED") return -1
        if (b.status === "PAUSED") return 1
      }
      return new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()
    })

    // Agrupamento de versões: o plano ativo atrai só as versões inativas
    // anteriores DO MESMO CONCURSO. A1: antes ele atraía TODOS os planos
    // (e escondia da lista qualquer um com "v" no nome), então plano de
    // outro concurso sumia dentro das "versões" do ativo. Plano de outro
    // concurso — ou legado, se o ativo tem vínculo — aparece na lista com
    // o concurso dele identificado.
    const activeHead = sortedAll.find((p) => p.active)
    if (activeHead) {
      seenGroupHead.add(activeHead.id)
      const previous = sortedAll.filter(
        (p) => p.id !== activeHead.id && isSamePlanTarget(p.targetId, activeHead.targetId),
      )
      const previousIds = new Set(previous.map((p) => p.id))
      activeHead.versionsCount = previous.length + 1
      activeHead.previousVersions = previous.map((p) => ({
        id: p.id,
        version: p.version,
        generatedAt: p.generatedAt,
        weeklyMinutes: p.totalMinutes,
        status: p.status,
      }))
      groupedCards.push(activeHead)

      for (const p of sortedAll) {
        if (p.id === activeHead.id || previousIds.has(p.id)) continue
        groupedCards.push(p)
        seenGroupHead.add(p.id)
      }
    } else {
      // Se não há plano ativo, o mais recente do topo é a cabeça
      for (const p of sortedAll) {
        if (!seenGroupHead.has(p.id)) {
          groupedCards.push(p)
          seenGroupHead.add(p.id)
        }
      }
    }

    return { data: groupedCards.length > 0 ? groupedCards : sortedAll, error: null }
  } catch (err) {
    return { data: null, error: (err as { message?: string }).message ?? "Erro ao listar planos" }
  }
}

/**
 * A0 item 1 — plano ativo único (índice parcial uq_study_plans_single_active):
 * arquiva o plano ativo anterior ANTES de ativar o novo. A ordem antiga
 * (ativar o alvo e só depois desativar os demais) viola o índice único
 * sempre que já existe um plano ativo: a primeira escrita recebe 23505 e
 * trocar de plano quebra. Sem transação via REST, a ordem segura é:
 *   1. conferir que o alvo existe (alvo inválido não muda nada — preserva
 *      a garantia do G1.15 de nunca deixar o usuário com zero ativos por
 *      causa de um id errado);
 *   2. arquivar o(s) outro(s) plano(s) ativo(s);
 *   3. só então ativar o alvo; se esta escrita falhar, restaurar o
 *      anterior (best-effort) para não deixar zero planos ativos.
 * Planos PAUSED/ARCHIVED não são tocados: só o anterior ATIVO é arquivado.
 * Corrida entre abas: o índice único faz o perdedor receber 23505 honesto
 * (e a restauração dele também é barrada pelo índice, sem corromper o
 * vencedor). A geração via RPC faz o mesmo archive-first dentro da
 * transação (migration 20261222_a0_single_active_plan_archive_first.sql).
 */
async function activatePlanArchiveFirst(
  supabase: Awaited<ReturnType<typeof createClient>>,
  effectiveUserId: string,
  planId: string,
  options: { clearPausedAt?: boolean } = {},
): Promise<{ success: boolean; error?: string }> {
  // 1. Alvo precisa existir antes de arquivar qualquer coisa.
  const { data: target, error: targetError } = await supabase
    .from("study_plans")
    .select("id")
    .eq("id", planId)
    .eq("user_id", effectiveUserId)
    .maybeSingle()
  if (targetError) return { success: false, error: targetError.message }
  if (!target) return { success: false, error: "Plano não encontrado." }

  const { data: previousActive, error: previousError } = await supabase
    .from("study_plans")
    .select("id")
    .eq("user_id", effectiveUserId)
    .eq("active", true)
    .neq("id", planId)
  if (previousError) return { success: false, error: previousError.message }
  const previousActiveIds = (previousActive ?? []).map((row: { id: string }) => row.id)

  // 2. Arquiva o anterior ativo ANTES de ativar o novo (ordem A0).
  const { error: archiveError } = await supabase
    .from("study_plans")
    .update({ active: false, status: "ARCHIVED", archived_at: new Date().toISOString() })
    .eq("user_id", effectiveUserId)
    .eq("active", true)
    .neq("id", planId)
  if (archiveError) return { success: false, error: archiveError.message }

  // 3. Só agora ativa o alvo — nenhum outro ACTIVE existe neste instante.
  const { data: activated, error } = await supabase
    .from("study_plans")
    .update({
      active: true,
      status: "ACTIVE",
      archived_at: null,
      ...(options.clearPausedAt ? { paused_at: null } : {}),
    })
    .eq("id", planId)
    .eq("user_id", effectiveUserId)
    .select("id")
    .maybeSingle()

  if (error || !activated) {
    // Compensação: devolve o anterior para não deixar zero planos ativos.
    if (previousActiveIds.length > 0) {
      await supabase
        .from("study_plans")
        .update({ active: true, status: "ACTIVE", archived_at: null })
        .eq("user_id", effectiveUserId)
        .in("id", previousActiveIds)
    }
    return { success: false, error: error?.message ?? "Plano não encontrado." }
  }

  return { success: true }
}

/**
 * Ativa um plano específico e desativa os demais.
 */
export async function activatePlanAction(planId: string): Promise<{ success: boolean; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "ACTIVATE_PLAN", resource: planId })
    if (!effectiveUserId) return { success: false, error: "Usuário não autenticado." }

    // A0 item 1 — arquiva o anterior ANTES de ativar o alvo (ver
    // activatePlanArchiveFirst). A ordem do G1.15 (ativar primeiro)
    // quebrava com o índice uq_study_plans_single_active quando já havia
    // um plano ativo; a garantia dele (alvo inválido não muda nada) é
    // preservada pela conferência prévia dentro do helper.
    const activation = await activatePlanArchiveFirst(supabase, effectiveUserId, planId)
    if (!activation.success) return activation

    // BUG CORRIGIDO (QA 2026-09): esta mutacao muda qual plano esta ativo,
    // exatamente como generateStudyPlanAction (que ja revalida estas 4
    // rotas ao criar um plano) - mas as acoes de ciclo de vida do plano
    // (ativar/pausar/retomar/excluir) nunca revalidavam nada. /planos ficava
    // correto so porque a propria tela recarrega via loadPlans() apos cada
    // acao, mas /dashboard, /planejamento e /study-plan podiam continuar
    // servindo o plano ativo antigo pelo cache de rota do Next ate expirar
    // por conta propria.
    revalidatePath("/planejamento")
    revalidatePath("/study-plan")
    revalidatePath("/dashboard")
    revalidatePath("/planos")

    return { success: true }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro ao ativar plano" }
  }
}

/**
 * Alterna entre Pausado e Ativo.
 */
export async function togglePausePlanAction(planId: string, currentStatus: PlanStatus): Promise<{ success: boolean; newStatus?: PlanStatus; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "TOGGLE_PAUSE_PLAN", resource: planId })
    if (!effectiveUserId) return { success: false, error: "Usuário não autenticado." }

    const nextStatus: PlanStatus = currentStatus === "PAUSED" ? "ACTIVE" : "PAUSED"
    const isActive = nextStatus === "ACTIVE"

    // A0 item 1 — retomar segue a mesma ordem de activatePlanAction:
    // arquiva o anterior ativo ANTES de reativar o alvo (a ordem antiga
    // violava uq_study_plans_single_active com um plano já ativo).
    if (isActive) {
      const activation = await activatePlanArchiveFirst(supabase, effectiveUserId, planId, {
        clearPausedAt: true,
      })
      if (!activation.success)
        return { success: false, error: activation.error ?? "Erro ao retomar plano." }
    } else {
      const { error } = await supabase
        .from("study_plans")
        .update({
          active: false,
          status: nextStatus,
          paused_at: new Date().toISOString(),
        })
        .eq("id", planId)
        .eq("user_id", effectiveUserId)

      if (error) return { success: false, error: error.message }
    }

    // BUG CORRIGIDO (QA 2026-09): esta mutacao muda qual plano esta ativo,
    // exatamente como generateStudyPlanAction (que ja revalida estas 4
    // rotas ao criar um plano) - mas as acoes de ciclo de vida do plano
    // (ativar/pausar/retomar/excluir) nunca revalidavam nada. /planos ficava
    // correto so porque a propria tela recarrega via loadPlans() apos cada
    // acao, mas /dashboard, /planejamento e /study-plan podiam continuar
    // servindo o plano ativo antigo pelo cache de rota do Next ate expirar
    // por conta propria.
    revalidatePath("/planejamento")
    revalidatePath("/study-plan")
    revalidatePath("/dashboard")
    revalidatePath("/planos")

    return { success: true, newStatus: nextStatus }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro ao pausar/retomar plano" }
  }
}

/**
 * Duplica a estrutura de um plano para ser reutilizada ou modificada.
 */
export async function duplicatePlanAction(planId: string, newName?: string): Promise<{ success: boolean; planId?: string; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "DUPLICATE_PLAN", resource: planId })
    if (!effectiveUserId) return { success: false, error: "Usuário não autenticado." }

    // 1. Buscar plano original
    const { data: original, error: origError } = await supabase
      .from("study_plans")
      .select("*")
      .eq("id", planId)
      .eq("user_id", effectiveUserId)
      .single()

    if (origError || !original) return { success: false, error: "Plano original não encontrado." }

    // 2. Buscar itens do plano original
    const { data: origItems, error: itemsError } = await supabase
      .from("study_plan_items")
      .select("*")
      .eq("study_plan_id", planId)

    if (itemsError || !origItems) return { success: false, error: "Itens do plano original não encontrados." }

    // 3. Contar planos para nova versão
    const { count } = await supabase.from("study_plans").select("*", { count: "exact", head: true }).eq("user_id", effectiveUserId)
    const newVersion = (count ?? 0) + 1

    const sourceName = original["name"] ? String(original["name"]) : `Plano v${original["version"]}`
    const finalName = newName?.trim() || `${sourceName} (Cópia)`

    // 4. Inserir novo plano duplicado INATIVO (A0: duplicar não ativa —
    // nasce ARCHIVED, então não viola uq_study_plans_single_active nem
    // exige arquivar o anterior; ativar a cópia depois passa por
    // activatePlanAction, que arquiva o anterior antes).
    // A1: a cópia herda o concurso do original (target_id) — antes nascia
    // órfã, sem vínculo, e passava a valer para qualquer concurso como
    // legado. Tipo e carga semanal também são copiados: duplicar é a
    // mesma estratégia, não um cronograma semanal genérico.
    const duplicateInsert = {
      user_id: effectiveUserId,
      target_id: typeof original["target_id"] === "string" ? original["target_id"] : null,
      version: newVersion,
      name: finalName,
      description: typeof original["description"] === "string" ? original["description"] : null,
      plan_type:
        original["plan_type"] === "CICLO_ROTATIVO" ? "CICLO_ROTATIVO" : "CRONOGRAMA_SEMANAL",
      weekly_minutes:
        typeof original["weekly_minutes"] === "number" ? original["weekly_minutes"] : null,
      generated_reason: "duplicate",
      active: false,
      status: "ARCHIVED",
      parent_plan_id: original.id,
    }
    let { data: newPlan, error: insertError } = await supabase
      .from("study_plans")
      .insert(duplicateInsert)
      .select("id")
      .single()
    if (insertError && /target_id/.test(insertError.message)) {
      // Banco ainda sem a coluna do P0: repete sem o vínculo (legado),
      // mesmo fallback de createCycleStudyPlan.
      const { target_id: _omitTargetId, ...withoutTarget } = duplicateInsert
      void _omitTargetId
      ;({ data: newPlan, error: insertError } = await supabase
        .from("study_plans")
        .insert(withoutTarget)
        .select("id")
        .single())
    }

    if (insertError || !newPlan) return { success: false, error: insertError?.message ?? "Erro ao duplicar plano." }

    // 5. Inserir os itens clonados
    const newItems = origItems.map((item) => ({
      study_plan_id: newPlan.id,
      discipline_id: item.discipline_id,
      day_of_week: item.day_of_week,
      duration_minutes: item.duration_minutes,
      priority: item.priority,
      priority_score: item.priority_score,
      recommended_sessions: item.recommended_sessions,
    }))

    const { error: copyItemsError } = await supabase.from("study_plan_items").insert(newItems)
    if (copyItemsError) return { success: false, error: copyItemsError.message }

    return { success: true, planId: newPlan.id }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro ao duplicar plano" }
  }
}

/**
 * Exclui um plano de estudos (NÃO apaga sessões nem histórico).
 */
export async function deletePlanAction(planId: string): Promise<{ success: boolean; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "DELETE_PLAN", resource: planId })
    if (!effectiveUserId) return { success: false, error: "Usuário não autenticado." }

    // CASCADE exclui automaticamente os study_plan_items (via FK)
    const { error } = await supabase.from("study_plans").delete().eq("id", planId).eq("user_id", effectiveUserId)
    if (error) return { success: false, error: error.message }

    // BUG CORRIGIDO (QA 2026-09): esta mutacao muda qual plano esta ativo,
    // exatamente como generateStudyPlanAction (que ja revalida estas 4
    // rotas ao criar um plano) - mas as acoes de ciclo de vida do plano
    // (ativar/pausar/retomar/excluir) nunca revalidavam nada. /planos ficava
    // correto so porque a propria tela recarrega via loadPlans() apos cada
    // acao, mas /dashboard, /planejamento e /study-plan podiam continuar
    // servindo o plano ativo antigo pelo cache de rota do Next ate expirar
    // por conta propria.
    revalidatePath("/planejamento")
    revalidatePath("/study-plan")
    revalidatePath("/dashboard")
    revalidatePath("/planos")

    return { success: true }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro ao excluir plano" }
  }
}
