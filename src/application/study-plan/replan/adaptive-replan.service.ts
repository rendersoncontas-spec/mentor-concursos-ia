// ============================================================================
// SERVIÇO DE REPLANEJAMENTO ADAPTATIVO — ORQUESTRAÇÃO (I/O)
// ----------------------------------------------------------------------------
// Camada com acesso ao banco que usa o motor puro (replan-engine.ts):
//   1. garante a janela de blocos datados (BASE) para passado e futuro;
//   2. calcula pendências planejado × realizado a partir do histórico;
//   3. distribui pelos próximos dias respeitando capacidade diária;
//   4. persiste blocos REAJUSTE/CRITICO + evento de reajuste (transparência);
//   5. permite desfazer (somente reajustes não-críticos).
//
// Regras: nunca modificar o passado; somente o futuro é reescrito.
// ============================================================================
import * as Sentry from "@sentry/nextjs"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"
import type { SupabaseClient } from "@supabase/supabase-js"

import { isShiftDayForDate, isShiftDayForScale } from "@/features/planejamento/lib/planning-form"
import { getDayInSaoPaulo, todayKeyInSaoPaulo } from "@/lib/sao-paulo"
import { getSaoPauloWeekRange, resolveWeekStartDay } from "@/lib/study-time-calculator"

import {
  MAX_DAILY_MINUTES_CAP,
  type ReplanBlock,
  type ReplanBlockStatus,
  type ReplanCapacityDay,
  type ReplanContext,
  type ReplanSession,
  type ReplanTrigger,
  addDaysToKey,
  computePendingBlocks,
  computeReplan,
  distributeWeeklyRemainingGoal,
  pendingOf,
} from "./replan-engine"

export const REPLAN_LOOKBACK_DAYS = 7
export const REPLAN_FORWARD_DAYS = 7
export const FEATURE = "adaptive-planning"

// ---------------------------------------------------------------------------
// Fase 2D item 6 — escrita atomica/idempotente via RPC (migration
// 20261225_fase2d_replan.sql). Enquanto a migration nao e aplicada, a RPC
// ausente (PGRST202) cai no caminho legado com compensacao e erro honesto:
// nunca sucesso falso, nunca apagar pendencia antes de garantir o substituto.
// ---------------------------------------------------------------------------

export interface ReplanRpcError {
  code?: string
  message?: string
}

export function isReplanRpcMissing(error: ReplanRpcError | null | undefined): boolean {
  if (!error) return false
  if (error.code === "PGRST202" || error.code === "42883") return true
  const message = (error.message ?? "").toLowerCase()
  return (
    message.includes("could not find the function") ||
    (message.includes("function") && message.includes("does not exist"))
  )
}

/**
 * Fingerprint deterministico da operacao (mesma entrada = mesmo valor,
 * independente da ordem). Duas execucoes concorrentes calculadas do mesmo
 * snapshot geram o mesmo fingerprint e a RPC aplica uma so vez; um retry
 * legitimo apos desfazer volta a aplicar (evento revertido nao bloqueia).
 */
export function replanOperationFingerprint(parts: readonly string[]): string {
  const canonical = [...parts].sort().join("|")
  let hash1 = 0x811c9dc5
  let hash2 = 0x01000193
  for (let i = 0; i < canonical.length; i++) {
    const code = canonical.charCodeAt(i)
    hash1 = Math.imul(hash1 ^ code, 0x01000193) >>> 0
    hash2 = Math.imul(hash2 + code, 0x85ebca6b) >>> 0
  }
  return `fase2d-${hash1.toString(16).padStart(8, "0")}${hash2.toString(16).padStart(8, "0")}`
}

async function callReplanRpc(
  supabase: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
): Promise<{ data: unknown; missing: boolean; error: ReplanRpcError | null }> {
  const rpc = (supabase as { rpc?: unknown }).rpc
  if (typeof rpc !== "function") return { data: null, missing: true, error: null }
  const { data, error } = await (
    rpc as (
      fn: string,
      params: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: ReplanRpcError | null }>
  ).call(supabase, name, args)
  if (error) return { data: null, missing: isReplanRpcMissing(error), error }
  return { data, missing: false, error: null }
}

function rpcErrorMessage(error: ReplanRpcError | null, fallback: string): string {
  return error?.message ? `${fallback} (${error.message})` : fallback
}

// ---------------------------------------------------------------------------
// Meta de Estudo vs Carga Planejada
// ---------------------------------------------------------------------------

export type PeriodFilter = "semana" | "mes" | "ano" | "total"

export interface PeriodGoalData {
  /** Meta de estudo do período em minutos (ex: semana = weekly_study_hours * 60) */
  goalMinutes: number
  /**
   * P1.2 — origem da meta: "configured" (valor real do usuário) ou
   * "suggested" (default de produto, ex. 20h). A UI deve rotular "sugerida"
   * quando for suggested — nunca apresentar como escolha do usuário.
   */
  goalSource: "configured" | "suggested"
  /** Tempo efetivamente estudado no período (registros reais do study_history) */
  studiedMinutes: number
  /** Tempo restante para atingir a meta */
  remainingMinutes: number
  /** Meta diária derivada (goalMinutes / dias do período) */
  dailyGoalMinutes: number
  /** Label do período */
  periodLabel: string
  /** Data de início do período (YYYY-MM-DD) */
  periodStart: string
  /** Data de fim do período (YYYY-MM-DD) */
  periodEnd: string
}

/**
 * Calcula a meta de estudo vs tempo real estudado para um período.
 * Usa dados REAIS do banco (profiles.weekly_study_hours + study_history)
 * respeitando o primeiro dia da semana (firstDayOfWeek / week_start_day).
 */
export async function getPeriodGoalData(
  supabase: SupabaseClient,
  userId: string,
  period: PeriodFilter,
  offset = 0,
): Promise<PeriodGoalData> {
  const todayKey = todayKeyInSaoPaulo()
  const today = new Date(`${todayKey}T00:00:00Z`)

  // 1. Buscar meta semanal e preferência de primeiro dia do perfil
  // P1.1: erro de leitura propaga (throw) — nunca vira 20h silencioso.
  // Ausência real → default de produto (20h) com origem "sugerida".
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("weekly_study_hours, week_start_day, preferences")
    .eq("id", userId)
    .maybeSingle()

  if (profileError) {
    throw new Error(`period-goal-unavailable: ${profileError.message ?? "profile read error"}`)
  }

  const profileWeekly = (profile as { weekly_study_hours?: number } | null)?.weekly_study_hours
  const weeklyGoalHours =
    typeof profileWeekly === "number" && Number.isFinite(profileWeekly) ? profileWeekly : 20
  // P1.2 — origem explícita para a UI (configured vs suggested).
  const goalSource: PeriodGoalData["goalSource"] =
    typeof profileWeekly === "number" && Number.isFinite(profileWeekly) ? "configured" : "suggested"
  const weeklyGoalMinutes = weeklyGoalHours * 60

  const prefsFirstDay = (profile?.preferences as Record<string, unknown> | null)?.["firstDayOfWeek"]
  const weekStartDay = resolveWeekStartDay(
    prefsFirstDay,
    (profile as { week_start_day?: number } | null)?.week_start_day
  )

  // 2. Calcular range do período
  let periodStart: Date
  let periodEnd: Date
  let periodLabel: string
  let daysInPeriod: number
  let periodStartKey: string
  let periodEndKey: string

  if (period === "semana") {
    const weekRange = getSaoPauloWeekRange(todayKey, weekStartDay)
    periodStartKey = weekRange.mondayKey
    periodEndKey = weekRange.sundayKey

    if (offset !== 0) {
      periodStartKey = addDaysToKey(weekRange.mondayKey, offset * 7)
      periodEndKey = addDaysToKey(weekRange.sundayKey, offset * 7)
    }

    periodStart = new Date(`${periodStartKey}T00:00:00.000Z`)
    periodEnd = new Date(`${periodEndKey}T23:59:59.999Z`)
    daysInPeriod = 7
    const [, sm, sd] = periodStartKey.split("-")
    const [, em, ed] = periodEndKey.split("-")
    periodLabel = `${sd}/${sm} a ${ed}/${em}`
  } else if (period === "mes") {
    periodStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1))
    periodEnd = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset + 1, 0, 23, 59, 59, 999),
    )
    daysInPeriod = periodEnd.getUTCDate()
    periodStartKey = periodStart.toISOString().slice(0, 10)
    periodEndKey = periodEnd.toISOString().slice(0, 10)
    periodLabel = periodStart.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
  } else if (period === "ano") {
    periodStart = new Date(Date.UTC(today.getUTCFullYear() + offset, 0, 1))
    periodEnd = new Date(Date.UTC(today.getUTCFullYear() + offset, 11, 31, 23, 59, 59, 999))
    daysInPeriod = 365
    periodStartKey = periodStart.toISOString().slice(0, 10)
    periodEndKey = periodEnd.toISOString().slice(0, 10)
    periodLabel = `${periodStart.getUTCFullYear()}`
  } else {
    // total: desde o primeiro registro
    periodStart = new Date("2020-01-01T00:00:00Z")
    periodEnd = new Date(today)
    periodEnd.setUTCHours(23, 59, 59, 999)
    daysInPeriod = Math.max(
      1,
      Math.ceil((periodEnd.getTime() - periodStart.getTime()) / 86_400_000),
    )
    periodStartKey = periodStart.toISOString().slice(0, 10)
    periodEndKey = periodEnd.toISOString().slice(0, 10)
    periodLabel = "Todo o histórico"
  }

  // 3. Buscar tempo REALMENTE estudado no período (exclusivo do study_history)
  // Fase F.1: paginado (antes 1 requisição cortada em 1.000 linhas: as abas
  // "ano" e "total" do card de metas subcontavam o estudado). Erro → 0, como antes.
  const historyResult = await fetchAllRowsPaged<{ duration_minutes?: number; started_at?: string }>(
    (withCount) =>
      supabase
        .from("study_history")
        .select("duration_minutes, started_at", countOption(withCount))
        .eq("user_id", userId)
        .gte("started_at", `${periodStartKey}T00:00:00.000Z`)
        .lte("started_at", `${periodEndKey}T23:59:59.999Z`)
        .not("duration_minutes", "is", null),
    [
      { column: "started_at", ascending: true },
      { column: "id", ascending: true },
    ],
  )
  const historyData = historyResult.error ? [] : historyResult.data

  const studiedMinutes = historyData.reduce((acc, r) => {
    const row = r as { duration_minutes?: number; started_at?: string }
    if (!row.started_at) return acc
    const dateKey = getDayInSaoPaulo(row.started_at)
    if (dateKey >= periodStartKey && dateKey <= periodEndKey) {
      return acc + (Number(row.duration_minutes) || 0)
    }
    return acc
  }, 0)

  // 4. Calcular meta do período
  let goalMinutes: number
  if (period === "semana") {
    goalMinutes = weeklyGoalMinutes
  } else if (period === "mes") {
    goalMinutes = Math.round(weeklyGoalMinutes * 4.3)
  } else if (period === "ano") {
    goalMinutes = weeklyGoalMinutes * 52
  } else {
    // total: meta indefinida, usar o total semanal * número de semanas
    const weeks = Math.max(1, Math.ceil(daysInPeriod / 7))
    goalMinutes = weeklyGoalMinutes * weeks
  }

  const remainingMinutes = Math.max(0, goalMinutes - studiedMinutes)
  const dailyGoalMinutes = Math.round(goalMinutes / Math.max(1, daysInPeriod))

  return {
    goalMinutes,
    goalSource,
    studiedMinutes,
    remainingMinutes,
    dailyGoalMinutes,
    periodLabel,
    periodStart: periodStartKey,
    periodEnd: periodEndKey,
  }
}

/**
 * Retorna o tempo estudado por disciplina em um período específico.
 * Usado para exibir progresso real por matéria.
 */
export async function getStudiedByDiscipline(
  supabase: SupabaseClient,
  userId: string,
  periodStart: string,
  periodEnd: string,
): Promise<Map<string, number>> {
  const { data } = await supabase
    .from("study_history")
    .select("discipline_id, duration_minutes")
    .eq("user_id", userId)
    .gte("started_at", `${periodStart}T00:00:00Z`)
    .lte("started_at", `${periodEnd}T23:59:59Z`)

  const map = new Map<string, number>()
  for (const row of (data ?? []) as Array<{ discipline_id: string; duration_minutes: number }>) {
    map.set(row.discipline_id, (map.get(row.discipline_id) ?? 0) + (row.duration_minutes ?? 0))
  }
  return map
}

// ---------------------------------------------------------------------------
// REGRA 0 — KILL-SWITCH DE MANUTENÇÃO
// ---------------------------------------------------------------------------
// Ativo por padrão. Caso seja necessário pausar em ambiente de produção,
// defina ADAPTIVE_REPLAN_MAINTENANCE="true" no ambiente.
export const REPLAN_MAINTENANCE_PAUSED = process.env["ADAPTIVE_REPLAN_MAINTENANCE"] === "true"

// ---------------------------------------------------------------------------
// Tipos de apoio
// ---------------------------------------------------------------------------

export interface ReplanAvailability {
  studyDays: string[] // ["seg","ter",...]
  scheduleMode: string // "normal" | "12x36" | ...
  firstShiftDay: number // 0-6 (0=dom)
  anchorShiftDate?: string | undefined // "YYYY-MM-DD"
}

export const DEFAULT_AVAILABILITY: ReplanAvailability = {
  studyDays: ["seg", "ter", "qua", "qui", "sex", "sab", "dom"],
  scheduleMode: "normal",
  firstShiftDay: 2,
}

interface PlanRow {
  id: string
  plan_type: "CICLO_ROTATIVO" | "CRONOGRAMA_SEMANAL"
  generated_at: string
  created_at: string
}

interface PlanItemRow {
  id: string
  discipline_id: string
  day_of_week: number
  duration_minutes: number
  priority_score: number
  discipline_name: string
}

interface DailyBlockRow {
  id: string
  item_id: string | null
  discipline_id: string
  scheduled_date: string
  duration_minutes: number
  execution_order: number
  status: string
  origin: string
  source_block_id: string | null
  manual_pending_minutes: number
  manual_close_at: string | null
}

interface SessionRow {
  id: string
  started_at: string
  discipline_id: string
  study_plan_item_id: string | null
  duration_minutes: number
  metadata: Record<string, unknown> | null
}

export interface ReplanSummary {
  ran: boolean
  reason: string
  eventId: string | null
  pendingMinutes: number
  pendingBlocks: number
  distributedDays: number
  unscheduledMinutes: number
  critical: boolean
  message: string
}

// ---------------------------------------------------------------------------
// Disponibilidade (espelha a lógica do cliente em daily-planning-view)
// ---------------------------------------------------------------------------

const DAY_LABEL_BY_WEEKDAY = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"]

export function isShiftDay(
  dateKey: string,
  firstShiftDay: number,
  scheduleMode: string,
  anchorShiftDate?: string,
): boolean {
  if (scheduleMode === "normal") return false
  if (anchorShiftDate) {
    return isShiftDayForDate(dateKey, anchorShiftDate, scheduleMode)
  }
  const dayNum = Number(dateKey.slice(8, 10))
  if (Number.isNaN(dayNum)) return false
  return isShiftDayForScale(dayNum, firstShiftDay, scheduleMode)
}

export function isStudyDate(dateKey: string, availability: ReplanAvailability): boolean {
  const weekday = new Date(`${dateKey}T00:00:00Z`).getUTCDay()
  const label = DAY_LABEL_BY_WEEKDAY[weekday] ?? "dom"
  if (!availability.studyDays.includes(label)) return false
  if (
    availability.scheduleMode !== "normal" &&
    isShiftDay(
      dateKey,
      availability.firstShiftDay,
      availability.scheduleMode,
      availability.anchorShiftDate,
    )
  ) {
    return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Leitura de dados
// ---------------------------------------------------------------------------

async function loadActivePlan(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ plan: PlanRow; items: PlanItemRow[] } | null> {
  const { data: plan, error: planError } = await supabase
    .from("study_plans")
    .select("id, plan_type, generated_at, created_at")
    .eq("user_id", userId)
    .eq("active", true)
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  // Fase 2D: erro de leitura nao e "sem plano" — propagar evita redistribuir
  // (ou deixar de redistribuir) sobre um snapshot falso.
  if (planError) throw new Error(`replan-plan-unavailable: ${planError.message ?? "plan read error"}`)
  if (!plan) return null

  const { data: rawItems, error: itemsError } = await supabase
    .from("study_plan_items")
    .select(
      `
      id, discipline_id, day_of_week, duration_minutes, priority_score,
      disciplines ( name )
    `,
    )
    .eq("study_plan_id", plan.id)
    .order("priority", { ascending: true })

  if (itemsError) {
    throw new Error(`replan-plan-unavailable: ${itemsError.message ?? "items read error"}`)
  }
  const items: PlanItemRow[] = (
    (rawItems ?? []) as unknown as Array<{
      id: string
      discipline_id: string
      day_of_week: number
      duration_minutes: number
      priority_score: number
      disciplines: { name: string } | { name: string }[]
    }>
  ).map((r) => {
    const disc = Array.isArray(r.disciplines) ? r.disciplines[0] : r.disciplines
    return {
      id: r.id,
      discipline_id: r.discipline_id,
      day_of_week: r.day_of_week,
      duration_minutes: r.duration_minutes,
      priority_score: r.priority_score,
      discipline_name: disc?.name ?? "Disciplina",
    }
  })

  return { plan, items }
}

async function loadWindowBlocks(
  supabase: SupabaseClient,
  planId: string,
  fromKey: string,
  toKey: string,
): Promise<DailyBlockRow[]> {
  const { data, error } = await supabase
    .from("study_plan_daily_blocks")
    .select(
      "id, item_id, discipline_id, scheduled_date, duration_minutes, execution_order, status, origin, source_block_id, manual_pending_minutes, manual_close_at",
    )
    .eq("study_plan_id", planId)
    .gte("scheduled_date", fromKey)
    .lte("scheduled_date", toKey)
  // Fase 2D: janela vazia por erro faria a janela duplicar BASE e a
  // pendencia sumir do calculo. Erro propaga; quem chama decide.
  if (error) throw new Error(`replan-window-unavailable: ${error.message ?? "blocks read error"}`)
  return (data ?? []) as DailyBlockRow[]
}

async function loadSessions(
  supabase: SupabaseClient,
  userId: string,
  sinceIso: string,
): Promise<ReplanSession[]> {
  // Fase F.1: paginado (antes cortado em 1.000 linhas com plano antigo).
  // Fase 2D: erro NÃO vira "sem sessões" — isso inflaria a pendência com
  // estudo já realizado e redistribuiria tempo fantasma. Propaga.
  const { data, error } = await fetchAllRowsPaged<SessionRow>(
    (withCount) =>
      supabase
        .from("study_history")
        .select("id, started_at, discipline_id, study_plan_item_id, duration_minutes, metadata", countOption(withCount))
        .eq("user_id", userId)
        .gte("started_at", sinceIso),
    [
      { column: "started_at", ascending: true },
      { column: "id", ascending: true },
    ],
  )

  if (error) {
    throw new Error(
      `replan-sessions-unavailable: ${(error as { message?: string }).message ?? "history read error"}`,
    )
  }
  return data.map((r) => ({
    id: r.id,
    startedAt: r.started_at,
    disciplineId: r.discipline_id,
    studyPlanItemId: r.study_plan_item_id,
    durationMinutes: r.duration_minutes || 0,
    metadata: r.metadata,
  }))
}

async function loadOverdueReviewsByDiscipline(
  _supabase: SupabaseClient,
  _userId: string,
): Promise<Map<string, number>> {
  // Fase I.1 / decisão D6: as revisões vivem SOMENTE na página de Revisões e
  // não alimentam o replanejamento. Esta função é mantida (a assinatura é usada
  // pelo restante do replan) mas devolve um mapa vazio, sem consultar o banco.
  //
  // Comportamento idêntico ao de hoje: a consulta anterior filtrava por
  // `deleted_at`/`is_suspended`, colunas que não existem em review_items no
  // schema real — a consulta falhava e o mapa já saía vazio. A diferença é que
  // agora isso é explícito, em vez de depender de um erro silencioso.
  //
  // Se algum dia as revisões forem integradas ao planejamento, isso é uma
  // decisão de produto: precisa voltar com consulta paginada e filtros
  // `suspended_at is null` / `archived_at is null`.
  return new Map<string, number>()
}

async function loadExamDaysLeft(supabase: SupabaseClient, userId: string): Promise<number | null> {
  const { data, error } = await supabase
    .from("user_targets")
    .select("exam_date")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw new Error(`replan-exam-unavailable: ${error.message ?? "target read error"}`)
  const examDate = (data as { exam_date?: string | null } | null)?.exam_date
  if (!examDate) return null
  const today = new Date(`${todayKeyInSaoPaulo()}T00:00:00Z`)
  const exam = new Date(`${examDate}T00:00:00Z`)
  const diff = Math.round((exam.getTime() - today.getTime()) / 86_400_000)
  return diff >= 0 ? diff : null
}

// ---------------------------------------------------------------------------
// Geração da janela BASE (datas passadas + futuras) — idempotente
// ---------------------------------------------------------------------------

/**
 * Seleção determinística dos blocos de uma data, espelhando a lógica atual do
 * cliente (daily-planning-view). Plano semanal: itens por dia da semana.
 * Ciclo rotativo: rotação por dia do ano.
 */
export function selectBlocksForDate(
  dateKey: string,
  planType: string,
  items: PlanItemRow[],
): { item: PlanItemRow; executionOrder: number }[] {
  if (items.length === 0) return []

  if (planType === "CRONOGRAMA_SEMANAL") {
    const weekday = new Date(`${dateKey}T00:00:00Z`).getUTCDay()
    return items
      .filter((i) => i.day_of_week === weekday)
      .sort((a, b) => a.day_of_week - b.day_of_week || a.priority_score - b.priority_score)
      .map((item, idx) => ({ item, executionOrder: idx + 1 }))
  }

  // CICLO_ROTATIVO — espelha o cliente (todos os dias como dias de estudo)
  const activeDaysCount = 7
  const totalMinutes = items.reduce((acc, i) => acc + i.duration_minutes, 0)
  const targetDailyMinutes =
    totalMinutes > 0 ? Math.max(30, Math.round(totalMinutes / activeDaysCount)) : 180
  const blocksPerDay = Math.max(1, Math.round(items.length / activeDaysCount))
  const year = Number(dateKey.slice(0, 4))
  const dayOfYear = Math.floor(
    (new Date(`${dateKey}T00:00:00Z`).getTime() - new Date(`${year}-01-01T00:00:00Z`).getTime()) /
      86_400_000,
  )
  const startIndex = (dayOfYear * blocksPerDay) % items.length

  const selected: { item: PlanItemRow; executionOrder: number }[] = []
  let accumulated = 0
  let idx = 0
  while (accumulated < targetDailyMinutes && idx < items.length) {
    const item = items[(startIndex + idx) % items.length]
    if (item) {
      selected.push({ item, executionOrder: idx + 1 })
      accumulated += item.duration_minutes
    }
    idx++
  }
  return selected
}

interface WindowWrites {
  deletes: { id: string }[]
  updates: { id: string; duration_minutes: number; expected_duration_minutes: number }[]
  inserts: Record<string, unknown>[]
  fromKey: string
  toKey: string
}

/**
 * Fase 2D: planeja as escritas da janela sem aplicar. Separar planejar de
 * aplicar permite (a) aplicar tudo numa RPC/transacao, (b) no rebuild
 * critico precalcular a base nova ANTES de apagar o futuro.
 * `existingOverride` simula a janela apos o rebuild (so passado + concluidos).
 */
async function computeWindowWrites(
  supabase: SupabaseClient,
  userId: string,
  plan: PlanRow,
  items: PlanItemRow[],
  todayKey: string,
  availability: ReplanAvailability,
  lookbackDays: number,
  forwardDays: number,
  existingOverride?: DailyBlockRow[],
): Promise<WindowWrites> {
  const fromKey = addDaysToKey(todayKey, -lookbackDays)
  const toKey = addDaysToKey(todayKey, forwardDays)

  const existing =
    existingOverride ?? (await loadWindowBlocks(supabase, plan.id, fromKey, toKey))
  const existingDates = new Set(existing.map((b) => b.scheduled_date))

  // 1. Buscar meta semanal do perfil e preferência de início da semana
  // P1.1: erro de leitura propaga (throw) — nunca vira 20h silencioso.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("weekly_study_hours, week_start_day, preferences")
    .eq("id", userId)
    .maybeSingle()

  if (profileError) {
    throw new Error(`ensure-window-unavailable: ${profileError.message ?? "profile read error"}`)
  }

  const profileWeekly = (profile as { weekly_study_hours?: number } | null)?.weekly_study_hours
  const weeklyGoalHours =
    typeof profileWeekly === "number" && Number.isFinite(profileWeekly) ? profileWeekly : 20
  const weeklyGoalMinutes = weeklyGoalHours * 60

  const prefsFirstDay = (profile?.preferences as Record<string, unknown> | null)?.["firstDayOfWeek"]
  const weekStartDay = resolveWeekStartDay(
    prefsFirstDay,
    (profile as { week_start_day?: number } | null)?.week_start_day
  )

  // 2. Limites da semana atual
  const currentWeek = getSaoPauloWeekRange(todayKey, weekStartDay)
  const activeDaysCount = Math.max(1, availability.studyDays.length)
  const defaultDailyGoalMinutes = Math.round(weeklyGoalMinutes / activeDaysCount)

  // 3. Tempo REAL estudado na semana atual (vindo exclusivamente de study_history)
  const { data: weekHistoryData, error: weekHistoryError } = await supabase
    .from("study_history")
    .select("duration_minutes, started_at")
    .eq("user_id", userId)
    .gte("started_at", `${currentWeek.mondayKey}T00:00:00.000Z`)
    .lte("started_at", `${currentWeek.sundayKey}T23:59:59.999Z`)
    .not("duration_minutes", "is", null)

  // Fase 2D: erro aqui subcontaria o estudado e podaria/inseriria errado.
  if (weekHistoryError) {
    throw new Error(
      `ensure-window-unavailable: ${weekHistoryError.message ?? "history read error"}`,
    )
  }

  const realStudiedMinutesThisWeek = (weekHistoryData ?? []).reduce((acc, r) => {
    const row = r as { duration_minutes?: number; started_at?: string }
    if (!row.started_at) return acc
    const dateKey = getDayInSaoPaulo(row.started_at)
    if (dateKey >= currentWeek.mondayKey && dateKey <= currentWeek.sundayKey) {
      return acc + (Number(row.duration_minutes) || 0)
    }
    return acc
  }, 0)

  // 4. Identificar dias restantes disponíveis para estudo nesta semana (hoje até o fim da semana)
  const remainingAvailableDaysInWeek = currentWeek.weekDays.filter(
    (d) => d >= todayKey && isStudyDate(d, availability),
  )

  // 5. Calcular distribuição estrita do tempo restante
  const weekDistribution = distributeWeeklyRemainingGoal({
    weeklyGoalMinutes,
    realStudiedMinutesThisWeek,
    remainingAvailableDays: remainingAvailableDaysInWeek,
    maxDailyMinutesCap: MAX_DAILY_MINUTES_CAP,
  })

  const writes: WindowWrites = { deletes: [], updates: [], inserts: [], fromKey, toKey }

  // 6. AJUSTE DE EXCESSO: podar somente blocos BASE pendentes (nunca passado,
  // nunca concluido e — Fase 2D — nunca REAJUSTE/CRITICO: apagar redistribuido
  // na janela perdia a pendencia que o replan tinha acabado de agendar).
  for (const dateKey of currentWeek.weekDays) {
    if (dateKey < todayKey) continue

    const blocksOnDate = existing.filter((b) => b.scheduled_date === dateKey)
    const isAvailable = remainingAvailableDaysInWeek.includes(dateKey)
    const targetForDay = isAvailable ? (weekDistribution.targetMinutesByDay[dateKey] ?? 0) : 0

    const pendingBaseBlocks = blocksOnDate.filter(
      (b) => b.status === "PENDENTE" && b.origin === "BASE",
    )
    const totalPlannedOnDay = blocksOnDate.reduce((acc, b) => acc + (b.duration_minutes || 0), 0)

    if (!isAvailable || targetForDay === 0) {
      // Dia de plantão/bloqueado ou meta semanal já atingida: remover BASE pendentes
      for (const block of pendingBaseBlocks) writes.deletes.push({ id: block.id })
    } else if (totalPlannedOnDay > targetForDay) {
      // Excedente no dia: podar BASE pendentes da cauda para caber no alvo
      let currentDaySum = totalPlannedOnDay
      for (let i = pendingBaseBlocks.length - 1; i >= 0; i--) {
        const pb = pendingBaseBlocks[i]
        if (!pb) continue
        if (currentDaySum <= targetForDay) break

        const excess = currentDaySum - targetForDay
        if (pb.duration_minutes <= excess) {
          writes.deletes.push({ id: pb.id })
          currentDaySum -= pb.duration_minutes
        } else {
          const newDuration = pb.duration_minutes - excess
          if (newDuration >= 15) {
            writes.updates.push({
              id: pb.id,
              duration_minutes: newDuration,
              expected_duration_minutes: pb.duration_minutes,
            })
            currentDaySum -= excess
          } else {
            writes.deletes.push({ id: pb.id })
            currentDaySum -= pb.duration_minutes
          }
        }
      }
    }
  }

  // 7. INSERÇÃO DE NOVOS BLOCOS PARA DATAS QUE AINDA NÃO POSSUEM BLOCOS NA JANELA
  for (let d = -lookbackDays; d <= forwardDays; d++) {
    const dateKey = addDaysToKey(todayKey, d)
    if (existingDates.has(dateKey)) continue
    if (!isStudyDate(dateKey, availability)) continue

    let targetMinutesForDate = 0
    if (dateKey >= currentWeek.mondayKey && dateKey <= currentWeek.sundayKey) {
      targetMinutesForDate = weekDistribution.targetMinutesByDay[dateKey] ?? 0
    } else if (dateKey > currentWeek.sundayKey) {
      targetMinutesForDate = defaultDailyGoalMinutes
    } else {
      targetMinutesForDate = defaultDailyGoalMinutes
    }

    if (targetMinutesForDate <= 0) continue

    const selected = selectBlocksForDate(dateKey, plan.plan_type, items)
    let accumulated = 0

    for (const { item, executionOrder } of selected) {
      if (accumulated >= targetMinutesForDate) break

      const room = Math.max(0, targetMinutesForDate - accumulated)
      const adjustedMinutes = Math.min(item.duration_minutes, Math.max(15, room))
      accumulated += adjustedMinutes

      writes.inserts.push({
        user_id: userId,
        study_plan_id: plan.id,
        item_id: item.id,
        discipline_id: item.discipline_id,
        scheduled_date: dateKey,
        duration_minutes: adjustedMinutes,
        execution_order: executionOrder,
        status: "PENDENTE",
        origin: "BASE",
      })
    }
  }

  return writes
}

/**
 * Aplica as escritas da janela: RPC atomica quando a migration existe;
 * legado conferido (cada erro propaga — nada de prune/insert parcial
 * silencioso) enquanto nao existe. Insert legado repetido por corrida pode
 * esbarrar no indice unico (quando criado): o erro propaga e o retry
 * enxerga a data ja existente e nao duplica.
 */
async function applyWindowWrites(
  supabase: SupabaseClient,
  userId: string,
  plan: PlanRow,
  todayKey: string,
  writes: WindowWrites,
): Promise<void> {
  if (writes.deletes.length === 0 && writes.updates.length === 0 && writes.inserts.length === 0) {
    return
  }
  const rpc = await callReplanRpc(supabase, "replan_apply_window", {
    p_user_id: userId,
    p_plan_id: plan.id,
    p_today: todayKey,
    p_from: writes.fromKey,
    p_to: writes.toKey,
    p_deletes: writes.deletes,
    p_updates: writes.updates,
    p_inserts: writes.inserts,
  })
  if (!rpc.missing) {
    if (rpc.error) {
      throw new Error(rpcErrorMessage(rpc.error, "ensure-window-unavailable"))
    }
    return
  }

  for (const del of writes.deletes) {
    const { error } = await supabase
      .from("study_plan_daily_blocks")
      .delete()
      .eq("id", del.id)
      .eq("user_id", userId)
      .eq("study_plan_id", plan.id)
      .eq("origin", "BASE")
      .eq("status", "PENDENTE")
      .gte("scheduled_date", todayKey)
    if (error) throw new Error(`ensure-window-unavailable: ${error.message ?? "prune error"}`)
  }
  for (const upd of writes.updates) {
    const { data, error } = await supabase
      .from("study_plan_daily_blocks")
      .update({ duration_minutes: upd.duration_minutes })
      .eq("id", upd.id)
      .eq("user_id", userId)
      .eq("study_plan_id", plan.id)
      .eq("origin", "BASE")
      .eq("status", "PENDENTE")
      .eq("duration_minutes", upd.expected_duration_minutes)
      .select("id")
    if (error) throw new Error(`ensure-window-unavailable: ${error.message ?? "prune error"}`)
    if (!data || data.length === 0) {
      // CAS perdeu: so e retry seguro se ja esta no valor alvo.
      const { data: current, error: readError } = await supabase
        .from("study_plan_daily_blocks")
        .select("duration_minutes")
        .eq("id", upd.id)
        .eq("user_id", userId)
        .maybeSingle()
      if (readError || current?.duration_minutes !== upd.duration_minutes) {
        throw new Error("ensure-window-unavailable: conflito de duracao na janela")
      }
    }
  }
  if (writes.inserts.length > 0) {
    const { error } = await supabase.from("study_plan_daily_blocks").insert(writes.inserts)
    if (error) {
      Sentry.captureException(error, { extra: { feature: FEATURE, step: "ensure_daily_window" } })
      throw new Error(`ensure-window-unavailable: ${error.message ?? "insert error"}`)
    }
  }
}

export async function ensureDailyWindow(
  supabase: SupabaseClient,
  userId: string,
  plan: PlanRow,
  items: PlanItemRow[],
  todayKey: string,
  availability: ReplanAvailability,
  lookbackDays = REPLAN_LOOKBACK_DAYS,
  forwardDays = REPLAN_FORWARD_DAYS,
): Promise<void> {
  const writes = await computeWindowWrites(
    supabase,
    userId,
    plan,
    items,
    todayKey,
    availability,
    lookbackDays,
    forwardDays,
  )
  await applyWindowWrites(supabase, userId, plan, todayKey, writes)
}

// ---------------------------------------------------------------------------
// Replanejamento adaptativo
// ---------------------------------------------------------------------------

export interface RunReplanArgs {
  trigger: ReplanTrigger
  autoEnabled: boolean
  availability?: ReplanAvailability
}

export async function runAdaptiveReplanning(
  supabase: SupabaseClient,
  userId: string,
  args: RunReplanArgs,
): Promise<ReplanSummary> {
  // REGRA 0 — manutenção: NÃO gerar blocos, NÃO redistribuir, NÃO alterar o
  // planejamento futuro. Apenas leitura/auditoria continua ativa.
  if (REPLAN_MAINTENANCE_PAUSED) {
    return {
      ran: false,
      reason: "maintenance_paused",
      eventId: null,
      pendingMinutes: 0,
      pendingBlocks: 0,
      distributedDays: 0,
      unscheduledMinutes: 0,
      critical: false,
      message: "Replanejamento automático pausado para manutenção.",
    }
  }

  const todayKey = todayKeyInSaoPaulo()
  const availability = args.availability ?? DEFAULT_AVAILABILITY

  try {
    const loaded = await loadActivePlan(supabase, userId)
    if (!loaded) {
      return {
        ran: false,
        reason: "no_plan",
        eventId: null,
        pendingMinutes: 0,
        pendingBlocks: 0,
        distributedDays: 0,
        unscheduledMinutes: 0,
        critical: false,
        message: "Nenhum plano ativo.",
      }
    }
    const { plan, items } = loaded

    await ensureDailyWindow(supabase, userId, plan, items, todayKey, availability)

    const windowBlocks = await loadWindowBlocks(
      supabase,
      plan.id,
      addDaysToKey(todayKey, -REPLAN_LOOKBACK_DAYS),
      addDaysToKey(todayKey, REPLAN_FORWARD_DAYS),
    )

    const pastBlocks: ReplanBlock[] = []
    const futureBlocks: ReplanBlock[] = []
    const futureDays: ReplanCapacityDay[] = []
    const futureBaseBlocks = new Map<string, ReplanBlock[]>()

    for (const row of windowBlocks) {
      const block: ReplanBlock = {
        blockId: row.id,
        itemId: row.item_id,
        disciplineId: row.discipline_id,
        disciplineName: items.find((i) => i.id === row.item_id)?.discipline_name ?? "Disciplina",
        scheduledDate: row.scheduled_date,
        durationMinutes: row.duration_minutes,
        executionOrder: row.execution_order,
        origin: row.origin as ReplanBlock["origin"],
        status: row.status as ReplanBlockStatus,
        manuallyClosed: row.status === "CONCLUIDO_MANUAL",
        sourceBlockId: row.source_block_id,
      }
      if (row.scheduled_date < todayKey) {
        pastBlocks.push(block)
      } else if (row.scheduled_date > todayKey) {
        futureBlocks.push(block)
        if (row.origin === "BASE") {
          const list = futureBaseBlocks.get(row.scheduled_date) ?? []
          list.push(block)
          futureBaseBlocks.set(row.scheduled_date, list)
        }
      }
    }

    // Buscar tempo estudado por data para descontar da capacidade futura
    const { data: futureHistoryData, error: futureHistoryError } = await supabase
      .from("study_history")
      .select("duration_minutes, started_at")
      .eq("user_id", userId)
      .gte("started_at", `${todayKey}T00:00:00Z`)
      .lte("started_at", `${addDaysToKey(todayKey, REPLAN_FORWARD_DAYS)}T23:59:59Z`)

    if (futureHistoryError) {
      throw new Error(
        `replan-history-unavailable: ${futureHistoryError.message ?? "history read error"}`,
      )
    }
    const studiedByDateFuture = new Map<string, number>()
    for (const row of (futureHistoryData ?? []) as Array<{
      duration_minutes: number
      started_at: string
    }>) {
      const dateKey = row.started_at?.split("T")?.[0]
      if (dateKey) {
        studiedByDateFuture.set(
          dateKey,
          (studiedByDateFuture.get(dateKey) ?? 0) + (row.duration_minutes ?? 0),
        )
      }
    }

    for (let d = 1; d <= REPLAN_FORWARD_DAYS; d++) {
      const dateKey = addDaysToKey(todayKey, d)
      const base = futureBaseBlocks.get(dateKey) ?? []
      const baseLoad = base.reduce((acc, b) => acc + b.durationMinutes, 0)
      const isStudyDay = isStudyDate(dateKey, availability)
      // REGRA: descontar tempo já estudado da capacidade disponível
      const studiedThisDay = studiedByDateFuture.get(dateKey) ?? 0
      const effectiveBaseLoad = isStudyDay ? Math.max(0, baseLoad - studiedThisDay) : 0
      const capacity = effectiveBaseLoad
      const maxDaily = isStudyDay
        ? Math.min(MAX_DAILY_MINUTES_CAP, Math.round(capacity * 1.25) + 15)
        : 0
      futureDays.push({
        date: dateKey,
        baseLoadMinutes: capacity,
        maxDailyMinutes: Math.max(capacity, maxDaily),
      })
    }

    const sessions = await loadSessions(supabase, userId, plan.generated_at || plan.created_at)
    const overdueReviews = await loadOverdueReviewsByDiscipline(supabase, userId)
    const examDaysLeft = await loadExamDaysLeft(supabase, userId)

    // Contexto por disciplina: peso normalizado + desempenho recente
    const disciplineContexts = new Map<
      string,
      { weightNorm: number; accuracy: number | null; overdueReviews: number }
    >()
    const weightByDiscipline = new Map<string, number[]>()
    const statsByDiscipline = new Map<string, { correct: number; answered: number }>()
    for (const item of items) {
      const list = weightByDiscipline.get(item.discipline_id) ?? []
      list.push(Number(item.priority_score) || 1)
      weightByDiscipline.set(item.discipline_id, list)
    }
    for (const s of sessions) {
      const meta = (s as ReplanSession & { metadata: Record<string, unknown> | null }).metadata
      const answered = Number(meta?.["questions_answered"] ?? 0)
      const correct = Number(meta?.["questions_correct"] ?? 0)
      if (answered > 0) {
        const st = statsByDiscipline.get(s.disciplineId) ?? { correct: 0, answered: 0 }
        st.answered += answered
        st.correct += correct
        statsByDiscipline.set(s.disciplineId, st)
      }
    }
    const maxWeight = Math.max(
      1,
      ...[...weightByDiscipline.values()].map((l) => l.reduce((a, b) => a + b, 0) / l.length),
    )
    for (const item of items) {
      const weights = weightByDiscipline.get(item.discipline_id) ?? [1]
      const avg = weights.reduce((a, b) => a + b, 0) / weights.length
      const st = statsByDiscipline.get(item.discipline_id)
      const accuracy = st && st.answered > 0 ? st.correct / st.answered : null
      disciplineContexts.set(item.discipline_id, {
        weightNorm: Math.min(1, Math.max(0.05, avg / maxWeight)),
        accuracy,
        overdueReviews: overdueReviews.get(item.discipline_id) ?? 0,
      })
    }

    const context: ReplanContext = {
      todayStr: todayKey,
      disciplineContexts,
      examDaysLeft,
      planType: plan.plan_type,
    }

    const result = computeReplan({
      pastBlocks,
      sessions,
      futureDays,
      futureBlocksByDate: futureBaseBlocks,
      futureBlocks,
      context,
    })

    // -------------------------------------------------------------------
    // Guarda de sanidade: pendência NUNCA pode exceder o total planejado no
    // passado (soma dos blocos raiz). Se exceder, algo está duplicando —
    // falha segura: não distribui, registra em Sentry e avisa o usuário.
    // -------------------------------------------------------------------
    const plausibleMaxPending = pastBlocks
      .filter((b) => b.origin === "BASE" && !b.sourceBlockId)
      .reduce((acc, b) => acc + b.durationMinutes, 0)
    if (result.ran && result.totalPendingMinutes > plausibleMaxPending) {
      Sentry.captureMessage("Replan: pendência impossível detectada (não distribuída)", {
        level: "error",
        extra: {
          feature: FEATURE,
          userId,
          pendingMinutes: result.totalPendingMinutes,
          plausibleMaxPending,
          pastRootBlocks: pastBlocks.filter((b) => b.origin === "BASE" && !b.sourceBlockId).length,
        },
      })
      return {
        ran: false,
        reason: "invalid_pendency",
        eventId: null,
        pendingMinutes: 0,
        pendingBlocks: 0,
        distributedDays: 0,
        unscheduledMinutes: 0,
        critical: false,
        message: "Não foi possível recalcular o cronograma com segurança.",
      }
    }

    if (!result.ran) {
      return {
        ran: false,
        reason: result.reason,
        eventId: null,
        pendingMinutes: 0,
        pendingBlocks: 0,
        distributedDays: 0,
        unscheduledMinutes: 0,
        critical: false,
        message: "Nenhuma pendência.",
      }
    }

    // ---------------------------------------------------------------
    // Persistência do reajuste (somente FUTURO) — Fase 2D: atomica via RPC
    // (evento + assignments + rebuild critico numa transacao, fingerprint
    // anti-duplicacao). Legado: evento primeiro conferido, assignments
    // conferidos e compensacao total em falha; critico legado NAO apaga o
    // futuro (redistribui sobre a janela existente) para nunca perder a
    // pendencia se a reconstrucao falhar no meio.
    // ---------------------------------------------------------------
    const assignmentRows = Object.entries(result.assignmentsByDate).flatMap(([date, assignments]) =>
      assignments.map((assignment) => ({
        scheduled_date: date,
        minutes: assignment.minutes,
        item_id: assignment.itemId,
        discipline_id: assignment.disciplineId,
        source_block_id: assignment.pendingBlockId,
      })),
    )
    const distributedDays = Object.values(result.assignmentsByDate).filter(
      (a) => a.length > 0,
    ).length
    const fingerprint = replanOperationFingerprint([
      "redistribution",
      plan.id,
      todayKey,
      result.critical ? "critical" : "normal",
      ...assignmentRows.map(
        (a) => `${a.source_block_id}|${a.scheduled_date}|${a.minutes}`,
      ),
    ])
    const eventPayload = {
      trigger: args.trigger,
      reason: result.reason,
      pending_minutes: result.totalPendingMinutes,
      pending_blocks: result.pendingBlocks.length,
      redistributed_days: distributedDays,
      unscheduled_minutes: result.unscheduledMinutes,
      critical: result.critical,
      details: {
        assignmentsByDate: result.assignmentsByDate,
        operation_fingerprint: fingerprint,
      },
    }

    // Base nova do rebuild critico precalculada ANTES de qualquer delete:
    // simula a janela pos-rebuild (passado + concluidos/manuais preservados).
    let criticalBaseInserts: Record<string, unknown>[] = []
    if (result.critical) {
      const preserved = windowBlocks.filter(
        (b) =>
          b.scheduled_date < todayKey ||
          (b.status !== "PENDENTE" && b.status !== "EM_ANDAMENTO"),
      )
      const writes = await computeWindowWrites(
        supabase,
        userId,
        plan,
        items,
        todayKey,
        availability,
        0,
        REPLAN_FORWARD_DAYS,
        preserved,
      )
      criticalBaseInserts = writes.inserts
    }

    const rpc = await callReplanRpc(supabase, "replan_apply_redistribution", {
      p_user_id: userId,
      p_plan_id: plan.id,
      p_today: todayKey,
      p_critical: result.critical,
      p_event: eventPayload,
      p_assignments: assignmentRows,
      p_base_inserts: criticalBaseInserts,
    })

    if (!rpc.missing) {
      if (rpc.error) {
        Sentry.captureException(rpc.error, {
          extra: { feature: FEATURE, step: "redistribution_rpc" },
        })
        return {
          ran: false,
          reason: "persistence_error",
          eventId: null,
          pendingMinutes: result.totalPendingMinutes,
          pendingBlocks: result.pendingBlocks.length,
          distributedDays: 0,
          unscheduledMinutes: result.unscheduledMinutes,
          critical: result.critical,
          message:
            "Não foi possível salvar o reajuste. A pendência foi mantida e pode tentar de novo.",
        }
      }
      const data = rpc.data as { event_id?: string; duplicate?: boolean } | null
      return {
        ran: true,
        reason: result.reason,
        eventId: data?.event_id ?? null,
        pendingMinutes: result.totalPendingMinutes,
        pendingBlocks: result.pendingBlocks.length,
        distributedDays,
        unscheduledMinutes: result.unscheduledMinutes,
        critical: result.critical,
        message: buildReplanMessage(result.totalPendingMinutes, distributedDays),
      }
    }

    // ---- Legado (migration ainda nao aplicada), com compensacao ----
    // Merge planejado a partir do snapshot: registrado no details para o
    // desfazer decrementar exatamente o que foi somado.
    const plannedMerges: { block_id: string; minutes: number; previous_duration: number }[] = []
    for (const row of assignmentRows) {
      const existingRedist = windowBlocks.find(
        (b) =>
          b.source_block_id === row.source_block_id &&
          b.scheduled_date === row.scheduled_date &&
          (b.origin === "REAJUSTE" || b.origin === "CRITICO") &&
          b.status === "PENDENTE",
      )
      if (existingRedist) {
        plannedMerges.push({
          block_id: existingRedist.id,
          minutes: row.minutes,
          previous_duration: existingRedist.duration_minutes,
        })
      }
    }

    const eventInsert = await supabase
      .from("study_plan_replan_events")
      .insert({
        user_id: userId,
        study_plan_id: plan.id,
        trigger: args.trigger,
        reason: result.reason,
        pending_minutes: result.totalPendingMinutes,
        pending_blocks: result.pendingBlocks.length,
        redistributed_days: distributedDays,
        unscheduled_minutes: result.unscheduledMinutes,
        critical: result.critical,
        details: {
          assignmentsByDate: result.assignmentsByDate,
          operation_fingerprint: fingerprint,
          merges: plannedMerges,
          ...(result.critical ? { critical_rebuild_deferred: true } : {}),
        },
      })
      .select("id")
      .single()

    if (eventInsert.error || !eventInsert.data) {
      // Sem evento nao ha desfazer nem rastreio: nao grava assignment nenhum.
      Sentry.captureException(eventInsert.error ?? new Error("event insert sem retorno"), {
        extra: { feature: FEATURE, step: "event_insert" },
      })
      return {
        ran: false,
        reason: "persistence_error",
        eventId: null,
        pendingMinutes: result.totalPendingMinutes,
        pendingBlocks: result.pendingBlocks.length,
        distributedDays: 0,
        unscheduledMinutes: result.unscheduledMinutes,
        critical: result.critical,
        message:
          "Não foi possível salvar o reajuste. A pendência foi mantida e pode tentar de novo.",
      }
    }
    const eventId = (eventInsert.data as { id: string }).id

    const insertedBlockIds: string[] = []
    const appliedMerges: typeof plannedMerges = []
    let persistenceError: { message?: string } | null = null

    for (const row of assignmentRows) {
      const merge = plannedMerges.find(
        (m) =>
          windowBlocks.find((b) => b.id === m.block_id)?.source_block_id ===
            row.source_block_id &&
          windowBlocks.find((b) => b.id === m.block_id)?.scheduled_date === row.scheduled_date,
      )
      if (merge) {
        const { data, error } = await supabase
          .from("study_plan_daily_blocks")
          .update({ duration_minutes: merge.previous_duration + merge.minutes })
          .eq("id", merge.block_id)
          .eq("user_id", userId)
          .eq("duration_minutes", merge.previous_duration)
          .select("id")
        if (error || !data || data.length === 0) {
          persistenceError = error ?? { message: "merge perdeu CAS" }
          break
        }
        appliedMerges.push(merge)
      } else {
        const { data, error } = await supabase
          .from("study_plan_daily_blocks")
          .insert({
            user_id: userId,
            study_plan_id: plan.id,
            item_id: row.item_id,
            discipline_id: row.discipline_id,
            scheduled_date: row.scheduled_date,
            duration_minutes: row.minutes,
            execution_order: 1,
            status: "PENDENTE",
            origin: result.critical ? "CRITICO" : "REAJUSTE",
            source_block_id: row.source_block_id,
            replan_event_id: eventId,
          })
          .select("id")
          .single()
        if (error || !data) {
          persistenceError = error ?? { message: "assignment insert sem retorno" }
          break
        }
        insertedBlockIds.push((data as { id: string }).id)
      }
    }

    if (persistenceError) {
      // Compensacao: desfaz o parcial para o retry recomputar do mesmo
      // estado (sem pendencia duplicada nem perdida).
      Sentry.captureException(persistenceError, {
        extra: { feature: FEATURE, step: "assignment_persistence" },
      })
      for (const merge of appliedMerges) {
        await supabase
          .from("study_plan_daily_blocks")
          .update({ duration_minutes: merge.previous_duration })
          .eq("id", merge.block_id)
          .eq("user_id", userId)
          .eq("duration_minutes", merge.previous_duration + merge.minutes)
      }
      if (insertedBlockIds.length > 0) {
        await supabase
          .from("study_plan_daily_blocks")
          .delete()
          .in("id", insertedBlockIds)
          .eq("user_id", userId)
      }
      await supabase
        .from("study_plan_replan_events")
        .delete()
        .eq("id", eventId)
        .eq("user_id", userId)
      return {
        ran: false,
        reason: "persistence_error",
        eventId: null,
        pendingMinutes: result.totalPendingMinutes,
        pendingBlocks: result.pendingBlocks.length,
        distributedDays: 0,
        unscheduledMinutes: result.unscheduledMinutes,
        critical: result.critical,
        message:
          "Não foi possível salvar o reajuste. A pendência foi mantida e pode tentar de novo.",
      }
    }

    return {
      ran: true,
      reason: result.reason,
      eventId,
      pendingMinutes: result.totalPendingMinutes,
      pendingBlocks: result.pendingBlocks.length,
      distributedDays,
      unscheduledMinutes: result.unscheduledMinutes,
      critical: result.critical,
      message: buildReplanMessage(result.totalPendingMinutes, distributedDays),
    }
  } catch (error) {
    Sentry.captureException(error, {
      extra: { feature: FEATURE, step: "run_replanning", userId },
    })
    return {
      ran: false,
      reason: "error",
      eventId: null,
      pendingMinutes: 0,
      pendingBlocks: 0,
      distributedDays: 0,
      unscheduledMinutes: 0,
      critical: false,
      message: "Não foi possível recalcular o cronograma.",
    }
  }
}

function buildReplanMessage(pendingMinutes: number, distributedDays: number): string {
  const h = Math.floor(pendingMinutes / 60)
  const m = pendingMinutes % 60
  const time = h > 0 ? `${h}h${m > 0 ? `${m}min` : ""}` : `${m}min`
  return `Identificamos ${time} de estudos pendentes e redistribuímos para os próximos ${distributedDays} dia${distributedDays !== 1 ? "s" : ""}.`
}

// ---------------------------------------------------------------------------
// Conclusão manual do dia ("Marcar como concluído hoje")
// ---------------------------------------------------------------------------
// Decisão explícita do aluno: encerra o bloco mesmo parcial, perdoando a
// pendência restante. NÃO cria sessão, NÃO altera o histórico e NÃO soma o
// planejado ao tempo real estudado. O motor de replan ignora estes blocos
// (manuallyClosed) ao calcular pendências futuras.
export async function closeBlockManually(
  supabase: SupabaseClient,
  userId: string,
  blockId: string,
  plannedMinutes: number,
  realizedMinutes: number,
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (
      !blockId ||
      !Number.isFinite(plannedMinutes) ||
      !Number.isFinite(realizedMinutes) ||
      plannedMinutes < 0 ||
      realizedMinutes < 0
    ) {
      return { ok: false, error: "Dados do bloco inválidos." }
    }
    const today = todayKeyInSaoPaulo()
    const pending = pendingOf(Math.max(0, plannedMinutes), Math.max(0, realizedMinutes))

    // Resolve plano/item reais: sem isso nao ha como inserir um fechamento
    // valido (o insert legado sem study_plan_id/discipline_id falhava sempre
    // e o erro era engolido com ok:true).
    const loaded = await loadActivePlan(supabase, userId)
    const item = loaded?.items.find((i) => i.id === blockId) ?? null
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(blockId)

    const rpc = await callReplanRpc(supabase, "replan_close_block", {
      p_user_id: userId,
      p_block_id: isUuid && !item ? blockId : null,
      p_plan_id: loaded?.plan.id ?? null,
      p_item_id: item?.id ?? (isUuid ? blockId : null),
      p_today: today,
      p_planned_minutes: Math.round(plannedMinutes),
      p_pending_minutes: pending,
    })
    if (!rpc.missing) {
      if (rpc.error) {
        Sentry.captureException(rpc.error, { extra: { feature: FEATURE, step: "close_block_rpc" } })
        return { ok: false, error: "Erro ao concluir o bloco. Tente de novo." }
      }
      if (rpc.data === "closed" || rpc.data === "already_closed") return { ok: true }
      return { ok: false, error: "Bloco não encontrado para concluir." }
    }

    // ---- Legado conferido ----
    let block: { id: string; user_id: string; status: string; scheduled_date: string } | null =
      null
    if (isUuid && !item) {
      const { data, error } = await supabase
        .from("study_plan_daily_blocks")
        .select("id, user_id, status, scheduled_date")
        .eq("id", blockId)
        .eq("user_id", userId)
        .maybeSingle()
      if (error) return { ok: false, error: "Erro ao concluir o bloco. Tente de novo." }
      block = data as {
        id: string
        user_id: string
        status: string
        scheduled_date: string
      } | null
    }
    if (!block && (item || isUuid)) {
      const { data, error } = await supabase
        .from("study_plan_daily_blocks")
        .select("id, user_id, status, scheduled_date")
        .eq("user_id", userId)
        .eq("item_id", item?.id ?? blockId)
        .eq("scheduled_date", today)
        .order("execution_order", { ascending: true })
        .limit(1)
        .maybeSingle()
      if (error) return { ok: false, error: "Erro ao concluir o bloco. Tente de novo." }
      block = data as {
        id: string
        user_id: string
        status: string
        scheduled_date: string
      } | null
    }

    if (block) {
      // Retry idempotente: primeiro fechamento fica (data/pendencia originais).
      if (block.status === "CONCLUIDO_MANUAL" || block.status === "CONCLUIDO") {
        return { ok: true }
      }
      const { data, error } = await supabase
        .from("study_plan_daily_blocks")
        .update({
          status: "CONCLUIDO_MANUAL",
          manual_pending_minutes: pending,
          manual_close_at: new Date().toISOString(),
        })
        .eq("id", block.id)
        .eq("user_id", userId)
        .not("status", "in", '("CONCLUIDO_MANUAL","CONCLUIDO")')
        .select("id")
      if (error) return { ok: false, error: "Erro ao concluir o bloco. Tente de novo." }
      if (data && data.length > 0) return { ok: true }
      // CAS perdeu para um fechamento concorrente: confere o estado real.
      const { data: current, error: readError } = await supabase
        .from("study_plan_daily_blocks")
        .select("status")
        .eq("id", block.id)
        .eq("user_id", userId)
        .maybeSingle()
      if (
        !readError &&
        (current?.status === "CONCLUIDO_MANUAL" || current?.status === "CONCLUIDO")
      ) {
        return { ok: true }
      }
      return { ok: false, error: "Erro ao concluir o bloco. Tente de novo." }
    }

    if (!loaded || !item) {
      // Sem bloco persistido e sem item real do plano: sucesso seria falso.
      return { ok: false, error: "Bloco não encontrado para concluir." }
    }
    const { error: insertError } = await supabase.from("study_plan_daily_blocks").insert({
      user_id: userId,
      study_plan_id: loaded.plan.id,
      item_id: item.id,
      discipline_id: item.discipline_id,
      scheduled_date: today,
      duration_minutes: Math.max(1, Math.round(plannedMinutes)),
      execution_order: 1,
      status: "CONCLUIDO_MANUAL",
      origin: "BASE",
      manual_pending_minutes: pending,
      manual_close_at: new Date().toISOString(),
    })
    if (insertError) return { ok: false, error: "Erro ao concluir o bloco. Tente de novo." }
    return { ok: true }
  } catch (error) {
    Sentry.captureException(error, { extra: { feature: FEATURE, step: "close_block_manually" } })
    return { ok: false, error: error instanceof Error ? error.message : "Erro ao concluir o bloco." }
  }
}

// ---------------------------------------------------------------------------
// Desfazer (apenas reajustes não-críticos — janela segura)
// ---------------------------------------------------------------------------

export async function undoLastReplanning(
  supabase: SupabaseClient,
  userId: string,
  eventId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const rpc = await callReplanRpc(supabase, "replan_undo_event", {
      p_user_id: userId,
      p_event_id: eventId,
    })
    if (!rpc.missing) {
      if (rpc.error) {
        Sentry.captureException(rpc.error, { extra: { feature: FEATURE, step: "undo_rpc" } })
        return { ok: false, error: "Erro ao desfazer o reajuste. Tente de novo." }
      }
      // already_reverted = retry seguro apos sucesso (resposta perdida etc).
      if (rpc.data === "applied" || rpc.data === "already_reverted") return { ok: true }
      if (rpc.data === "critical") {
        return { ok: false, error: "Reajustes críticos não podem ser desfeitos." }
      }
      return { ok: false, error: "Evento não encontrado." }
    }

    // ---- Legado: mesmas etapas da RPC, conferidas. Sem transacao, uma
    // falha no meio deixa o evento nao-revertido e o retry refaz o restante
    // (delete/decremento/restauracao sao repetiveis sem duplicar). ----
    const { data: event, error: eventError } = await supabase
      .from("study_plan_replan_events")
      .select("id, user_id, critical, reverted_at, study_plan_id, details")
      .eq("id", eventId)
      .eq("user_id", userId)
      .maybeSingle()

    if (eventError) return { ok: false, error: "Erro ao desfazer o reajuste. Tente de novo." }
    if (!event) return { ok: false, error: "Evento não encontrado." }
    if (event.critical) return { ok: false, error: "Reajustes críticos não podem ser desfeitos." }
    if (event.reverted_at) return { ok: true }

    const details = (event.details ?? {}) as {
      merges?: { block_id: string; minutes: number; previous_duration?: number }[]
      deleted_future?: Record<string, unknown>[]
    }

    // So pendentes: bloco ja estudado/concluido nao some no desfazer.
    const { error: delError } = await supabase
      .from("study_plan_daily_blocks")
      .delete()
      .eq("replan_event_id", eventId)
      .eq("user_id", userId)
      .in("status", ["PENDENTE", "EM_ANDAMENTO"])
    if (delError) return { ok: false, error: delError.message }

    for (const merge of details.merges ?? []) {
      const { data: target, error: readError } = await supabase
        .from("study_plan_daily_blocks")
        .select("id, duration_minutes, status, origin")
        .eq("id", merge.block_id)
        .eq("user_id", userId)
        .maybeSingle()
      if (readError) return { ok: false, error: "Erro ao desfazer o reajuste. Tente de novo." }
      if (!target || target.status !== "PENDENTE") continue
      // Retry apos decremento ja aplicado (falha antes de marcar revertido):
      // duracao ja voltou ao valor anterior ao merge — nao decrementar de novo.
      if (
        typeof merge.previous_duration === "number" &&
        target.duration_minutes === merge.previous_duration
      ) {
        continue
      }
      if (target.duration_minutes <= merge.minutes) {
        const { error } = await supabase
          .from("study_plan_daily_blocks")
          .delete()
          .eq("id", merge.block_id)
          .eq("user_id", userId)
          .eq("status", "PENDENTE")
          .eq("duration_minutes", target.duration_minutes)
        if (error) return { ok: false, error: error.message }
      } else {
        const { error } = await supabase
          .from("study_plan_daily_blocks")
          .update({ duration_minutes: target.duration_minutes - merge.minutes })
          .eq("id", merge.block_id)
          .eq("user_id", userId)
          .eq("status", "PENDENTE")
          .eq("duration_minutes", target.duration_minutes)
        if (error) return { ok: false, error: error.message }
      }
    }

    // Restaura o futuro apagado pela puxada (snapshot no details).
    for (const row of details.deleted_future ?? []) {
      if (row["user_id"] !== userId || row["study_plan_id"] !== event.study_plan_id) continue
      const { error } = await supabase.from("study_plan_daily_blocks").insert({
        id: row["id"],
        user_id: userId,
        study_plan_id: event.study_plan_id,
        item_id: row["item_id"] ?? null,
        discipline_id: row["discipline_id"],
        scheduled_date: row["scheduled_date"],
        duration_minutes: row["duration_minutes"],
        execution_order: row["execution_order"] ?? 0,
        status: row["status"] ?? "PENDENTE",
        origin: row["origin"] ?? "REAJUSTE",
        source_block_id: row["source_block_id"] ?? null,
        replan_event_id: row["replan_event_id"] ?? null,
        manual_pending_minutes: row["manual_pending_minutes"] ?? 0,
        manual_close_at: row["manual_close_at"] ?? null,
      })
      // 23505 = ja restaurado (retry) ou redistribuicao equivalente existe.
      if (error && error.code !== "23505") return { ok: false, error: error.message }
    }

    const { data: updated, error: updError } = await supabase
      .from("study_plan_replan_events")
      .update({ reverted_at: new Date().toISOString() })
      .eq("id", eventId)
      .eq("user_id", userId)
      .is("reverted_at", null)
      .select("id")
    if (updError) return { ok: false, error: updError.message }
    if (!updated || updated.length === 0) {
      // Corrida: outro desfazer marcou primeiro — estado final e o desejado.
      const { data: current } = await supabase
        .from("study_plan_replan_events")
        .select("reverted_at")
        .eq("id", eventId)
        .eq("user_id", userId)
        .maybeSingle()
      if (current?.reverted_at) return { ok: true }
      return { ok: false, error: "Erro ao desfazer o reajuste. Tente de novo." }
    }

    return { ok: true }
  } catch (error) {
    Sentry.captureException(error, { extra: { feature: FEATURE, step: "undo_replanning" } })
    return { ok: false, error: "Erro ao desfazer o reajuste." }
  }
}

// ---------------------------------------------------------------------------
// Informações para a interface (banner + painel de pendências)
// ---------------------------------------------------------------------------

export interface ReplanInfoPayload {
  enabled: boolean
  replanPaused: boolean
  sanityInvalid: boolean
  todayStr: string
  dailyBlocks: Record<string, ReplanUiBlock[]>
  pendingByDiscipline: { disciplineId: string; disciplineName: string; pendingMinutes: number }[]
  totalPendingMinutes: number
  unscheduledMinutes: number
  lastEvent: {
    id: string
    createdAt: string
    reason: string
    pendingMinutes: number
    distributedDays: number
    critical: boolean
    revertedAt: string | null
    message: string
  } | null
  hasPlan: boolean
}

export interface ReplanUiBlock {
  id: string
  itemId: string | null
  disciplineId: string
  disciplineName: string
  durationMinutes: number
  executionOrder: number
  origin: string
  status: string
  manuallyClosed: boolean
  manualPendingMinutes: number
}

export async function getReplanInfo(
  supabase: SupabaseClient,
  userId: string,
  availability: ReplanAvailability,
  autoEnabled: boolean,
): Promise<ReplanInfoPayload> {
  const todayKey = todayKeyInSaoPaulo()
  const empty: ReplanInfoPayload = {
    enabled: autoEnabled,
    replanPaused: REPLAN_MAINTENANCE_PAUSED,
    sanityInvalid: false,
    todayStr: todayKey,
    dailyBlocks: {},
    pendingByDiscipline: [],
    totalPendingMinutes: 0,
    unscheduledMinutes: 0,
    lastEvent: null,
    hasPlan: false,
  }

  try {
    const loaded = await loadActivePlan(supabase, userId)
    if (!loaded) return empty
    const { plan, items } = loaded

    // Fase 2D: falha ao garantir a janela nao vira "sem plano/sem pendencia"
    // — registra e le o que ja existe; a escrita tenta de novo no proximo load.
    try {
      await ensureDailyWindow(supabase, userId, plan, items, todayKey, availability)
    } catch (ensureError) {
      Sentry.captureException(ensureError, {
        extra: { feature: FEATURE, step: "get_replan_info_ensure_window" },
      })
    }

    const windowBlocks = await loadWindowBlocks(
      supabase,
      plan.id,
      addDaysToKey(todayKey, -REPLAN_LOOKBACK_DAYS),
      addDaysToKey(todayKey, REPLAN_FORWARD_DAYS),
    )

    const dailyBlocks: Record<string, ReplanUiBlock[]> = {}
    const disciplineNameById = new Map(items.map((i) => [i.discipline_id, i.discipline_name]))

    for (const row of windowBlocks) {
      if (row.scheduled_date < todayKey) continue
      const list = dailyBlocks[row.scheduled_date] ?? []
      list.push({
        id: row.id,
        itemId: row.item_id,
        disciplineId: row.discipline_id,
        disciplineName: disciplineNameById.get(row.discipline_id) ?? "Disciplina",
        durationMinutes: row.duration_minutes,
        executionOrder: row.execution_order,
        origin: row.origin,
        status: row.status,
        manuallyClosed: row.status === "CONCLUIDO_MANUAL",
        manualPendingMinutes: row.manual_pending_minutes || 0,
      })
      dailyBlocks[row.scheduled_date] = list
    }

    const pastBlocks: ReplanBlock[] = windowBlocks
      .filter((r) => r.scheduled_date < todayKey)
      .map((row) => ({
        blockId: row.id,
        itemId: row.item_id,
        disciplineId: row.discipline_id,
        disciplineName: disciplineNameById.get(row.discipline_id) ?? "Disciplina",
        scheduledDate: row.scheduled_date,
        durationMinutes: row.duration_minutes,
        executionOrder: row.execution_order,
        origin: row.origin as ReplanBlock["origin"],
        status: row.status as ReplanBlockStatus,
        manuallyClosed: row.status === "CONCLUIDO_MANUAL",
        sourceBlockId: row.source_block_id,
      }))

    const futureBlocks: ReplanBlock[] = windowBlocks
      .filter((r) => r.scheduled_date > todayKey)
      .map((row) => ({
        blockId: row.id,
        itemId: row.item_id,
        disciplineId: row.discipline_id,
        disciplineName: disciplineNameById.get(row.discipline_id) ?? "Disciplina",
        scheduledDate: row.scheduled_date,
        durationMinutes: row.duration_minutes,
        executionOrder: row.execution_order,
        origin: row.origin as ReplanBlock["origin"],
        status: row.status as ReplanBlockStatus,
        manuallyClosed: row.status === "CONCLUIDO_MANUAL",
        sourceBlockId: row.source_block_id,
      }))

    const sessions = await loadSessions(supabase, userId, plan.generated_at || plan.created_at)
    const pendings = computePendingBlocks(pastBlocks, sessions, futureBlocks)

    const { data: event } = await supabase
      .from("study_plan_replan_events")
      .select("id, created_at, reason, pending_minutes, redistributed_days, critical, reverted_at")
      .eq("user_id", userId)
      .eq("study_plan_id", plan.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    const byDiscipline = new Map<
      string,
      { disciplineId: string; disciplineName: string; pendingMinutes: number }
    >()
    for (const p of pendings) {
      const e = byDiscipline.get(p.disciplineId) ?? {
        disciplineId: p.disciplineId,
        disciplineName: p.disciplineName,
        pendingMinutes: 0,
      }
      e.pendingMinutes += p.pendingMinutes
      byDiscipline.set(p.disciplineId, e)
    }

    const totalPending = [...byDiscipline.values()].reduce((acc, d) => acc + d.pendingMinutes, 0)

    // -----------------------------------------------------------------------
    // SANITY CHECK (exibição): a pendência exibida NUNCA pode exceder o total
    // planejado dos blocos raiz no passado (soma de planejado − realizado de
    // cada obrigação original). Se exceder, os dados estão duplicados/corrompidos:
    // NÃO exibimos o número absurdo — mostramos "Pendências em análise" e
    // registramos a auditoria NO SERVIDOR (contagens e IDs de blocos; sem
    // dados pessoais além do id interno do usuário).
    // -----------------------------------------------------------------------
    const roots = pastBlocks.filter(
      (b) => b.origin === "BASE" && !b.sourceBlockId && !b.manuallyClosed,
    )
    const plausibleMaxPending = roots.reduce((acc, b) => acc + b.durationMinutes, 0)
    const sanityInvalid =
      totalPending > plausibleMaxPending || totalPending < 0 || plausibleMaxPending < 0

    // Evento antigo com pendência impossível (gerado pelo bug) é considerado
    // OBSOLETO: nunca exibir "Identificamos 457h54min..." como se fosse real.
    const staleEvent = !!event && (event.pending_minutes ?? 0) > plausibleMaxPending

    if (sanityInvalid) {
      const duplicatedSources = new Map<string, number>()
      for (const b of windowBlocks) {
        if (!b.source_block_id) continue
        duplicatedSources.set(
          b.source_block_id,
          (duplicatedSources.get(b.source_block_id) ?? 0) + 1,
        )
      }
      const orphanRedist = windowBlocks.filter((b) => b.origin !== "BASE" && !b.source_block_id)
      const rootKeys = new Map<string, number>()
      for (const b of roots) {
        const k = b.itemId ? `${b.itemId}|${b.scheduledDate}` : b.blockId
        rootKeys.set(k, (rootKeys.get(k) ?? 0) + 1)
      }
      Sentry.captureMessage("Replan: pendência exibida inconsistente (auditoria)", {
        level: "error",
        extra: {
          feature: FEATURE,
          userId,
          totalPendingMinutes: totalPending,
          plausibleMaxPending,
          plannedTotalMinutes: roots.reduce((acc, b) => acc + b.durationMinutes, 0),
          pastBlockCount: pastBlocks.length,
          rootBlockCount: roots.length,
          duplicateRootBlocks: [...rootKeys.values()].filter((n) => n > 1).length,
          futureBlockCount: futureBlocks.length,
          orphanRedistBlocks: orphanRedist.length,
          redistBlocksWithDuplicateSource: [...duplicatedSources.values()].filter((n) => n > 1)
            .length,
          duplicatedSourceBlockIds: [...duplicatedSources.entries()]
            .filter(([, n]) => n > 1)
            .map(([id]) => id),
          orphanRedistBlockIds: orphanRedist.map((b) => b.id),
        },
      })
    }

    return {
      enabled: autoEnabled,
      replanPaused: REPLAN_MAINTENANCE_PAUSED,
      sanityInvalid,
      todayStr: todayKey,
      dailyBlocks,
      pendingByDiscipline: sanityInvalid
        ? []
        : [...byDiscipline.values()].sort((a, b) => b.pendingMinutes - a.pendingMinutes),
      totalPendingMinutes: sanityInvalid ? 0 : totalPending,
      unscheduledMinutes: 0,
      lastEvent: !sanityInvalid && !staleEvent && event
        ? {
            id: event.id,
            createdAt: event.created_at,
            reason: event.reason,
            pendingMinutes: event.pending_minutes,
            distributedDays: event.redistributed_days,
            critical: event.critical,
            revertedAt: event.reverted_at,
            message: buildReplanMessage(event.pending_minutes, event.redistributed_days),
          }
        : null,
      hasPlan: true,
    }
  } catch (error) {
    Sentry.captureException(error, { extra: { feature: FEATURE, step: "get_replan_info" } })
    return empty
  }
}

// ---------------------------------------------------------------------------
// Preferência "Reajustar automaticamente meu cronograma" (ON/OFF)
// ---------------------------------------------------------------------------

export async function getAutoReplanPreference(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("profiles")
    .select("preferences")
    .eq("id", userId)
    .maybeSingle()

  // Fase 2D: erro de leitura nao vira "padrao ON" (dispararia replan contra
  // a preferencia real do usuario).
  if (error) {
    throw new Error(`replan-preference-unavailable: ${error.message ?? "profile read error"}`)
  }
  const preferences = (data as { preferences?: Record<string, unknown> | null } | null)?.preferences
  const value = preferences?.["adaptive_replan"]
  if (value === undefined || value === null) return true // padrão ON
  return value === true || value === "true"
}

export async function setAutoReplanPreference(
  supabase: SupabaseClient,
  userId: string,
  enabled: boolean,
): Promise<{ ok: boolean; error?: string }> {
  try {
    // RPC com jsonb_set: nao apaga outras chaves de preferences em corrida.
    const rpc = await callReplanRpc(supabase, "replan_set_auto_preference", {
      p_user_id: userId,
      p_enabled: enabled,
    })
    if (!rpc.missing) {
      if (rpc.error) {
        return { ok: false, error: rpcErrorMessage(rpc.error, "Erro ao salvar preferência.") }
      }
      return rpc.data === true
        ? { ok: true }
        : { ok: false, error: "Perfil não encontrado." }
    }

    const { data: profile, error: readError } = await supabase
      .from("profiles")
      .select("preferences")
      .eq("id", userId)
      .maybeSingle()
    // Fase 2D: sem ler, o update sobrescreveria preferences inteiro.
    if (readError) return { ok: false, error: readError.message }
    if (!profile) return { ok: false, error: "Perfil não encontrado." }

    const preferences =
      (profile as { preferences?: Record<string, unknown> | null }).preferences ?? {}
    const { data: updated, error } = await supabase
      .from("profiles")
      .update({ preferences: { ...preferences, adaptive_replan: enabled } })
      .eq("id", userId)
      .select("id")

    if (error) return { ok: false, error: error.message }
    if (!updated || updated.length === 0) return { ok: false, error: "Perfil não encontrado." }
    return { ok: true }
  } catch (error) {
    Sentry.captureException(error, { extra: { feature: FEATURE, step: "set_preference" } })
    return { ok: false, error: "Erro ao salvar preferência." }
  }
}

// ---------------------------------------------------------------------------
// Puxar Pendência para Hoje (Ação Manual Explícita)
// ---------------------------------------------------------------------------

export async function pullPendingToToday(
  supabase: SupabaseClient,
  userId: string,
  disciplineId?: string,
  availability?: ReplanAvailability,
): Promise<{ ok: boolean; message?: string; error?: string; reconcileOk?: boolean }> {
  try {
    const todayKey = todayKeyInSaoPaulo()
    const avail = availability ?? DEFAULT_AVAILABILITY

    // 1. Bloqueio em dia de plantão
    if (!isStudyDate(todayKey, avail)) {
      return {
        ok: false,
        error: "Hoje está configurado como plantão/folga. O sistema não agenda estudos obrigatórios em dias de plantão.",
      }
    }

    const loaded = await loadActivePlan(supabase, userId)
    if (!loaded) return { ok: false, error: "Nenhum plano ativo encontrado." }
    const { plan, items } = loaded

    // Janela garantida (best-effort registrado): a pendencia e calculada dos
    // blocos existentes mesmo se a escrita da janela falhar agora.
    try {
      await ensureDailyWindow(supabase, userId, plan, items, todayKey, avail)
    } catch (ensureError) {
      Sentry.captureException(ensureError, {
        extra: { feature: FEATURE, step: "pull_pending_ensure_window" },
      })
    }

    // 2. Pendencias por bloco-origem (nao so agregado por disciplina): cada
    // bloco puxado carrega source_block_id, entao nao duplica nem renasce.
    // Redistribuido para HOJE conta como ja puxado (segunda puxada no mesmo
    // dia nao duplica); futuro redistribuido tambem abate.
    const windowBlocks = await loadWindowBlocks(
      supabase,
      plan.id,
      addDaysToKey(todayKey, -REPLAN_LOOKBACK_DAYS),
      addDaysToKey(todayKey, REPLAN_FORWARD_DAYS),
    )
    const disciplineNameById = new Map(items.map((i) => [i.discipline_id, i.discipline_name]))
    const toReplanBlock = (row: DailyBlockRow): ReplanBlock => ({
      blockId: row.id,
      itemId: row.item_id,
      disciplineId: row.discipline_id,
      disciplineName: disciplineNameById.get(row.discipline_id) ?? "Disciplina",
      scheduledDate: row.scheduled_date,
      durationMinutes: row.duration_minutes,
      executionOrder: row.execution_order,
      origin: row.origin as ReplanBlock["origin"],
      status: row.status as ReplanBlockStatus,
      manuallyClosed: row.status === "CONCLUIDO_MANUAL",
      sourceBlockId: row.source_block_id,
    })
    const pastBlocks = windowBlocks.filter((r) => r.scheduled_date < todayKey).map(toReplanBlock)
    const redistributedBlocks = windowBlocks
      .filter((r) => r.scheduled_date >= todayKey && r.origin !== "BASE")
      .map(toReplanBlock)
    const sessions = await loadSessions(supabase, userId, plan.generated_at || plan.created_at)
    let pendings = computePendingBlocks(pastBlocks, sessions, redistributedBlocks)
    if (disciplineId) pendings = pendings.filter((p) => p.disciplineId === disciplineId)
    pendings = pendings.filter((p) => p.pendingMinutes > 0)

    if (pendings.length === 0) {
      return { ok: false, error: "Nenhuma pendência encontrada para antecipar." }
    }

    const targets = pendings.map((p) => ({
      source_block_id: p.blockId,
      item_id: p.itemId,
      discipline_id: p.disciplineId,
      discipline_name: p.disciplineName,
      minutes: p.pendingMinutes,
    }))
    const totalMinutes = targets.reduce((acc, t) => acc + t.minutes, 0)
    const disciplineNames = [...new Set(targets.map((t) => t.discipline_name))]
    const fingerprint = replanOperationFingerprint([
      "manual_pull",
      plan.id,
      todayKey,
      ...targets.map((t) => `${t.source_block_id}|${t.minutes}`),
    ])
    const eventPayload = {
      pending_minutes: totalMinutes,
      pending_blocks: targets.length,
      details: {
        kind: "manual_pull",
        operation_fingerprint: fingerprint,
        targets: targets.map(({ source_block_id, discipline_id, minutes }) => ({
          source_block_id,
          discipline_id,
          minutes,
        })),
      },
    }

    const rpc = await callReplanRpc(supabase, "replan_pull_pending", {
      p_user_id: userId,
      p_plan_id: plan.id,
      p_today: todayKey,
      p_event: eventPayload,
      p_targets: targets,
    })

    let pulledMinutes = 0
    if (!rpc.missing) {
      if (rpc.error) {
        Sentry.captureException(rpc.error, {
          extra: { feature: FEATURE, step: "pull_pending_rpc" },
        })
        return {
          ok: false,
          error: "Não foi possível puxar a pendência. Nada foi alterado; tente de novo.",
        }
      }
      const data = rpc.data as { duplicate?: boolean; pulled_minutes?: number } | null
      // duplicate = mesma puxada ja aplicada (corrida/retry): estado desejado.
      pulledMinutes = data?.duplicate ? totalMinutes : (data?.pulled_minutes ?? 0)
      if (pulledMinutes <= 0) {
        return { ok: false, error: "Nenhuma pendência encontrada para antecipar." }
      }
    } else {
      // ---- Legado com compensacao: snapshot do futuro, evento, insert de
      // hoje conferido (com user_id/source) e SO DEPOIS delete do futuro.
      // Qualquer falha desfaz o parcial; pendencia nunca some. ----
      const sourceIds = targets.map((t) => t.source_block_id)
      const { data: futureRows, error: futureError } = await supabase
        .from("study_plan_daily_blocks")
        .select(
          "id, user_id, study_plan_id, item_id, discipline_id, scheduled_date, duration_minutes, execution_order, status, origin, source_block_id, replan_event_id, manual_pending_minutes, manual_close_at",
        )
        .eq("user_id", userId)
        .eq("study_plan_id", plan.id)
        .gt("scheduled_date", todayKey)
        .in("origin", ["REAJUSTE", "CRITICO"])
        .eq("status", "PENDENTE")
        .in("source_block_id", sourceIds)
      if (futureError) {
        return {
          ok: false,
          error: "Não foi possível puxar a pendência. Nada foi alterado; tente de novo.",
        }
      }
      const deletedFuture = (futureRows ?? []) as Record<string, unknown>[]

      const { data: todayBlocksData, error: todayError } = await supabase
        .from("study_plan_daily_blocks")
        .select("execution_order")
        .eq("study_plan_id", plan.id)
        .eq("scheduled_date", todayKey)
      if (todayError) {
        return {
          ok: false,
          error: "Não foi possível puxar a pendência. Nada foi alterado; tente de novo.",
        }
      }
      let nextOrder =
        (todayBlocksData ?? []).reduce(
          (max, b) => Math.max(max, (b as { execution_order?: number }).execution_order || 0),
          0,
        ) + 1

      const { data: eventRow, error: eventError } = await supabase
        .from("study_plan_replan_events")
        .insert({
          user_id: userId,
          study_plan_id: plan.id,
          trigger: "MANUAL",
          reason: "manual_pull",
          pending_minutes: totalMinutes,
          pending_blocks: targets.length,
          redistributed_days: 1,
          unscheduled_minutes: 0,
          critical: false,
          details: { ...eventPayload.details, deleted_future: deletedFuture },
        })
        .select("id")
        .single()
      if (eventError || !eventRow) {
        Sentry.captureException(eventError ?? new Error("pull event sem retorno"), {
          extra: { feature: FEATURE, step: "pull_pending_event" },
        })
        return {
          ok: false,
          error: "Não foi possível puxar a pendência. Nada foi alterado; tente de novo.",
        }
      }
      const eventId = (eventRow as { id: string }).id

      const insertedIds: string[] = []
      let pullError: { message?: string } | null = null
      for (const target of targets) {
        const { data, error } = await supabase
          .from("study_plan_daily_blocks")
          .insert({
            user_id: userId,
            study_plan_id: plan.id,
            item_id: target.item_id,
            discipline_id: target.discipline_id,
            scheduled_date: todayKey,
            duration_minutes: target.minutes,
            execution_order: nextOrder++,
            origin: "REAJUSTE",
            status: "PENDENTE",
            source_block_id: target.source_block_id,
            replan_event_id: eventId,
          })
          .select("id")
          .single()
        if (error || !data) {
          pullError = error ?? { message: "pull insert sem retorno" }
          break
        }
        insertedIds.push((data as { id: string }).id)
        pulledMinutes += target.minutes
      }

      if (!pullError && deletedFuture.length > 0) {
        const { error } = await supabase
          .from("study_plan_daily_blocks")
          .delete()
          .in(
            "id",
            deletedFuture.map((r) => r["id"] as string),
          )
          .eq("user_id", userId)
          .eq("status", "PENDENTE")
        if (error) pullError = error
      }

      if (pullError) {
        Sentry.captureException(pullError, {
          extra: { feature: FEATURE, step: "pull_pending_legacy" },
        })
        // Compensacao: remove hoje inserido, restaura futuro apagado, apaga evento.
        if (insertedIds.length > 0) {
          await supabase
            .from("study_plan_daily_blocks")
            .delete()
            .in("id", insertedIds)
            .eq("user_id", userId)
        }
        for (const row of deletedFuture) {
          await supabase.from("study_plan_daily_blocks").insert(row)
        }
        await supabase
          .from("study_plan_replan_events")
          .delete()
          .eq("id", eventId)
          .eq("user_id", userId)
        return {
          ok: false,
          error: "Não foi possível puxar a pendência. Nada foi alterado; tente de novo.",
        }
      }
    }

    // Sincronizar planejamento semanal (best-effort sinalizado, sem reverter).
    const { reconcileWeeklyPlan } = await import("@/application/study-plan/weekly-planner.service")
    let reconcileOk = true
    try {
      await reconcileWeeklyPlan(supabase, userId, avail)
    } catch (reconcileError) {
      reconcileOk = false
      Sentry.captureException(reconcileError, {
        extra: { feature: FEATURE, step: "pull_pending_reconcile" },
      })
    }

    return {
      ok: true,
      message: `Pendência de ${disciplineNames.join(", ")} (${pulledMinutes}min) puxada para hoje com sucesso!`,
      reconcileOk,
    }
  } catch (error) {
    Sentry.captureException(error, { extra: { feature: FEATURE, step: "pull_pending_to_today" } })
    return { ok: false, error: "Erro ao antecipar pendência para hoje." }
  }
}
