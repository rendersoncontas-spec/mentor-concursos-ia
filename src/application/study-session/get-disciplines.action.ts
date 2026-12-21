"use server"

import * as Sentry from "@sentry/nextjs"
import { type SupabaseClient } from "@supabase/supabase-js"

import { createClient } from "@/infrastructure/supabase/server"
import { buildCycleOverview } from "@/application/study-cycle/cycle-progress.service"
import { fetchAllCycleSessions } from "@/application/study-cycle/cycle-sessions.reader"
import type {
  StudyCycle,
  StudyCycleItemWithDetails,
  StudyCycleSession,
} from "@/domain/study-cycle/study-cycle.types"
import { hideCatalogAliases, loadCatalogAliasIds } from "@/application/disciplines/discipline-aliases"

export type DisciplineOption = {
  id: string
  name: string
  area: string | null
  color_hex?: string | null
  fromPlan: boolean
}

type RawPlanItem = {
  id: string
  discipline_id: string
  day_of_week: number
  duration_minutes: number
  priority: number | null
  priority_score: number | null
  created_at: string
  disciplines:
    | {
        id: string
        name: string
        area: string | null
        color_hex: string | null
      }
    | {
        id: string
        name: string
        area: string | null
        color_hex: string | null
      }[]
    | null
}

/**
 * Função de serviço pura para buscar disciplinas pertencentes ao planejamento ATIVO do usuário.
 *
 * Regras:
 * - Apenas o plano com `user_id = userId` e `active = true` (mais recente).
 * - Retorna exclusivamente as disciplinas vinculadas aos itens (`study_plan_items`) desse plano.
 * - Preserva a ordem de prioridade / sequência do planejamento.
 * - NÃO utiliza histórico de sessões, importações avulsas, planos arquivados ou user_disciplines genérico.
 * - Deduplica por `discipline_id`.
 */
export async function fetchActivePlanDisciplines(
  supabase: SupabaseClient,
  userId: string,
): Promise<{
  hasActivePlan: boolean
  planId: string | null
  planName: string | null
  disciplines: DisciplineOption[]
}> {
  try {
    // 1. Buscar o planejamento ativo atual do usuário
    const { data: activePlan, error: planError } = await supabase
      .from("study_plans")
      .select("id, name, version, plan_type, active, status")
      .eq("user_id", userId)
      .eq("active", true)
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (planError) {
      console.error("[fetchActivePlanDisciplines] Erro ao buscar plano ativo:", planError)
      Sentry.captureException(planError, {
        tags: { feature: "discipline-selector" },
        extra: { userId },
      })
      throw new Error(`Erro ao buscar plano ativo: ${planError.message}`)
    }

    if (!activePlan) {
      return { hasActivePlan: false, planId: null, planName: null, disciplines: [] }
    }

    // 2. Buscar itens do plano ativo vinculados a disciplinas reais
    const { data: planItems, error: itemsError } = await supabase
      .from("study_plan_items")
      .select(
        `
        id,
        discipline_id,
        day_of_week,
        duration_minutes,
        priority,
        priority_score,
        created_at,
        disciplines:disciplines (
          id,
          name,
          area,
          color_hex
        )
      `,
      )
      .eq("study_plan_id", activePlan.id)
      .order("day_of_week", { ascending: true })
      .order("priority", { ascending: true })
      .order("created_at", { ascending: true })

    if (itemsError) {
      console.error("[fetchActivePlanDisciplines] Erro ao buscar itens do plano ativo:", itemsError)
      Sentry.captureException(itemsError, {
        tags: { feature: "discipline-selector" },
        extra: { planId: activePlan.id, userId },
      })
      throw new Error(`Erro ao buscar itens do plano ativo: ${itemsError.message}`)
    }

    const rawList = (planItems ?? []) as unknown as RawPlanItem[]

    // 3. Deduplicar por discipline_id e preservar ranking/ordem do planejamento ativo
    const disciplineMap = new Map<
      string,
      {
        disc: DisciplineOption
        priorityScore: number
        firstOrderIndex: number
      }
    >()

    let orderCounter = 0
    for (const item of rawList) {
      const discData = Array.isArray(item.disciplines) ? item.disciplines[0] : item.disciplines
      if (!discData || !discData.id) continue

      const discId = discData.id
      const score =
        typeof item.priority_score === "number"
          ? item.priority_score
          : Number(item.priority_score) || 0

      if (!disciplineMap.has(discId)) {
        disciplineMap.set(discId, {
          disc: {
            id: discData.id,
            name: discData.name,
            area: discData.area ?? null,
            color_hex: discData.color_hex ?? null,
            fromPlan: true,
          },
          priorityScore: score,
          firstOrderIndex: orderCounter++,
        })
      } else {
        const existing = disciplineMap.get(discId)
        if (existing && score > existing.priorityScore) {
          existing.priorityScore = score
        }
      }
    }

    const planDisciplines = Array.from(disciplineMap.values())
      .map((entry) => entry.disc)
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }))

    return {
      hasActivePlan: true,
      planId: activePlan.id,
      planName: activePlan.name,
      disciplines: planDisciplines,
    }
  } catch (error: unknown) {
    console.error("[fetchActivePlanDisciplines] Exceção:", error)
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      tags: { feature: "discipline-selector" },
    })
    throw error instanceof Error ? error : new Error(String(error))
  }
}

import { getEffectiveUserId } from "@/application/admin/auth-guard"

/**
 * Server Action para buscar as disciplinas do plano ativo do usuário autenticado.
 */
export async function getActivePlanDisciplines(): Promise<{
  hasActivePlan: boolean
  planId: string | null
  planName: string | null
  disciplines: DisciplineOption[]
  error: string | null
}> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)

    if (!effectiveUserId) {
      return { hasActivePlan: false, planId: null, planName: null, disciplines: [], error: null }
    }

    const result = await fetchActivePlanDisciplines(supabase, effectiveUserId)
    return { ...result, error: null }
  } catch (error: unknown) {
    console.error("[getActivePlanDisciplines] Exceção:", error)
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      tags: { feature: "discipline-selector" },
    })
    return {
      hasActivePlan: false,
      planId: null,
      planName: null,
      disciplines: [],
      error: error instanceof Error ? error.message : "Erro ao carregar disciplinas do plano.",
    }
  }
}

/**
 * Server Action para buscar disciplinas para o autocomplete do modal de estudo.
 * Retorna:
 * - hasActivePlan: booleano indicando se o usuário possui planejamento ativo
 * - planDisciplines: disciplinas do plano ativo do usuário (ordenadas por prioridade/ordem do plano)
 * - allDisciplines: catálogo global completo de disciplinas do banco
 */
export async function getDisciplinesForAutocomplete(): Promise<{
  hasActivePlan: boolean
  planDisciplines: DisciplineOption[]
  allDisciplines: DisciplineOption[]
  error: string | null
}> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)

    if (!effectiveUserId) {
      return { hasActivePlan: false, planDisciplines: [], allDisciplines: [], error: null }
    }

    // Fase F (performance): as duas leituras são independentes — rodam em
    // paralelo (antes: plano ativo → catálogo, em sequência).
    const [planResult, { data: allDiscs, error: allDiscsError }, aliasIds] = await Promise.all([
      // 1. Disciplinas do plano ativo via service puro
      fetchActivePlanDisciplines(supabase, effectiveUserId),
      // 2. Todas as disciplinas globais do catálogo do banco
      supabase
        .from("disciplines")
        .select("id, name, area, color_hex")
        .order("name", { ascending: true })
        .limit(300),
      // 3. G2.14: aliases comprovados (saem do catálogo de escolha)
      loadCatalogAliasIds(supabase),
    ])

    if (allDiscsError) {
      console.error(
        "[getDisciplinesForAutocomplete] Erro ao buscar catálogo de disciplinas:",
        allDiscsError,
      )
      Sentry.captureException(allDiscsError, {
        tags: { feature: "discipline-selector" },
      })
      throw new Error(`Erro ao buscar catálogo de disciplinas: ${allDiscsError.message}`)
    }

    // G2.14: alias some do catálogo de escolha, exceto se estiver no plano.
    const allDisciplines: DisciplineOption[] = hideCatalogAliases(
      allDiscs || [],
      aliasIds,
      planResult.disciplines.map((d) => d.id),
    ).map((d) => ({
      id: d.id,
      name: d.name,
      area: d.area ?? null,
      color_hex: d.color_hex ?? null,
      fromPlan: false,
    }))

    return {
      hasActivePlan: planResult.hasActivePlan,
      planDisciplines: planResult.disciplines,
      allDisciplines,
      error: null,
    }
  } catch (error: unknown) {
    console.error("[getDisciplinesForAutocomplete] Exceção:", error)
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      tags: { feature: "discipline-selector" },
    })
    return {
      hasActivePlan: false,
      planDisciplines: [],
      allDisciplines: [],
      error: error instanceof Error ? error.message : "Erro ao carregar disciplinas.",
    }
  }
}

export type DisciplineSuggestion = {
  id: string
  name: string
  area: string | null
  color_hex?: string | null | undefined
  from: "PLAN" | "CYCLE" | "HISTORY"
  metadata?: {
    plannedMinutes?: number | undefined
    studiedMinutes?: number | undefined
    difficulty?: string | undefined
    isCurrentInCycle?: boolean | undefined
    isNextInCycle?: boolean | undefined
    lastSessionAt?: string | undefined
  }
}

export type StudyCenterData = {
  hasActivePlan: boolean
  planDisciplines: DisciplineOption[]
  allDisciplines: DisciplineOption[]
  suggestionsSource: "PLAN" | "CYCLE" | "HISTORY" | "NONE"
  suggestions: DisciplineSuggestion[]
  error: string | null
}

/**
 * Server Action ÚNICA para o Centro Inteligente de Estudos.
 *
 * Substitui a chamada dupla de getDisciplinesForAutocomplete + getStudyDisciplineSuggestions
 * por uma única chamada com:
 *   - 1 Supabase client (não 2)
 *   - 1 auth check (não 2)
 *   - Queries independentes em paralelo (não sequenciais)
 *   - Sem duplicação de fetchActivePlanDisciplines
 *
 * Fluxo otimizado:
 *   1. Auth (1×)
 *   2. Paralelo: [plano + disciplinas_globais]  ← 2 queries simultâneas
 *   3. Se tem plano → sugestões = plano (sem query extra)
 *   4. Se não tem plano → paralelo: [ciclo, histórico]  ← 2 queries simultâneas
 *   5. Retorna tudo junto
 *
 * Total: 3-4 queries (vs 6-8 antes).
 */
export async function getStudyCenterData(): Promise<StudyCenterData> {
  const t0 = Date.now()
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)

    if (!effectiveUserId) {
      return {
        hasActivePlan: false,
        planDisciplines: [],
        allDisciplines: [],
        suggestionsSource: "NONE",
        suggestions: [],
        error: null,
      }
    }

    // FASE 1: Paralelo — plano ativo + catálogo global (2 queries simultâneas)
    const [planResult, allDiscsResult, aliasIds] = await Promise.all([
      fetchActivePlanDisciplines(supabase, effectiveUserId),
      supabase
        .from("disciplines")
        .select("id, name, area, color_hex")
        .order("name", { ascending: true })
        .limit(300),
      loadCatalogAliasIds(supabase),
    ])

    if (allDiscsResult.error) {
      console.error(
        "[getStudyCenterData] Erro ao buscar catálogo de disciplinas:",
        allDiscsResult.error,
      )
      Sentry.captureException(allDiscsResult.error, {
        tags: { feature: "study-center-data" },
      })
      throw new Error(`Erro ao buscar catálogo de disciplinas: ${allDiscsResult.error.message}`)
    }

    // G2.14: alias some do catálogo de escolha, exceto se estiver no plano.
    const allDisciplines: DisciplineOption[] = hideCatalogAliases(
      allDiscsResult.data || [],
      aliasIds,
      planResult.disciplines.map((d) => d.id),
    ).map((d) => ({
      id: d.id,
      name: d.name,
      area: d.area ?? null,
      color_hex: d.color_hex ?? null,
      fromPlan: false,
    }))

    // FASE 2: Se tem plano ativo com disciplinas → sugestões = plano (zero queries extras)
    if (planResult.hasActivePlan && planResult.disciplines.length > 0) {
      console.log(
        `[getStudyCenterData] ${Date.now() - t0}ms — plano ativo, ${planResult.disciplines.length} sugestões`,
      )
      return {
        hasActivePlan: true,
        planDisciplines: planResult.disciplines,
        allDisciplines,
        suggestionsSource: "PLAN",
        suggestions: planResult.disciplines.map((d) => ({
          id: d.id,
          name: d.name,
          area: d.area,
          color_hex: d.color_hex,
          from: "PLAN" as const,
        })),
        error: null,
      }
    }

    // FASE 3: Sem plano — buscar ciclo e histórico em paralelo (2 queries simultâneas)
    const [cycleSuggestions, historySuggestions] = await Promise.all([
      fetchCycleDisciplines(supabase, effectiveUserId),
      fetchHistoryDisciplines(supabase, effectiveUserId),
    ])

    let suggestionsSource: "PLAN" | "CYCLE" | "HISTORY" | "NONE" = "NONE"
    let suggestions: DisciplineSuggestion[] = []

    if (cycleSuggestions.length > 0) {
      suggestionsSource = "CYCLE"
      suggestions = cycleSuggestions
    } else if (historySuggestions.length > 0) {
      suggestionsSource = "HISTORY"
      suggestions = historySuggestions
    }

    console.log(
      `[getStudyCenterData] ${Date.now() - t0}ms — ${suggestionsSource}, ${allDisciplines.length} disciplinas`,
    )

    return {
      hasActivePlan: planResult.hasActivePlan,
      planDisciplines: planResult.disciplines,
      allDisciplines,
      suggestionsSource,
      suggestions,
      error: null,
    }
  } catch (error: unknown) {
    console.error("[getStudyCenterData] Exceção:", error)
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      tags: { feature: "study-center-data" },
    })
    return {
      hasActivePlan: false,
      planDisciplines: [],
      allDisciplines: [],
      suggestionsSource: "NONE",
      suggestions: [],
      error: error instanceof Error ? error.message : "Erro ao carregar dados de estudo.",
    }
  }
}

/**
 * Busca disciplinas do ciclo ativo (todas as matérias, reordenadas com a atual primeiro).
 * Função interna — reutiliza lógica de get-study-discipline-suggestions.action.ts
 * mas SEM criar novo Supabase client nem nova auth.
 */
async function fetchCycleDisciplines(
  supabase: SupabaseClient,
  userId: string,
): Promise<DisciplineSuggestion[]> {
  const { data: cycle, error: cycleError } = await supabase
    .from("study_cycles")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "ACTIVE")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  if (cycleError) {
    console.error("[fetchCycleDisciplines] Erro ao buscar ciclo ativo:", cycleError.message)
    throw new Error(`Erro ao buscar ciclo ativo: ${cycleError.message}`)
  }
  if (!cycle) return []

  const { data: items, error: itemsError } = await supabase
    .from("study_cycle_items")
    .select("*, discipline:disciplines(id, name, area, color_hex)")
    .eq("cycle_id", cycle.id)
    .order("order", { ascending: true })

  if (itemsError) {
    console.error("[fetchCycleDisciplines] Erro ao buscar itens do ciclo:", itemsError.message)
    throw new Error(`Erro ao buscar itens do ciclo: ${itemsError.message}`)
  }
  if (!items || items.length === 0) return []

  // G1.8: sessions e skips só dependem de cycle.id — em paralelo.
  const [{ data: sessions }, { data: skipRows, error: skipsError }] = await Promise.all([
    fetchAllCycleSessions(supabase, { cycleId: cycle.id }),
    supabase
      .from("study_cycle_item_skips")
      .select("cycle_item_id")
      .eq("cycle_id", cycle.id)
      .eq("round_number", cycle.current_round || 1),
  ])

  if (skipsError) {
    console.error("[fetchCycleDisciplines] Erro ao buscar pulos do ciclo:", skipsError.message)
    throw new Error(`Erro ao buscar pulos do ciclo: ${skipsError.message}`)
  }

  const overview = buildCycleOverview(
    cycle as unknown as StudyCycle,
    items as unknown as StudyCycleItemWithDetails[],
    (sessions || []) as unknown as StudyCycleSession[],
    new Set((skipRows || []).map((row) => row.cycle_item_id as string)),
  )

  if (!overview.items || overview.items.length === 0) return []

  const currentItem = overview.currentItem
  const currentIndex = currentItem
    ? overview.items.findIndex((it) => it.itemId === currentItem.itemId)
    : 0

  const orderedItems =
    currentIndex >= 0
      ? [
          ...overview.items.slice(currentIndex),
          ...overview.items.slice(0, currentIndex),
        ]
      : overview.items

  const seen = new Set<string>()
  const result: DisciplineSuggestion[] = []

  for (const item of orderedItems) {
    if (seen.has(item.disciplineId)) continue
    seen.add(item.disciplineId)

    result.push({
      id: item.disciplineId,
      name: item.disciplineName,
      area: item.disciplineArea,
      color_hex: item.disciplineColorHex,
      from: "CYCLE",
      metadata: {
        plannedMinutes: item.plannedMinutes,
        studiedMinutes: item.studiedMinutesInRound,
        difficulty: item.difficulty,
        isCurrentInCycle: item.isCurrent,
        isNextInCycle: !item.isCurrent,
      },
    })
  }

  return result
}

/**
 * Busca disciplinas dos últimos 30 dias de estudo.
 * Função interna — reutiliza lógica de get-study-discipline-suggestions.action.ts
 * mas SEM criar novo Supabase client nem nova auth.
 */
async function fetchHistoryDisciplines(
  supabase: SupabaseClient,
  userId: string,
): Promise<DisciplineSuggestion[]> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  const { data: history, error: historyError } = await supabase
    .from("study_history")
    .select("id, discipline_id, started_at, disciplines(id, name, area, color_hex)")
    .eq("user_id", userId)
    .gte("started_at", thirtyDaysAgo.toISOString())
    .order("started_at", { ascending: false })
    .limit(200)

  if (historyError) {
    console.error("[fetchHistoryDisciplines] Erro ao buscar histórico:", historyError.message)
    throw new Error(`Erro ao buscar histórico de estudos: ${historyError.message}`)
  }
  if (!history || history.length === 0) return []

  const seen = new Set<string>()
  const result: DisciplineSuggestion[] = []

  for (const row of history) {
    const disc = Array.isArray(row.disciplines) ? row.disciplines[0] : row.disciplines
    if (!disc?.id || !disc?.name) continue
    if (seen.has(disc.id)) continue
    seen.add(disc.id)

    result.push({
      id: disc.id,
      name: disc.name,
      area: disc.area ?? null,
      color_hex: disc.color_hex ?? null,
      from: "HISTORY",
      metadata: { lastSessionAt: row.started_at },
    })
  }

  return result
}
