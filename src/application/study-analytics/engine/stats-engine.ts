// =============================================================================
// STATS ENGINE — Motor puro e determinístico de estatísticas de estudo.
// Regras:
//   - Syntaxe TypeScript "erasable" (sem enums, sem parameter properties).
//   - A1: clamp/tempo/acurácia vêm da fonte única `../metrics.ts` — o motor
//     não tem fórmula própria de percentual nem de duração.
//   - Todos os cálculos dependem do par (now, timezone) passado explicitamente.
//   - Fórmulas documentadas em cada bloco (seção "FÓRMULA").
// =============================================================================

import { accuracyPercentage, clampCount, percentOf, sessionMinutes } from "../metrics"

export const DEFAULT_TIMEZONE = "America/Sao_Paulo"

// ---------------------------------------------------------------------------
// TIPOS
// ---------------------------------------------------------------------------

export interface SessionRecord {
  id: string
  disciplineId: string | null
  disciplineName: string | null
  disciplineArea: string | null
  startedAt: string
  finishedAt: string | null
  durationMinutes: number
  activeMinutes: number | null
  pausedMinutes: number | null
  completed: boolean
  interrupted: boolean
  focusScore: number | null
  energyLevel: number | null
  difficulty: number | null
  studyType: string | null
  studySource: string | null
  pagesRead: number
  questionsAnswered: number
  questionsCorrect: number
  flashcardsReviewed: number
  topicName: string | null
  focusPercentage: number | null
  plannedMinutes: number | null
  notes: string | null
  focusSound: string | null
}

export interface QuestionAttemptRecord {
  id: string
  questionId: string | null
  disciplineId: string | null
  correct: boolean
  answeredAt: string | null
  /**
   * S1.2 — origem da tentativa (ex. "SIMULADO", "MANUAL"). Único vínculo
   * existente entre attempts standalone e tipo de estudo; question_attempts
   * não tem study_type nem sessão. Ausente = não atribuível a um filtro.
   */
  attemptSource?: string | null
}

export interface DisciplineMeta {
  id: string
  name: string
  area: string | null
}

export interface UserDisciplineInput {
  disciplineId: string
  status: string | null
  /** P0-1: cobertura real por tópicos do concurso ativo (quando disponível). */
  topicsTotal?: number
  topicsCompleted?: number
}

export interface ReviewItemRow {
  id: string
  disciplineId: string | null
  status: string | null
  nextReviewAt: string | null
}

export interface PlanItemRow {
  dayOfWeek: number
  durationMinutes: number
  disciplineId: string | null
}

export interface ActivePlan {
  weeklyHours: number | null
  weeklyQuestions: number | null
  weeklyDays: number | null
  /**
   * S1.3 — origem da meta (mesmo vocabulário do Planejamento):
   * "configured" = veio de profiles.weekly_study_hours (valor do usuário);
   * "suggested" = derivada da soma dos itens do plano (não configurada).
   * Opcional por compatibilidade com fixtures existentes (ausência = sem info).
   */
  weeklyHoursSource?: "configured" | "suggested" | null
  items: PlanItemRow[]
}

export interface DailyBucket {
  date: string
  minutes: number
  activeMinutes: number
  pausedMinutes: number
  sessions: number
  completedSessions: number
  interruptedSessions: number
  pages: number
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
  flashcards: number
  focusSum: number
  focusCount: number
  focusAvg: number | null
  attempts: number
}

export interface SessionStatistics {
  total: number
  completed: number
  interrupted: number
  averageMinutes: number
  longestMinutes: number
  shortestMinutes: number
  averageActiveMinutes: number
}

export interface TimeCardStatistics {
  todayMinutes: number
  weekMinutes: number
  monthMinutes: number
  last7Minutes: number
  last30Minutes: number
  last90Minutes: number
  totalMinutes: number
  studiedDayCount: number
  avgPerStudiedDay: number
  avgPerPeriodDay: number
  bestDay: { date: string; minutes: number } | null
  worstDay: { date: string; minutes: number } | null
}

export interface StreakStatistics {
  current: number
  currentEndsToday: boolean
  longest: number
}

export interface FocusStatistics {
  average: number | null
  averagePct: number | null
  best: number | null
  worst: number | null
  totalActiveMinutes: number
  totalPausedMinutes: number
  activeRatio: number | null
}

export interface PagesStatistics {
  totalPages: number
  pagesPerActiveHour: number
  pagesPerSession: number
}

export interface DisciplineStat {
  disciplineId: string
  name: string
  area: string | null
  minutes: number
  activeMinutes: number
  sessions: number
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
  accuracyTrend: number | null
  trendDirection: "UP" | "DOWN" | "STABLE"
  focusAvg: number | null
  pages: number
  flashcards: number
  lastStudiedDate: string | null
  daysSinceLastStudy: number | null
  firstHalfMinutes: number
  secondHalfMinutes: number
  attentionScore: number
  attentionReasons: string[]
  classification: "DOMINADO" | "EM_DESENVOLVIMENTO" | "ATENCAO" | "CRITICO"
  classificationSeason?: string
  shareOfTotalMinutes: number
}

export interface TopicStat {
  topicName: string
  disciplineId: string
  disciplineName: string
  minutes: number
  sessions: number
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
  focusAvg: number | null
  pages: number
  lastStudiedDate: string | null
  daysSinceLastStudy: number | null
  classification: "DOMINADO" | "EM_DESENVOLVIMENTO" | "ATENCAO" | "CRITICO"
}

export interface HourBucket {
  period: "MADRUGADA" | "MANHA" | "TARDE" | "NOITE"
  label: string
  minutes: number
  activeMinutes: number
  sessions: number
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
  focusAvg: number | null
  best: boolean
}

export interface ComparisonRow {
  id: string
  label: string
  detail: string
  metrics: {
    minutes: MetricComparison
    questions: MetricComparison
    accuracy: MetricComparison
    focus: MetricComparison
    pages: MetricComparison
    sessions: MetricComparison
    days: MetricComparison
  }
}

export interface MetricComparison {
  current: number | null
  previous: number | null
  delta: number | null
  deltaPct: number | null
}

export interface PlanningSeriesPoint {
  date: string
  weekday: number
  plannedMinutes: number
  actualMinutes: number
  actualSessions: number
}

export interface PlanningStatistics {
  hasPlan: boolean
  weeklyTargetMinutes: number
  weeklyTargetQuestions: number
  weeklyTargetDays: number
  /** S1.3 — repassa ActivePlan.weeklyHoursSource (null/ausente sem plano). Opcional por compatibilidade. */
  weeklyTargetSource?: "configured" | "suggested" | null
  actualWeekMinutes: number
  actualWeekQuestions: number
  actualWeekDays: number
  adherencePct: number | null
  series: PlanningSeriesPoint[]
}

export interface RevisionDisciplineStat {
  disciplineId: string
  name: string
  overdue: number
  dueSoon: number
  total: number
}

export interface RevisionStatistics {
  totalPending: number
  overdue: number
  dueToday: number
  upcoming: number
  completedLast30: number
  completionRate: number | null
  byDiscipline: RevisionDisciplineStat[]
}

export interface EditalDisciplineStat {
  disciplineId: string
  name: string
  area: string | null
  status: string
  studiedMinutes: number
  daysSinceLastStudy: number | null
  /** P0-1: cobertura por tópicos desta disciplina (quando o concurso tem tópicos). */
  topicsTotal?: number
  topicsCompleted?: number
}

export interface EditalCoverage {
  total: number
  completed: number
  studying: number
  revising: number
  notStarted: number
  percentage: number
  /** P0-1: totais reais de tópicos (0 quando o edital ainda não tem tópicos). */
  topicsTotal: number
  topicsCompleted: number
  byDiscipline: EditalDisciplineStat[]
}

export interface ProductivityBreakdown {
  activeRatioScore: number
  accuracyScore: number
  focusScore: number
  consistencyScore: number
}

/**
 * Fase H: pesos REALMENTE usados no índice. Com < 5 questões a acurácia fica
 * fora e o índice passa a 40/45/15 — a tela mostrava sempre "30%/20%/10%".
 * `hasFocus`/`hasAccuracy` dizem se o componente tinha dado (sem dado, a tela
 * mostra "—" em vez de "0%").
 */
export interface ProductivityWeights {
  activeRatio: number
  accuracy: number | null
  focus: number
  consistency: number
  hasAccuracy: boolean
  hasFocus: boolean
}

export interface ProductivityStatistics {
  score: number | null
  breakdown: ProductivityBreakdown
  weights?: ProductivityWeights
}

export interface Insight {
  id: string
  severity: "positive" | "info" | "warning" | "danger"
  title: string
  message: string
}

export interface PriorityItem {
  disciplineId: string
  name: string
  area: string | null
  score: number
  reasons: string[]
  action: string
}

export interface ReportRow {
  id: string
  label: string
  current: string
  previous: string
  deltaLabel: string
  positive: boolean
}

export interface QuestionTrendPoint {
  date: string
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
}

// ---------------------------------------------------------------------------
// CONFIG / RÓTULOS
// ---------------------------------------------------------------------------

export const CLASSIFICATION_LABELS: Record<string, string> = {
  DOMINADO: "Dominado",
  EM_DESENVOLVIMENTO: "Em desenvolvimento",
  ATENCAO: "Atenção",
  CRITICO: "Crítico",
}

export const CLASSIFICATION_EMOJI: Record<string, string> = {
  DOMINADO: "🟢",
  EM_DESENVOLVIMENTO: "🟡",
  ATENCAO: "🟠",
  CRITICO: "🔴",
}

export const STUDY_TYPE_LABELS: Record<string, string> = {
  TEORIA: "Teoria",
  QUESTOES: "Questões",
  REVISAO: "Revisão",
  RESUMO: "Resumo",
  MAPA_MENTAL: "Mapa mental",
  FLASHCARDS: "Flashcards",
  VIDEOAULA: "Videoaula",
  AUDIO: "Áudio",
  AULA_VIVO: "Aula ao vivo",
  LEITURA: "Leitura",
  LEI_SECA: "Lei seca",
  JURISPRUDENCIA: "Jurisprudência",
  INFORMATIVOS: "Informativo",
  DOUTRINA: "Doutrina",
  SIMULADO: "Simulado",
  MONITORIA: "Monitoria",
  ESTUDO_IA: "Estudo com IA",
  DISCUSSAO: "Discussão",
  OUTRO: "Outro",
}

export const WEEKDAY_LABELS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"]

export const WEEKDAY_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]

// ---------------------------------------------------------------------------
// UTILITÁRIOS DE DATA (sempre em função de timezone explícito)
// ---------------------------------------------------------------------------

function pad2(n: number): string {
  return n < 10 ? "0" + n : String(n)
}

export function dateKeyFromYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`
}

/** Extrai { ano, mês, dia, hora, minuto } de um ISO em um timezone. */
export function localParts(
  iso: string | null | undefined,
  timezone: string = DEFAULT_TIMEZONE,
): { year: number; month: number; day: number; hour: number; minute: number } | null {
  if (!iso) return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(d)
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ""
    const year = Number(get("year"))
    const month = Number(get("month"))
    const day = Number(get("day"))
    const hour = Number(get("hour"))
    const minute = Number(get("minute"))
    if (!year || !month || !day) return null
    return { year, month, day, hour, minute }
  } catch {
    return null
  }
}

/** "YYYY-MM-DD" no timezone indicado. */
export function dateKeyOf(
  iso: string | null | undefined,
  timezone: string = DEFAULT_TIMEZONE,
): string | null {
  const p = localParts(iso, timezone)
  if (!p) return null
  return dateKeyFromYmd(p.year, p.month, p.day)
}

/** Converte "YYYY-MM-DD" em Date UTC-meia-noite (para aritmética pura). */
export function keyToDate(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null
  }
  return d
}

/** Soma n dias (positivo ou negativo) a uma chave de data. */
export function addDaysToKey(key: string, n: number): string | null {
  const d = keyToDate(key)
  if (!d) return null
  d.setUTCDate(d.getUTCDate() + n)
  return dateKeyFromYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

/** Número de dias entre duas chaves (b - a). */
export function daysBetweenKeys(a: string, b: string): number {
  const da = keyToDate(a)
  const db = keyToDate(b)
  if (!da || !db) return NaN
  return Math.round((db.getTime() - da.getTime()) / 86400000)
}

/** Chave de hoje, no timezone indicado. */
export function todayKey(now: Date, timezone: string = DEFAULT_TIMEZONE): string {
  const p = localParts(now.toISOString(), timezone)
  return p ? dateKeyFromYmd(p.year, p.month, p.day) : now.toISOString().slice(0, 10)
}

/** Chaves das últimas count datas (count-1 .. 0), incluindo hoje no final. */
export function lastNDays(count: number, now: Date, timezone: string = DEFAULT_TIMEZONE): string[] {
  const today = todayKey(now, timezone)
  const keys: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const k = addDaysToKey(today, -i)
    if (k) keys.push(k)
  }
  return keys
}

/** Início da semana (0=Dom, 1=Seg, etc.) daquela data. */
export function weekStartKeyOf(key: string, weekStartDay: number = 0): string | null {
  const dow = weekdayOfKey(key)
  if (dow === null || dow === undefined) return null
  const diff = (dow - weekStartDay + 7) % 7
  return addDaysToKey(key, -diff)
}

/** Segunda-feira da semana (ISO, inicia na segunda-feira) daquela data. */
export function mondayKeyOf(key: string): string | null {
  return weekStartKeyOf(key, 1)
}

/** Dia da semana 0=Dom..6=Sáb. */
export function weekdayOfKey(key: string): number | null {
  const d = keyToDate(key)
  if (!d) return null
  return d.getUTCDay()
}

/** "YYYY-MM" de uma chave de data. */
export function monthKeyOf(key: string): string {
  return key.slice(0, 7)
}

export function monthKeyFromYmd(year: number, month: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}`
}

export function addMonthsToKey(monthKey: string, n: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!m) return monthKey
  const year = Number(m[1])
  const month = Number(m[2])
  const total = year * 12 + (month - 1) + n
  const y = Math.floor(total / 12)
  const mo = (total % 12) + 1
  return monthKeyFromYmd(y, mo)
}

export function daysInMonth(monthKey: string): number {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!m) return 0
  const year = Number(m[1])
  const month = Number(m[2])
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

// ---------------------------------------------------------------------------
// NORMALIZAÇÃO / VALIDAÇÃO (nunca apaga dados: só exclui registros inválidos)
// ---------------------------------------------------------------------------

function safeInt(v: unknown): number {
  return clampCount(v)
}

function safeStr(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s.length > 0 ? s : null
}

export function sanitizeSession(
  raw: Record<string, unknown>,
  isImported: boolean = false,
): SessionRecord | null {
  const startedAt = safeStr(raw["started_at"])
  if (!startedAt || isNaN(new Date(startedAt).getTime())) return null
  // A1: tempo = duration_minutes (definição única). active_minutes é
  // detalhe da sessão e não substitui a duração quando ela falta.
  const duration = sessionMinutes(raw["duration_minutes"])
  const questionsAnswered = safeInt(raw["questions_answered"])
  const questionsCorrect = Math.min(safeInt(raw["questions_correct"]), questionsAnswered)

  let focusScore: number | null = null
  let focusPercentage: number | null = null

  const meta = (raw["metadata"] as Record<string, unknown> | null) ?? {}
  const rawFocusPct =
    raw["focus_percentage"] !== undefined && raw["focus_percentage"] !== null
      ? raw["focus_percentage"]
      : meta["focus_percentage"]

  if (rawFocusPct !== null && rawFocusPct !== undefined && rawFocusPct !== "") {
    focusPercentage = Math.min(100, Math.max(0, safeInt(rawFocusPct)))
  }

  if (!isImported) {
    const rawScore = raw["focus_score"]
    if (rawScore !== null && rawScore !== undefined && rawScore !== "") {
      const parsedScore = safeInt(rawScore)
      if (parsedScore >= 1) {
        focusScore = Math.min(5, Math.max(1, parsedScore))
      }
    }
  }

  return {
    id: safeStr(raw["id"]) ?? "?",
    disciplineId: safeStr(raw["discipline_id"]),
    disciplineName: safeStr(raw["discipline_name"]),
    disciplineArea: safeStr(raw["discipline_area"]),
    startedAt,
    finishedAt: safeStr(raw["finished_at"]),
    durationMinutes: duration,
    activeMinutes:
      raw["active_minutes"] === null || raw["active_minutes"] === undefined
        ? null
        : safeInt(raw["active_minutes"]),
    pausedMinutes:
      raw["paused_minutes"] === null || raw["paused_minutes"] === undefined
        ? null
        : safeInt(raw["paused_minutes"]),
    completed: raw["completed"] === true || raw["completed"] === "true" || raw["completed"] === 1,
    interrupted:
      raw["interrupted"] === true || raw["interrupted"] === "true" || raw["interrupted"] === 1,
    focusScore,
    energyLevel:
      raw["energy_level"] === null || raw["energy_level"] === undefined
        ? null
        : safeInt(raw["energy_level"]),
    difficulty:
      raw["difficulty"] === null || raw["difficulty"] === undefined
        ? null
        : safeInt(raw["difficulty"]),
    studyType: safeStr(raw["study_type"]),
    studySource: safeStr(raw["study_source"]),
    pagesRead: safeInt(raw["pages_read"]),
    questionsAnswered,
    questionsCorrect,
    flashcardsReviewed: safeInt(raw["flashcards_reviewed"]),
    topicName: safeStr(raw["topic_name"]),
    focusPercentage,
    plannedMinutes:
      raw["planned_minutes"] === null || raw["planned_minutes"] === undefined
        ? null
        : safeInt(raw["planned_minutes"]),
    notes: safeStr(raw["notes"]),
    focusSound: safeStr(raw["focus_sound"]) || null,
  }
}

export function sanitizeAttempt(raw: Record<string, unknown>): QuestionAttemptRecord | null {
  const id = safeStr(raw["id"]) ?? "?"
  const answeredAt = safeStr(raw["answered_at"])
  return {
    id,
    questionId: safeStr(raw["question_id"]) ?? null,
    disciplineId: safeStr(raw["discipline_id"]),
    correct: raw["correct"] === true || raw["correct"] === "true" || raw["correct"] === 1,
    answeredAt,
    attemptSource: safeStr(raw["attempt_source"]) ?? null,
  }
}

export function sanitizeDisciplineMeta(raw: Record<string, unknown>): DisciplineMeta | null {
  const id = safeStr(raw["id"])
  const name = safeStr(raw["name"])
  if (!id) return null
  return { id, name: name ?? id, area: safeStr(raw["area"]) }
}

export function sanitizeReviewItem(raw: Record<string, unknown>): ReviewItemRow | null {
  const id = safeStr(raw["id"])
  if (!id) return null
  return {
    id,
    disciplineId: safeStr(raw["discipline_id"]),
    status: safeStr(raw["status"]),
    nextReviewAt: safeStr(raw["next_review_at"]),
  }
}

export function sanitizeUserDiscipline(raw: Record<string, unknown>): UserDisciplineInput | null {
  const disciplineId = safeStr(raw["discipline_id"])
  if (!disciplineId) return null
  return { disciplineId, status: safeStr(raw["status"]) ?? "NOT_STARTED" }
}

// ---------------------------------------------------------------------------
// DERIVAÇÕES POR SESSÃO
// ---------------------------------------------------------------------------

/**
 * FÓRMULA (tempo ativo): usa active_minutes quando presente; senão desconta as
 * pausas da duração total. Quando nada existe, assume 0.
 */
export function activeMinutesOf(s: SessionRecord): number {
  if (s.activeMinutes !== null && s.activeMinutes !== undefined) return Math.max(0, s.activeMinutes)
  const paused = s.pausedMinutes ?? 0
  return Math.max(0, s.durationMinutes - paused)
}

/** FÓRMULA (pausa): paused_minutes explícito ou duração - ativo (mín. 0). */
export function pausedMinutesOf(s: SessionRecord): number {
  if (s.pausedMinutes !== null && s.pausedMinutes !== undefined) return Math.max(0, s.pausedMinutes)
  return Math.max(0, s.durationMinutes - activeMinutesOf(s))
}

/**
 * FÓRMULA (foco em %) — prioridade:
 *   1. metadata.focus_percentage (0-100) gravada na sessão
 *   2. focus_score (1-5) convertido: score * 20
 */
export function focusPercentOf(s: SessionRecord): number | null {
  if (s.focusPercentage !== null && s.focusPercentage !== undefined)
    return Math.min(100, Math.max(0, s.focusPercentage))
  if (s.focusScore !== null && s.focusScore !== undefined)
    return Math.min(100, Math.max(0, s.focusScore * 20))
  return null
}

// ---------------------------------------------------------------------------
// AGREGADOS
// ---------------------------------------------------------------------------

export interface AggregatedTotals {
  minutes: number
  activeMinutes: number
  pausedMinutes: number
  sessions: number
  completedSessions: number
  interruptedSessions: number
  pages: number
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
  flashcards: number
  focusSum: number
  focusCount: number
  focusAvg: number | null
  studiedDays: Set<string>
  attempts: number
}

export function emptyAggregatedTotals(): AggregatedTotals {
  return {
    minutes: 0,
    activeMinutes: 0,
    pausedMinutes: 0,
    sessions: 0,
    completedSessions: 0,
    interruptedSessions: 0,
    pages: 0,
    questions: 0,
    correct: 0,
    wrong: 0,
    accuracy: null,
    flashcards: 0,
    focusSum: 0,
    focusCount: 0,
    focusAvg: null,
    studiedDays: new Set<string>(),
    attempts: 0,
  }
}

export function addSessionToTotals(
  t: AggregatedTotals,
  s: SessionRecord,
  dateKey: string | null,
): void {
  t.minutes += s.durationMinutes
  t.activeMinutes += activeMinutesOf(s)
  t.pausedMinutes += pausedMinutesOf(s)
  t.sessions += 1
  if (s.completed) t.completedSessions += 1
  if (s.interrupted) t.interruptedSessions += 1
  t.pages += clampCount(s.pagesRead)
  t.questions += clampCount(s.questionsAnswered)
  t.correct += Math.min(clampCount(s.questionsAnswered), clampCount(s.questionsCorrect))
  t.wrong += Math.max(0, clampCount(s.questionsAnswered) - clampCount(s.questionsCorrect))
  t.flashcards += s.flashcardsReviewed
  if (dateKey) t.studiedDays.add(dateKey)
  const f = focusPercentOf(s)
  if (f !== null) {
    t.focusSum += f
    t.focusCount += 1
  }
}

export function finalizeAggregatedTotals(t: AggregatedTotals): AggregatedTotals {
  t.accuracy = accuracyPercentage(t.correct, t.questions)
  t.focusAvg = t.focusCount > 0 ? t.focusSum / t.focusCount : null
  return t
}

export function addAttemptToTotals(t: AggregatedTotals, a: QuestionAttemptRecord): void {
  t.questions += 1
  if (a.correct) t.correct += 1
  else t.wrong += 1
  t.attempts += 1
}

export function rebuildAccuracy(t: AggregatedTotals): void {
  t.accuracy = accuracyPercentage(t.correct, t.questions)
}

/**
 * Séries diárias. Cada bucket agrega sessões (e tentativas quando o dia é
 * conhecido) daquele dia no fuso informado. FÓRMULA da acurácia do dia:
 * corretas / respondidas * 100 (nulo quando 0 questões).
 */
export function buildDayBuckets(
  sessions: SessionRecord[],
  attempts: QuestionAttemptRecord[],
  days: number,
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
): DailyBucket[] {
  const keys = lastNDays(days, now, timezone)
  return buildDayBucketsFromKeys(sessions, attempts, keys, timezone)
}

/**
 * Constrói buckets diários a partir de um conjunto explícito de chaves de data.
 * Usado para o modo "Tudo", onde as datas vêm das próprias sessões em vez de
 * serem geradas a partir de "últimos N dias".
 */
export function buildDayBucketsFromKeys(
  sessions: SessionRecord[],
  attempts: QuestionAttemptRecord[],
  keys: string[],
  timezone: string = DEFAULT_TIMEZONE,
): DailyBucket[] {
  const byDate = new Map<string, DailyBucket>()
  const base: Omit<DailyBucket, "date"> = {
    minutes: 0,
    activeMinutes: 0,
    pausedMinutes: 0,
    sessions: 0,
    completedSessions: 0,
    interruptedSessions: 0,
    pages: 0,
    questions: 0,
    correct: 0,
    wrong: 0,
    accuracy: null,
    flashcards: 0,
    focusSum: 0,
    focusCount: 0,
    focusAvg: null,
    attempts: 0,
  }
  keys.forEach((k) => byDate.set(k, { ...base, date: k }))

  sessions.forEach((s) => {
    const k = dateKeyOf(s.startedAt, timezone)
    if (!k) return
    const b = byDate.get(k)
    if (!b) return
    b.minutes += s.durationMinutes
    b.activeMinutes += activeMinutesOf(s)
    b.pausedMinutes += pausedMinutesOf(s)
    b.sessions += 1
    if (s.completed) b.completedSessions += 1
    if (s.interrupted) b.interruptedSessions += 1
    b.pages += clampCount(s.pagesRead)
    b.questions += clampCount(s.questionsAnswered)
    b.correct += Math.min(clampCount(s.questionsAnswered), clampCount(s.questionsCorrect))
    b.wrong += Math.max(0, clampCount(s.questionsAnswered) - clampCount(s.questionsCorrect))
    b.flashcards += clampCount(s.flashcardsReviewed)
    const f = focusPercentOf(s)
    if (f !== null) {
      b.focusSum += f
      b.focusCount += 1
    }
  })

  attempts.forEach((a) => {
    const k = a.answeredAt ? dateKeyOf(a.answeredAt, timezone) : null
    if (!k) return
    const b = byDate.get(k)
    if (!b) return
    b.questions += 1
    b.attempts += 1
    if (a.correct) b.correct += 1
    else b.wrong += 1
  })

  keys.forEach((k) => {
    const b = byDate.get(k)
    if (b) {
      b.accuracy = accuracyPercentage(b.correct, b.questions)
      b.focusAvg = b.focusCount > 0 ? b.focusSum / b.focusCount : null
    }
  })

  return keys.map((k) => byDate.get(k) ?? { ...base, date: k }).filter((b): b is DailyBucket => !!b)
}

/** Soma os buckets de uma janela (slice responsável por ordenar por data). */
export function aggregateBuckets(buckets: DailyBucket[]): AggregatedTotals {
  const t = emptyAggregatedTotals()
  buckets.forEach((b) => {
    t.minutes += b.minutes
    t.activeMinutes += b.activeMinutes
    t.pausedMinutes += b.pausedMinutes
    t.sessions += b.sessions
    t.completedSessions += b.completedSessions
    t.interruptedSessions += b.interruptedSessions
    t.pages += b.pages
    t.questions += b.questions
    t.correct += b.correct
    t.wrong += b.wrong
    t.flashcards += b.flashcards
    t.focusSum += b.focusSum
    t.focusCount += b.focusCount
    if (b.minutes > 0) t.studiedDays.add(b.date)
  })
  return finalizeAggregatedTotals(t)
}

/** Chaves de data entre startKey e endKey (inclusive). */
export function keysBetween(startKey: string, endKey: string): string[] {
  const diff = daysBetweenKeys(startKey, endKey)
  const keys: string[] = []
  for (let i = 0; i <= diff; i++) {
    const k = addDaysToKey(startKey, i)
    if (k) keys.push(k)
  }
  return keys
}

export function slicesOfBuckets(buckets: DailyBucket[], days: number): DailyBucket[] {
  return buckets.slice(Math.max(0, buckets.length - days))
}

// ---------------------------------------------------------------------------
// CARDS DE TEMPO
// ---------------------------------------------------------------------------

/**
 * FÓRMULAS:
 *  - Hoje = chave de hoje no fuso; semana = da segunda-feira à hoje;
 *  - Mês = do dia 1 do mês à hoje; janelas 7/30/90 dias = os últimos N dias;
 *  - Total = todos os buckets carregados;
 *  - Média por dia estudado = minutos / dias com sessão;
 *  - Média por dia do período = minutos / dias do período considerado.
 */
export function computeTimeCards(
  buckets: DailyBucket[],
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
  weekStartDay: number = 0,
): TimeCardStatistics {
  const today = todayKey(now, timezone)
  const total = aggregateBuckets(buckets)
  const byDate = new Map(buckets.map((b) => [b.date, b]))

  const sumIn = (keys: string[]): number =>
    keys.reduce((acc, k) => acc + (byDate.get(k)?.minutes ?? 0), 0)

  const todayMinutes = sumIn([today])

  const parts = localParts(now.toISOString(), timezone)
  const monthStart = parts ? dateKeyFromYmd(parts.year, parts.month, 1) : today
  const monthKeys = parts ? keysBetween(monthStart, today) : [today]
  const weekStart = weekStartKeyOf(today, weekStartDay)
  const weekEnd = addDaysToKey(weekStart ?? today, 6)
  const weekKeys = weekStart && weekEnd ? keysBetween(weekStart, weekEnd) : [today]
  const monthMinutes = sumIn(monthKeys)
  const weekMinutes = sumIn(weekKeys)

  const totalDays = buckets.length
  const studied = total.studiedDays.size
  const last30 = aggregateBuckets(slicesOfBuckets(buckets, 30))
  const last90 = aggregateBuckets(slicesOfBuckets(buckets, 90))
  const last7 = aggregateBuckets(slicesOfBuckets(buckets, 7))

  let bestDay: { date: string; minutes: number } | null = null
  let worstDay: { date: string; minutes: number } | null = null
  buckets.forEach((b) => {
    if (b.minutes > 0) {
      if (!bestDay || b.minutes > bestDay.minutes) bestDay = { date: b.date, minutes: b.minutes }
      if (!worstDay || b.minutes < worstDay.minutes) worstDay = { date: b.date, minutes: b.minutes }
    }
  })

  return {
    todayMinutes,
    weekMinutes,
    monthMinutes,
    last7Minutes: last7.minutes,
    last30Minutes: last30.minutes,
    last90Minutes: last90.minutes,
    totalMinutes: total.minutes,
    studiedDayCount: studied,
    avgPerStudiedDay: studied > 0 ? total.minutes / studied : 0,
    avgPerPeriodDay: totalDays > 0 ? total.minutes / totalDays : 0,
    bestDay,
    worstDay,
  }
}

export function computeSessionStatistics(sessions: SessionRecord[]): SessionStatistics {
  const total = sessions.length
  let completed = 0
  let interrupted = 0
  let minutesSum = 0
  let activeSum = 0
  let longest = 0
  let shortest = Infinity
  sessions.forEach((s) => {
    if (s.completed) completed += 1
    if (s.interrupted) interrupted += 1
    minutesSum += s.durationMinutes
    activeSum += activeMinutesOf(s)
    if (s.durationMinutes > longest) longest = s.durationMinutes
    if (s.durationMinutes < shortest) shortest = s.durationMinutes
  })
  return {
    total,
    completed,
    interrupted,
    averageMinutes: total > 0 ? minutesSum / total : 0,
    longestMinutes: longest,
    shortestMinutes: shortest === Infinity ? 0 : shortest,
    averageActiveMinutes: total > 0 ? activeSum / total : 0,
  }
}

// ---------------------------------------------------------------------------
// QUESTÕES
// ---------------------------------------------------------------------------

export interface QuestionStatistics {
  total: number
  correct: number
  wrong: number
  accuracy: number | null
  fromSessions: number
  fromAttempts: number
}

export function computeQuestionStatistics(
  sessions: SessionRecord[],
  attempts: QuestionAttemptRecord[],
): QuestionStatistics {
  const fromSessions = sessions.reduce((acc, s) => acc + s.questionsAnswered, 0)
  const correctSessions = sessions.reduce((acc, s) => acc + s.questionsCorrect, 0)
  const fromAttempts = attempts.length
  const correctAttempts = attempts.filter((a) => a.correct).length
  const total = fromSessions + fromAttempts
  const correct = correctSessions + correctAttempts
  return {
    total,
    correct,
    wrong: total - correct,
    accuracy: accuracyPercentage(correct, total),
    fromSessions,
    fromAttempts,
  }
}

export function computeQuestionTrend(buckets: DailyBucket[]): QuestionTrendPoint[] {
  return buckets
    .filter((b) => b.questions > 0)
    .map((b) => ({
      date: b.date,
      questions: b.questions,
      correct: b.correct,
      wrong: b.wrong,
      accuracy: b.accuracy,
    }))
}

// ---------------------------------------------------------------------------
// FOCO / PÁGINAS / SESSÕES DETALHES
// ---------------------------------------------------------------------------

export function computeFocusStatistics(sessions: SessionRecord[]): FocusStatistics {
  let sum = 0
  let count = 0
  let best = 0
  let worst = Infinity
  let totalActive = 0
  let totalPaused = 0
  let totalDuration = 0
  sessions.forEach((s) => {
    const f = focusPercentOf(s)
    if (f !== null) {
      sum += f
      count += 1
      if (f > best) best = f
      if (f < worst) worst = f
    }
    totalActive += activeMinutesOf(s)
    totalPaused += pausedMinutesOf(s)
    totalDuration += s.durationMinutes
  })
  const avg = count > 0 ? sum / count : null
  const activeRatio = totalDuration > 0 ? totalActive / totalDuration : null
  return {
    average: avg,
    averagePct: avg,
    best: count > 0 ? best : null,
    worst: count > 0 ? worst : null,
    totalActiveMinutes: totalActive,
    totalPausedMinutes: totalPaused,
    activeRatio,
  }
}

export function computePagesStatistics(sessions: SessionRecord[]): PagesStatistics {
  const totalPages = sessions.reduce((acc, s) => acc + s.pagesRead, 0)
  const activeHours = sessions.reduce((acc, s) => acc + activeMinutesOf(s), 0) / 60
  const total = sessions.length
  return {
    totalPages,
    pagesPerActiveHour: activeHours > 0 ? totalPages / activeHours : 0,
    pagesPerSession: total > 0 ? totalPages / total : 0,
  }
}

// ---------------------------------------------------------------------------
// CONSTÂNCIA (STREAK / SEQUÊNCIAS)
// ---------------------------------------------------------------------------

/**
 * FÓRMULA (sequência atual): dias consecutivos com sessão terminando hoje ou
 * ontem (um dia ainda sem estudo não quebra a sequência de hoje). Sequência
 * máxima = maior corrida de dias seguidos no período.
 */
export function computeStreaks(
  days: Set<string>,
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
): StreakStatistics {
  const today = todayKey(now, timezone)
  const yesterday = addDaysToKey(today, -1)
  const anchors: string[] = []
  if (days.has(today)) anchors.push(today)
  else if (yesterday && days.has(yesterday)) anchors.push(yesterday)
  let current = 0
  anchors.forEach((anchor) => {
    let d = anchor
    let run = 0
    while (days.has(d)) {
      run++
      const prev = addDaysToKey(d, -1)
      if (!prev) break
      d = prev
    }
    if (run > current) current = run
  })

  const sorted = [...days].sort()
  let longest = 0
  let run = 0
  let prev: string | null = null
  sorted.forEach((k) => {
    if (prev === null || daysBetweenKeys(prev, k) === 1) {
      run += 1
    } else {
      run = 1
    }
    if (run > longest) longest = run
    prev = k
  })

  const todayStudied = days.has(today)
  return { current, currentEndsToday: todayStudied, longest }
}

export function computeFrequency(
  buckets: DailyBucket[],
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
  weekStartDay: number = 0,
) {
  const last7 = new Set(
    buckets
      .slice(-7)
      .filter((b) => b.minutes > 0)
      .map((b) => b.date),
  )
  const last30 = new Set(
    buckets
      .slice(-30)
      .filter((b) => b.minutes > 0)
      .map((b) => b.date),
  )
  const last90 = new Set(
    buckets
      .slice(-90)
      .filter((b) => b.minutes > 0)
      .map((b) => b.date),
  )
  const total = new Set(buckets.filter((b) => b.minutes > 0).map((b) => b.date))
  const today = todayKey(now, timezone)
  const gapDays: string[] = []
  const keys = lastNDays(14, now, timezone)
  let lastStudy: string | null = null
  const studied = buckets
    .filter((b) => b.minutes > 0)
    .map((b) => b.date)
    .sort()
  lastStudy = studied.length > 0 ? (studied[studied.length - 1] ?? null) : null

  keys.forEach((k) => {
    if (!total.has(k)) gapDays.push(k)
  })

  // Sessão "por semana": média de dias estudados por semana nos últimos 4 períodos.
  const weekAnchor = weekStartKeyOf(today, weekStartDay)
  let weeklyAvg = 0
  if (weekAnchor) {
    let totalDays = 0
    let weeks = 0
    for (let w = 0; w < 4; w++) {
      const weekStart = addDaysToKey(weekAnchor, -(w * 7))
      if (!weekStart) break
      const weekEnd = addDaysToKey(weekStart, 6)
      if (!weekEnd) break
      let daysInWeek = 0
      for (let d = 0; d < 7; d++) {
        const k = addDaysToKey(weekStart, d)
        if (k && total.has(k)) daysInWeek++
      }
      totalDays += daysInWeek
      weeks++
    }
    weeklyAvg = weeks > 0 ? totalDays / weeks : 0
  }

  return {
    last7Days: last7.size,
    last30Days: last30.size,
    last90Days: last90.size,
    totalDays: total.size,
    weeklyAvgDays: weeklyAvg,
    daysSinceLastStudy: lastStudy ? daysBetweenKeys(lastStudy, today) : null,
    gapDays,
  }
}

// ---------------------------------------------------------------------------
// DISCIPLINAS
// ---------------------------------------------------------------------------

const DOMINADO_MIN_QUESTIONS = 5
const DOMINADO_MIN_ACCURACY = 80
const DOMINADO_MAX_DAYS_SINCE = 14
const ATENCAO_MIN_ACCURACY = 60
const CRITICO_MAX_ACCURACY = 40
const CRITICO_MAX_DAYS_SINCE = 60

/**
 * FÓRMULA (classificação):
 *   DOMINADO  🟢 → ≥ 5 questões, acurácia ≥ 80% e estudo nos últimos 14 dias
 *   EM_DESENVOLVIMENTO 🟡 → estudou e não se enquadra nas demais, ≤ 30 dias desde o último estudo
 *   ATENCAO   🟠 → acurácia < 60% (com ≥ 5 questões) OU 31-60 dias sem estudo
 *   CRITICO   🔴 → > 60 dias sem estudo OU acurácia < 40% (com ≥ 5 questões)
 */
export function classifyDiscipline(d: {
  questions: number
  accuracy: number | null
  daysSince: number | null
  studied: boolean
}): DisciplineStat["classification"] {
  const q = d.questions
  const acc = d.accuracy
  const days = d.daysSince
  if (
    q >= DOMINADO_MIN_QUESTIONS &&
    acc !== null &&
    acc >= DOMINADO_MIN_ACCURACY &&
    days !== null &&
    days <= DOMINADO_MAX_DAYS_SINCE
  ) {
    return "DOMINADO"
  }
  if (!d.studied) return "CRITICO"
  if (q >= DOMINADO_MIN_QUESTIONS && acc !== null && acc < CRITICO_MAX_ACCURACY) return "CRITICO"
  if (days !== null && days > CRITICO_MAX_DAYS_SINCE) return "CRITICO"
  if (q >= DOMINADO_MIN_QUESTIONS && acc !== null && acc < ATENCAO_MIN_ACCURACY) return "ATENCAO"
  if (days !== null && days > 30) return "ATENCAO"
  return "EM_DESENVOLVIMENTO"
}

/**
 * FÓRMULA (score de atenção 0-100), pesos documentados:
 *   Desempenho 30%  → (1 - acurácia/100), acurácia ausente assume 0.5
 *   Volume de erros 15% → min(erros / 25, 1)
 *   Abandono 20%     → min(dias sem estudo / 30, 1)
 *   Revisão 15%      → min(revisões atrasadas / 10, 1)
 *   Cobertura 10%    → 1 NOT_STARTED | 0.6 EM_ESTUDO | 0.2 outros
 *   Tendência 10%    → 1 DOWN | 0.5 STABLE | 0 UP
 */
export function computeAttentionScore(d: {
  accuracy: number | null
  wrong: number
  daysSince: number | null
  overdue: number
  status: string | null
  trendDirection: "UP" | "DOWN" | "STABLE"
}): { score: number; reasons: string[] } {
  const reasons: string[] = []
  let score = 0

  const accScore = d.accuracy === null ? 0.5 : 1 - d.accuracy / 100
  score += accScore * 30
  if (d.accuracy !== null && d.accuracy < ATENCAO_MIN_ACCURACY)
    reasons.push(`Acurácia de ${Math.round(d.accuracy)}% abaixo de ${ATENCAO_MIN_ACCURACY}%`)

  const errScore = Math.min(d.wrong / 25, 1)
  score += errScore * 15
  if (d.wrong >= 10) reasons.push(`${d.wrong} erros acumulados`)

  const abandonScore = d.daysSince === null ? 0.5 : Math.min(d.daysSince / 30, 1)
  score += abandonScore * 20
  if (d.daysSince !== null && d.daysSince > 7) reasons.push(`${d.daysSince} dias sem estudar`)

  const revScore = Math.min(d.overdue / 10, 1)
  score += revScore * 15
  if (d.overdue > 0) reasons.push(`${d.overdue} revisões atrasadas`)

  // Fase H: o status real gravado em user_disciplines é "STUDYING" (ver
  // domain/disciplines/disciplines.types.ts); só "EM_ESTUDO" era comparado,
  // então disciplinas em estudo caíam em "outros" (0.2) e o motivo nunca
  // aparecia. Os dois nomes são aceitos.
  const inStudy = d.status === "EM_ESTUDO" || d.status === "STUDYING"
  let coverScore: number
  if (d.status === "NOT_STARTED") coverScore = 1
  else if (inStudy) coverScore = 0.6
  else coverScore = 0.2
  score += coverScore * 10
  if (d.status === "NOT_STARTED") reasons.push("Nunca começada")
  if (inStudy) reasons.push("Em estudo mas sem dominar")

  let trendScore: number
  if (d.trendDirection === "DOWN") trendScore = 1
  else if (d.trendDirection === "STABLE") trendScore = 0.5
  else trendScore = 0
  score += trendScore * 10
  if (d.trendDirection === "DOWN") reasons.push("Tendência de queda no tempo de estudo")

  return { score: Math.round(Math.min(100, Math.max(0, score))), reasons: reasons.slice(0, 3) }
}

export function computeTrendDirection(deltaPct: number | null): "UP" | "DOWN" | "STABLE" {
  if (deltaPct === null) return "STABLE"
  if (deltaPct > 10) return "UP"
  if (deltaPct < -10) return "DOWN"
  return "STABLE"
}

export interface GroupByNameOptions {
  includeTopics: boolean
}

/**
 * FÓRMULA (tendência): compara os minutos da 2ª metade com a 1ª metade do
 * período estudado da disciplina (≥4 sessões para valer). Delta negativo =
 * queda.
 */
export function computeDisciplineStats(
  sessions: SessionRecord[],
  attempts: QuestionAttemptRecord[],
  disciplineRegistry: Map<string, DisciplineMeta>,
  userDisciplines: UserDisciplineInput[],
  overdueByDiscipline: Map<string, number>,
  totalMinutesAll: number,
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
): DisciplineStat[] {
  const statusByDiscipline = new Map(userDisciplines.map((u) => [u.disciplineId, u.status]))
  const groups = new Map<string, SessionRecord[]>()

  sessions.forEach((s) => {
    const key = s.disciplineId ?? "UNKNOWN"
    const list = groups.get(key)
    if (list) list.push(s)
    else groups.set(key, [s])
  })

  const result: DisciplineStat[] = []

  groups.forEach((list, key) => {
    const name =
      disciplineRegistry.get(key)?.name ??
      list.find((s) => s.disciplineName)?.disciplineName ??
      "Sem disciplina"
    const area =
      disciplineRegistry.get(key)?.area ??
      list.find((s) => s.disciplineArea)?.disciplineArea ??
      null
    const minutes = list.reduce((acc, s) => acc + s.durationMinutes, 0)
    const activeMinutes = list.reduce((acc, s) => acc + activeMinutesOf(s), 0)
    const questions = list.reduce((acc, s) => acc + s.questionsAnswered, 0)
    const correct = list.reduce((acc, s) => acc + s.questionsCorrect, 0)
    const pages = list.reduce((acc, s) => acc + s.pagesRead, 0)
    const flashcards = list.reduce((acc, s) => acc + s.flashcardsReviewed, 0)
    const focusSum = list.reduce((acc, s) => acc + (focusPercentOf(s) ?? 0), 0)
    const focusCount = list.reduce((acc, s) => acc + (focusPercentOf(s) !== null ? 1 : 0), 0)

    const dated = list
      .map((s) => ({ iso: s.startedAt, minutes: s.durationMinutes }))
      .sort((a, b) => a.iso.localeCompare(b.iso))
    const lastStudiedIso = dated.length > 0 ? (dated[dated.length - 1]?.iso ?? null) : null
    const lastStudiedDate = lastStudiedIso ? dateKeyOf(lastStudiedIso, timezone) : null
    const daysSince = lastStudiedDate
      ? daysBetweenKeys(lastStudiedDate, todayKey(now, timezone))
      : null

    const half = Math.floor(dated.length / 2)
    const firstHalfMinutes = dated.slice(0, half).reduce((acc, d) => acc + d.minutes, 0)
    const secondHalfMinutes = dated.slice(half).reduce((acc, d) => acc + d.minutes, 0)
    const deltaPct =
      dated.length >= 4 && firstHalfMinutes > 0
        ? ((secondHalfMinutes - firstHalfMinutes) / firstHalfMinutes) * 100
        : null
    const trendDirection = computeTrendDirection(deltaPct)

    const attemptsFor = attempts.filter((a) => a.disciplineId && a.disciplineId === key)
    const attemptsForUnmapped = key === "UNKNOWN" ? attempts.filter((a) => !a.disciplineId) : []
    const allAttempts = [...attemptsFor, ...attemptsForUnmapped]
    const totalQuestions = questions + allAttempts.length
    const totalCorrect = correct + allAttempts.filter((a) => a.correct).length

    const accuracy = accuracyPercentage(totalCorrect, totalQuestions)
    const status = statusByDiscipline.get(key) ?? null
    const overdue = overdueByDiscipline.get(key) ?? 0
    const att = computeAttentionScore({
      accuracy,
      wrong: totalQuestions - totalCorrect,
      daysSince,
      overdue,
      status,
      trendDirection,
    })

    result.push({
      disciplineId: key,
      name,
      area,
      minutes,
      activeMinutes,
      sessions: list.length,
      questions: totalQuestions,
      correct: totalCorrect,
      wrong: totalQuestions - totalCorrect,
      accuracy,
      accuracyTrend: deltaPct,
      trendDirection,
      focusAvg: focusCount > 0 ? focusSum / focusCount : null,
      pages,
      flashcards,
      lastStudiedDate,
      daysSinceLastStudy: daysSince,
      firstHalfMinutes,
      secondHalfMinutes,
      attentionScore: att.score,
      attentionReasons: att.reasons,
      classification: classifyDiscipline({
        questions: totalQuestions,
        accuracy,
        daysSince,
        studied: list.length > 0,
      }),
      shareOfTotalMinutes: totalMinutesAll > 0 ? (minutes / totalMinutesAll) * 100 : 0,
    })
  })

  return result
}

/**
 * Fase 3C: chave do tópico sem acento/caixa/espaço repetido — o mesmo
 * assunto digitado de dois jeitos é UM tópico (antes virava duas
 * linhas, cada uma com metade do tempo).
 */
export function normalizeTopicNameKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

export function computeTopicStats(
  sessions: SessionRecord[],
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
): TopicStat[] {
  const groups = new Map<
    string,
    { disciplineId: string; topicName: string; list: SessionRecord[] }
  >()
  sessions.forEach((s) => {
    if (!s.topicName || normalizeTopicNameKey(s.topicName) === "") return
    const disciplineId = s.disciplineId ?? ""
    const key = `${disciplineId}\u0000${normalizeTopicNameKey(s.topicName)}`
    const group = groups.get(key)
    if (group) group.list.push(s)
    else groups.set(key, { disciplineId, topicName: s.topicName.trim(), list: [s] })
  })

  const result: TopicStat[] = []
  groups.forEach(({ disciplineId, topicName, list }) => {
    // Fase 3C: mesma conta do resto do motor — tempo é
    // `duration_minutes` clampado (sessionMinutes) e acertos nunca
    // passam das respondidas em cada sessão (erros nunca negativos).
    // Antes o tópico somava os campos crus, divergindo do tempo da
    // disciplina/dia para a mesma sessão.
    const minutes = list.reduce((acc, s) => acc + sessionMinutes(s.durationMinutes), 0)
    const questions = list.reduce((acc, s) => acc + clampCount(s.questionsAnswered), 0)
    const correct = list.reduce(
      (acc, s) => acc + Math.min(clampCount(s.questionsAnswered), clampCount(s.questionsCorrect)),
      0,
    )
    const focusSum = list.reduce((acc, s) => acc + (focusPercentOf(s) ?? 0), 0)
    const focusCount = list.reduce((acc, s) => acc + (focusPercentOf(s) !== null ? 1 : 0), 0)
    const pages = list.reduce((acc, s) => acc + clampCount(s.pagesRead), 0)
    const lastIso =
      list
        .map((s) => s.startedAt)
        .sort()
        .slice(-1)[0] ?? null
    const lastStudiedDate = lastIso ? dateKeyOf(lastIso, timezone) : null
    const daysSince = lastStudiedDate
      ? daysBetweenKeys(lastStudiedDate, todayKey(now, timezone))
      : null
    const accuracy = accuracyPercentage(correct, questions)

    result.push({
      topicName: topicName ?? "Sem tópico",
      disciplineId: disciplineId ?? "",
      disciplineName: list.find((s) => s.disciplineName)?.disciplineName ?? "Sem disciplina",
      minutes,
      sessions: list.length,
      questions,
      correct,
      wrong: questions - correct,
      accuracy,
      focusAvg: focusCount > 0 ? focusSum / focusCount : null,
      pages,
      lastStudiedDate,
      daysSinceLastStudy: daysSince,
      classification: classifyDiscipline({
        questions,
        accuracy,
        daysSince,
        studied: list.length > 0,
      }),
    })
  })

  return result.sort((a, b) => b.minutes - a.minutes || (b.questions ?? 0) - (a.questions ?? 0))
}

// ---------------------------------------------------------------------------
// PERÍODOS DO DIA
// ---------------------------------------------------------------------------

export function computeHoursOfDay(
  sessions: SessionRecord[],
  attempts: QuestionAttemptRecord[],
  timezone: string = DEFAULT_TIMEZONE,
): HourBucket[] {
  const buckets: HourBucket[] = [
    {
      period: "MADRUGADA",
      label: "Madrugada (00h-06h)",
      minutes: 0,
      activeMinutes: 0,
      sessions: 0,
      questions: 0,
      correct: 0,
      wrong: 0,
      accuracy: null,
      focusAvg: null,
      best: false,
    },
    {
      period: "MANHA",
      label: "Manhã (06h-12h)",
      minutes: 0,
      activeMinutes: 0,
      sessions: 0,
      questions: 0,
      correct: 0,
      wrong: 0,
      accuracy: null,
      focusAvg: null,
      best: false,
    },
    {
      period: "TARDE",
      label: "Tarde (12h-18h)",
      minutes: 0,
      activeMinutes: 0,
      sessions: 0,
      questions: 0,
      correct: 0,
      wrong: 0,
      accuracy: null,
      focusAvg: null,
      best: false,
    },
    {
      period: "NOITE",
      label: "Noite (18h-00h)",
      minutes: 0,
      activeMinutes: 0,
      sessions: 0,
      questions: 0,
      correct: 0,
      wrong: 0,
      accuracy: null,
      focusAvg: null,
      best: false,
    },
  ]
  const index = (hour: number): number => {
    if (hour >= 18) return 3
    if (hour >= 12) return 2
    if (hour >= 6) return 1
    return 0
  }

  sessions.forEach((s) => {
    const p = localParts(s.startedAt, timezone)
    if (!p) return
    const b = buckets[index(p.hour)]
    if (b) {
      b.minutes += s.durationMinutes
      b.activeMinutes += activeMinutesOf(s)
      b.sessions += 1
      b.questions += clampCount(s.questionsAnswered)
      b.correct += Math.min(clampCount(s.questionsAnswered), clampCount(s.questionsCorrect))
      b.wrong += Math.max(0, clampCount(s.questionsAnswered) - clampCount(s.questionsCorrect))
    }
  })

  attempts.forEach((a) => {
    if (!a.answeredAt) return
    const p = localParts(a.answeredAt, timezone)
    if (!p) return
    const b = buckets[index(p.hour)]
    if (b) {
      b.questions += 1
      if (a.correct) b.correct += 1
      else b.wrong += 1
    }
  })

  let bestIndex = -1
  let bestScore = -1
  buckets.forEach((b, i) => {
    b.accuracy = accuracyPercentage(b.correct, b.questions)
    if (b.questions >= 5) {
      const score = b.accuracy !== null ? b.accuracy : 0
      if (score > bestScore) {
        bestScore = score
        bestIndex = i
      }
    }
  })
  if (bestIndex < 0) {
    let maxMinutes = -1
    buckets.forEach((b, i) => {
      if (b.minutes > maxMinutes) {
        maxMinutes = b.minutes
        bestIndex = i
      }
    })
  }
  const best = bestIndex >= 0 ? buckets[bestIndex] : undefined
  if (best) best.best = true

  return buckets
}

// ---------------------------------------------------------------------------
// ANÁLISE DE DESEMPENHO POR FAIXA DE HORÁRIO
// ---------------------------------------------------------------------------

export interface TimeOfDayBucket {
  period: "MADRUGADA" | "MANHA" | "TARDE" | "NOITE"
  label: string
  shortLabel: string
  range: string
  sessions: number
  totalMinutes: number
  activeMinutes: number
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
  focusAvg: number | null
  studiedDays: number
  avgSessionMinutes: number
}

export interface TimeOfDayAnalysis {
  buckets: TimeOfDayBucket[]
  bestByFocus: TimeOfDayBucket | null
  bestByAccuracy: TimeOfDayBucket | null
  overallBest: TimeOfDayBucket | null
  hasEnoughData: boolean
  notEnoughDataMessage: string | null
  recommendation: string
  bestRangeLabel: string | null
  totalIgnoredSessions: number
}

const TIME_OF_DAY_PERIODS = [
  { period: "MADRUGADA", label: "Madrugada", shortLabel: "Madrugada", range: "00h–06h" },
  { period: "MANHA", label: "Manhã", shortLabel: "Manhã", range: "06h–12h" },
  { period: "TARDE", label: "Tarde", shortLabel: "Tarde", range: "12h–18h" },
  { period: "NOITE", label: "Noite", shortLabel: "Noite", range: "18h–24h" },
] as const

const MIN_SESSIONS_FOR_BEST = 3
const MIN_MINUTES_FOR_BEST = 60

export function computeTimeOfDayAnalysis(
  sessions: SessionRecord[],
  attempts: QuestionAttemptRecord[],
  timezone: string = DEFAULT_TIMEZONE,
): TimeOfDayAnalysis {
  const buckets: TimeOfDayBucket[] = TIME_OF_DAY_PERIODS.map((p) => ({
    period: p.period,
    label: p.label,
    shortLabel: p.shortLabel,
    range: p.range,
    sessions: 0,
    totalMinutes: 0,
    activeMinutes: 0,
    questions: 0,
    correct: 0,
    wrong: 0,
    accuracy: null,
    focusAvg: null,
    studiedDays: 0,
    avgSessionMinutes: 0,
  }))

  const index = (hour: number): number => {
    if (hour >= 18) return 3
    if (hour >= 12) return 2
    if (hour >= 6) return 1
    return 0
  }

  let totalIgnoredSessions = 0

  const dayKeysByPeriod: Set<string>[] = [new Set(), new Set(), new Set(), new Set()]
  const focusSumByPeriod = [0, 0, 0, 0]
  const focusCountByPeriod = [0, 0, 0, 0]

  sessions.forEach((s) => {
    const p = localParts(s.startedAt, timezone)
    if (!p) {
      totalIgnoredSessions++
      return
    }
    const idx = index(p.hour)
    const b = buckets[idx]
    if (!b) return
    b.sessions += 1
    b.totalMinutes += s.durationMinutes
    b.activeMinutes += activeMinutesOf(s)
    b.questions += s.questionsAnswered
    b.correct += s.questionsCorrect
    b.wrong += Math.max(0, s.questionsAnswered - s.questionsCorrect)
    const dayKey = dateKeyFromYmd(p.year, p.month, p.day)
    const daySet = dayKeysByPeriod[idx]
    if (daySet) daySet.add(dayKey)
    const focusPct = focusPercentOf(s)
    if (focusPct !== null) {
      focusSumByPeriod[idx] = (focusSumByPeriod[idx] ?? 0) + focusPct
      focusCountByPeriod[idx] = (focusCountByPeriod[idx] ?? 0) + 1
    }
  })

  attempts.forEach((a) => {
    if (!a.answeredAt) return
    const p = localParts(a.answeredAt, timezone)
    if (!p) return
    const idx = index(p.hour)
    const b = buckets[idx]
    if (!b) return
    b.questions += 1
    if (a.correct) b.correct += 1
    else b.wrong += 1
  })

  buckets.forEach((b, i) => {
    b.accuracy = accuracyPercentage(b.correct, b.questions)
    const daySet = dayKeysByPeriod[i]
    b.studiedDays = daySet ? daySet.size : 0
    b.avgSessionMinutes = b.sessions > 0 ? b.totalMinutes / b.sessions : 0
    const fCount = focusCountByPeriod[i] ?? 0
    const fSum = focusSumByPeriod[i] ?? 0
    b.focusAvg = fCount > 0 ? fSum / fCount : null
  })

  const meetsMinData = (b: TimeOfDayBucket): boolean =>
    b.sessions >= MIN_SESSIONS_FOR_BEST || b.totalMinutes >= MIN_MINUTES_FOR_BEST

  const eligibleForBest = buckets.filter(meetsMinData)
  const anyWithSessions = buckets.some((b) => b.sessions > 0)

  let hasEnoughData = false
  let notEnoughDataMessage: string | null = null

  if (!anyWithSessions) {
    notEnoughDataMessage = "Ainda não temos dados suficientes para identificar seu melhor horário."
  } else if (eligibleForBest.length === 0) {
    notEnoughDataMessage =
      "Continue estudando. Assim que tivermos dados suficientes, identificaremos seu melhor horário."
  } else {
    hasEnoughData = true
  }

  const sortByFocusThenAccuracyThenQuestionsThenTimeThenSessions = (
    a: TimeOfDayBucket,
    b: TimeOfDayBucket,
  ): number => {
    const aFocus = a.focusAvg ?? -1
    const bFocus = b.focusAvg ?? -1
    const focusClose = Math.abs(aFocus - bFocus) <= 2
    if (!focusClose) return bFocus - aFocus
    const aAcc = a.accuracy ?? -1
    const bAcc = b.accuracy ?? -1
    if (aAcc !== bAcc) return bAcc - aAcc
    if (a.questions !== b.questions) return b.questions - a.questions
    if (a.totalMinutes !== b.totalMinutes) return b.totalMinutes - a.totalMinutes
    return b.sessions - a.sessions
  }

  const sortByAccuracyThenQuestionsThenTimeThenSessions = (
    a: TimeOfDayBucket,
    b: TimeOfDayBucket,
  ): number => {
    const aAcc = a.accuracy ?? -1
    const bAcc = b.accuracy ?? -1
    if (aAcc !== bAcc) return bAcc - aAcc
    if (a.questions !== b.questions) return b.questions - a.questions
    if (a.totalMinutes !== b.totalMinutes) return b.totalMinutes - a.totalMinutes
    return b.sessions - a.sessions
  }

  let bestByFocus: TimeOfDayBucket | null = null
  let bestByAccuracy: TimeOfDayBucket | null = null
  let overallBest: TimeOfDayBucket | null = null

  if (hasEnoughData) {
    const focusEligible = eligibleForBest.filter((b) => b.focusAvg !== null)
    if (focusEligible.length > 0) {
      const sorted = [...focusEligible].sort(
        sortByFocusThenAccuracyThenQuestionsThenTimeThenSessions,
      )
      bestByFocus = sorted[0] ?? null
    }

    const accuracyEligible = eligibleForBest.filter((b) => b.accuracy !== null && b.questions >= 5)
    if (accuracyEligible.length > 0) {
      const sorted = [...accuracyEligible].sort(sortByAccuracyThenQuestionsThenTimeThenSessions)
      bestByAccuracy = sorted[0] ?? null
    }

    const overallSorted = [...eligibleForBest].sort(
      sortByFocusThenAccuracyThenQuestionsThenTimeThenSessions,
    )
    overallBest = overallSorted[0] ?? null
  }

  let recommendation = ""
  let bestRangeLabel: string | null = null

  if (notEnoughDataMessage) {
    recommendation = notEnoughDataMessage
  } else if (overallBest) {
    bestRangeLabel = overallBest.range
    const overallFocus = overallBest.focusAvg
    const overallAcc = overallBest.accuracy

    if (bestByFocus && bestByAccuracy && bestByFocus.period !== bestByAccuracy.period) {
      recommendation = `Nos seus registros de estudo, seu melhor foco ocorre entre ${bestByFocus.range} (${Math.round(bestByFocus.focusAvg ?? 0)}%) e sua melhor taxa de acerto entre ${bestByAccuracy.range} (${Math.round(bestByAccuracy.accuracy ?? 0)}%). Considerando o conjunto de foco e desempenho, seu melhor período geral é ${overallBest.range} (${overallBest.label}).`
    } else if (overallFocus !== null && overallAcc !== null) {
      recommendation = `Nos seus registros de estudo, seus melhores resultados aparecem entre ${overallBest.range} (${overallBest.label}), com foco médio de ${Math.round(overallFocus)}% e taxa de acerto de ${Math.round(overallAcc)}%.`
    } else if (overallFocus !== null) {
      recommendation = `Nos seus registros de estudo, seu maior foco ocorre entre ${overallBest.range} (${overallBest.label}), com ${Math.round(overallFocus)}% de foco médio.`
    } else if (overallAcc !== null) {
      recommendation = `Nos seus registros de estudo, você apresenta melhor taxa de acerto entre ${overallBest.range} (${overallBest.label}), com ${Math.round(overallAcc)}% de acerto.`
    } else {
      recommendation = `Nos seus registros de estudo, seu melhor período é ${overallBest.range} (${overallBest.label}).`
    }
  }

  return {
    buckets,
    bestByFocus,
    bestByAccuracy,
    overallBest,
    hasEnoughData,
    notEnoughDataMessage,
    recommendation,
    bestRangeLabel,
    totalIgnoredSessions,
  }
}

// ---------------------------------------------------------------------------
// EU VS EU (COMPARAÇÕES)
// ---------------------------------------------------------------------------

function cmp(current: number | null, previous: number | null): MetricComparison {
  if (current === null && previous === null)
    return { current: null, previous: null, delta: null, deltaPct: null }
  const c = current ?? 0
  const p = previous ?? 0
  const delta = c - p
  const deltaPct = p > 0 ? (delta / p) * 100 : null
  return { current: current, previous: previous, delta, deltaPct }
}

function cmpPp(current: number | null, previous: number | null): MetricComparison {
  if (current === null || previous === null)
    return { current, previous, delta: null, deltaPct: null }
  return { current, previous, delta: current - previous, deltaPct: null }
}

export function computeComparisons(
  buckets: DailyBucket[],
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
  weekStartDay: number = 0,
): ComparisonRow[] {
  const rows: ComparisonRow[] = []
  const today = todayKey(now, timezone)
  const byDate = new Map(buckets.map((b) => [b.date, b]))

  const addRow = (
    id: string,
    label: string,
    detail: string,
    curKeys: string[],
    prevKeys: string[],
    avgDaily: boolean,
  ) => {
    const a =
      curKeys.length > 0
        ? aggregateBuckets(curKeys.map((k) => byDate.get(k)).filter((b): b is DailyBucket => !!b))
        : null
    const b =
      prevKeys.length > 0
        ? aggregateBuckets(prevKeys.map((k) => byDate.get(k)).filter((x): x is DailyBucket => !!x))
        : null
    const curMin =
      avgDaily && a && a.studiedDays.size > 0
        ? a.minutes / a.studiedDays.size
        : (a?.minutes ?? null)
    const prevMin =
      avgDaily && b && b.studiedDays.size > 0
        ? b.minutes / b.studiedDays.size
        : (b?.minutes ?? null)
    rows.push({
      id,
      label,
      detail,
      metrics: {
        minutes: cmp(curMin, prevMin),
        questions:
          avgDaily && a && b
            ? cmp(
                a.studiedDays.size > 0 && b.studiedDays.size > 0
                  ? a.questions / (a.studiedDays.size || 1)
                  : null,
                b.questions / (b.studiedDays.size || 1),
              )
            : cmp(a?.questions ?? null, b?.questions ?? null),
        accuracy: a && b ? cmpPp(a.accuracy, b.accuracy) : cmpPp(null, null),
        focus: a && b ? cmpPp(a.focusAvg, b.focusAvg) : cmpPp(null, null),
        pages: cmp(a?.pages ?? null, b?.pages ?? null),
        sessions: cmp(a?.sessions ?? null, b?.sessions ?? null),
        days: cmp(a ? a.studiedDays.size : null, b ? b.studiedDays.size : null),
      },
    })
  }

  const studiedKeys = buckets.filter((b) => b.minutes > 0).map((b) => b.date)
  addRow(
    "today_vs_avg",
    "Hoje",
    "Hoje (parcial) em relação à média por dia estudado no período",
    [today],
    studiedKeys,
    true,
  )

  const weekStart = weekStartKeyOf(today, weekStartDay)
  const weekKeys = weekStart ? keysBetween(weekStart, today) : [today]
  const prevWeekEnd = addDaysToKey(weekKeys[0] ?? today, -1)
  const prevWeekStart = prevWeekEnd ? addDaysToKey(prevWeekEnd, -6) : null
  addRow(
    "week_vs_prev",
    "Semana atual",
    "Semana atual até hoje em relação aos 7 dias anteriores",
    weekKeys,
    prevWeekStart && prevWeekEnd ? keysBetween(prevWeekStart, prevWeekEnd) : [],
    false,
  )

  const parts = localParts(now.toISOString(), timezone)
  const curMonthKey = parts ? monthKeyFromYmd(parts.year, parts.month) : monthKeyOf(today)
  const prevMonthKey = addMonthsToKey(curMonthKey, -1)
  const curMonthKeys = buckets.filter((b) => monthKeyOf(b.date) === curMonthKey).map((b) => b.date)
  const prevMonthKeys = buckets
    .filter((b) => monthKeyOf(b.date) === prevMonthKey)
    .map((b) => b.date)
  addRow(
    "month_vs_prev",
    "Mês atual",
    "Mês corrido em relação ao mês anterior completo",
    curMonthKeys,
    prevMonthKeys,
    false,
  )

  const last30Keys = buckets.slice(-30).map((b) => b.date)
  const prev30Keys = buckets.slice(-60, -30).map((b) => b.date)
  addRow(
    "last30_vs_prev",
    "Últimos 30 dias",
    "Últimos 30 dias corridos em relação aos 30 dias anteriores",
    last30Keys,
    prev30Keys,
    false,
  )

  return rows
}

// ---------------------------------------------------------------------------
// PLANEJAMENTO (PLANO ATIVO x REALIZADO)
// ---------------------------------------------------------------------------

export function computePlanning(
  plan: ActivePlan | null,
  buckets: DailyBucket[],
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
  weekStartDay: number = 0,
): PlanningStatistics {
  if (!plan || plan.items.length === 0) {
    return {
      hasPlan: false,
      weeklyTargetMinutes: 0,
      weeklyTargetQuestions: 0,
      weeklyTargetDays: 0,
      weeklyTargetSource: null,
      actualWeekMinutes: 0,
      actualWeekQuestions: 0,
      actualWeekDays: 0,
      adherencePct: null,
      series: [],
    }
  }

  // Carga semanal em minutos:
  // 1. Se plan.weeklyHours estiver definido e <= 168 (horas semanais normais), converte para minutos (horas * 60).
  // 2. Se plan.weeklyHours for > 168 (horas totais possíveis na semana = 168), trata como valor já em minutos (defensivo).
  // 3. Se plan.weeklyHours for null/0, calcula pela soma da duração dos itens do plano (que já são em minutos).
  let weeklyTargetMinutes = 0
  if (typeof plan.weeklyHours === "number" && plan.weeklyHours > 0) {
    if (plan.weeklyHours > 168) {
      weeklyTargetMinutes = Math.round(plan.weeklyHours)
    } else {
      weeklyTargetMinutes = Math.round(plan.weeklyHours * 60)
    }
  } else {
    const itemsSum = plan.items.reduce((acc, it) => acc + (it.durationMinutes || 0), 0)
    weeklyTargetMinutes = Math.max(0, Math.round(itemsSum))
  }

  const weeklyTargetQuestions = Math.max(0, plan.weeklyQuestions ?? 0)
  const weeklyTargetDays = Math.max(0, plan.weeklyDays ?? 0)

  const today = todayKey(now, timezone)
  const planWeekStart = weekStartKeyOf(today, weekStartDay)
  const planWeekEnd = addDaysToKey(planWeekStart ?? today, 6)
  const weekKeys = planWeekStart && planWeekEnd ? keysBetween(planWeekStart, planWeekEnd) : [today]

  const byDate = new Map(buckets.map((b) => [b.date, b]))
  const plannedByWeekday = new Map<number, number>()
  plan.items.forEach((it) => {
    const cur = plannedByWeekday.get(it.dayOfWeek) ?? 0
    plannedByWeekday.set(it.dayOfWeek, cur + it.durationMinutes)
  })

  const dayKeys: string[] = [today]
  for (let i = 1; i <= 27; i++) {
    const k = addDaysToKey(today, -i)
    if (k) dayKeys.push(k)
  }
  dayKeys.reverse()

  const series: PlanningSeriesPoint[] = dayKeys.map((date) => {
    const dow = weekdayOfKey(date) ?? 0
    const b = byDate.get(date)
    return {
      date,
      weekday: dow,
      plannedMinutes: plannedByWeekday.get(dow) ?? 0,
      actualMinutes: b?.minutes ?? 0,
      actualSessions: b?.sessions ?? 0,
    }
  })

  let actualWeekMinutes = 0
  let actualWeekQuestions = 0
  let actualWeekDays = 0
  weekKeys.forEach((k) => {
    const b = byDate.get(k)
    if (!b) return
    // Fase 3C: questões da semana contam mesmo em dia sem minutos
    // (sessão só de questões com duração 0, ou tentativas da
    // plataforma sem sessão) — é a conta do Dashboard (SEMANA =
    // tentativas + metadata desde o início da semana). Antes o
    // portão `minutes > 0` apagava essas questões aqui (ao vivo:
    // 10 aqui contra 20 no Dashboard). Dia ativo continua exigindo
    // minutos > 0, como os dias da semana do Dashboard.
    actualWeekQuestions += b.questions
    if (b.minutes > 0) {
      actualWeekMinutes += b.minutes
      actualWeekDays += 1
    }
  })

  const adherencePct =
    weeklyTargetMinutes > 0 ? (actualWeekMinutes / weeklyTargetMinutes) * 100 : null

  return {
    hasPlan: true,
    weeklyTargetMinutes,
    weeklyTargetQuestions,
    weeklyTargetDays,
    weeklyTargetSource: plan.weeklyHoursSource ?? null,
    actualWeekMinutes,
    actualWeekQuestions,
    actualWeekDays,
    adherencePct,
    series,
  }
}

// ---------------------------------------------------------------------------
// REVISÕES
// ---------------------------------------------------------------------------

export function computeRevisionStatistics(
  items: ReviewItemRow[],
  completedLast30: number,
  now: Date,
  disciplineRegistry: Map<string, DisciplineMeta>,
): RevisionStatistics {
  // Fase H: "hoje" e o dia de vencimento em São Paulo (antes: dia UTC — entre
  // 21h e 24h a divisão atrasada/para hoje errava um dia).
  const todayIso = todayKey(now, DEFAULT_TIMEZONE)
  const dueKeyOf = (iso: string): string => {
    const p = localParts(iso, DEFAULT_TIMEZONE)
    return p ? dateKeyFromYmd(p.year, p.month, p.day) : iso.slice(0, 10)
  }
  let total = 0
  let overdue = 0
  let dueToday = 0
  let upcoming = 0

  const byDiscipline = new Map<string, RevisionDisciplineStat>()

  const addToDiscipline = (
    disciplineId: string | null,
    key: "overdue" | "dueToday" | "upcoming",
  ) => {
    const id = disciplineId ?? ""
    let entry = byDiscipline.get(id)
    if (!entry) {
      entry = {
        disciplineId: id,
        name: disciplineRegistry.get(id)?.name ?? "Sem disciplina",
        overdue: 0,
        dueSoon: 0,
        total: 0,
      }
      byDiscipline.set(id, entry)
    }
    entry.total += 1
    if (key === "overdue") entry.overdue += 1
    else entry.dueSoon += 1
  }

  items.forEach((it) => {
    if (!it.nextReviewAt) return
    total += 1
    const dueIso = dueKeyOf(it.nextReviewAt)
    if (dueIso < todayIso) {
      overdue += 1
      addToDiscipline(it.disciplineId, "overdue")
    } else if (dueIso === todayIso) {
      dueToday += 1
      addToDiscipline(it.disciplineId, "dueToday")
    } else {
      upcoming += 1
      addToDiscipline(it.disciplineId, "upcoming")
    }
  })

  const done = completedLast30
  const completionRate = done + total > 0 ? (done / (done + total)) * 100 : null

  return {
    totalPending: total,
    overdue,
    dueToday,
    upcoming,
    completedLast30: done,
    completionRate,
    byDiscipline: [...byDiscipline.values()].sort(
      (a, b) => b.overdue - a.overdue || b.dueSoon - a.dueSoon,
    ),
  }
}

// ---------------------------------------------------------------------------
// EDITAL
// ---------------------------------------------------------------------------

export function computeEditalCoverage(
  userDisciplines: UserDisciplineInput[],
  disciplineStats: DisciplineStat[],
  disciplineRegistry: Map<string, DisciplineMeta>,
  _now: Date,
): EditalCoverage {
  const statsByDiscipline = new Map(disciplineStats.map((d) => [d.disciplineId, d]))

  // A mesma disciplina pode pertencer legitimamente a vários concursos
  // (UNIQUE user_id,target_id,discipline_id). No "Progresso no edital" cada
  // disciplina é UMA linha: mantém a primeira ocorrência (a action de
  // estatísticas envia primeiro a linha do concurso ativo).
  const seen = new Set<string>()
  const uniqueUserDisciplines = userDisciplines.filter((u) => {
    if (seen.has(u.disciplineId)) return false
    seen.add(u.disciplineId)
    return true
  })

  const byDiscipline: EditalDisciplineStat[] = uniqueUserDisciplines
    .map((u) => {
      const meta = disciplineRegistry.get(u.disciplineId)
      const stats = statsByDiscipline.get(u.disciplineId)
      const topicsTotal = Math.max(0, Math.round(u.topicsTotal ?? 0))
      const topicsCompleted = Math.min(topicsTotal, Math.max(0, Math.round(u.topicsCompleted ?? 0)))
      return {
        disciplineId: u.disciplineId,
        name: meta?.name ?? stats?.name ?? "Sem disciplina",
        area: meta?.area ?? stats?.area ?? null,
        status: u.status ?? "NOT_STARTED",
        studiedMinutes: stats?.minutes ?? 0,
        daysSinceLastStudy: stats?.daysSinceLastStudy ?? null,
        ...(topicsTotal > 0 ? { topicsTotal, topicsCompleted } : {}),
      }
    })
    .sort((a, b) => b.studiedMinutes - a.studiedMinutes || a.name.localeCompare(b.name))

  const topicDisciplines = byDiscipline.filter((d) => (d.topicsTotal ?? 0) > 0)
  const topicsTotal = topicDisciplines.reduce((acc, d) => acc + (d.topicsTotal ?? 0), 0)
  const topicsCompleted = topicDisciplines.reduce((acc, d) => acc + (d.topicsCompleted ?? 0), 0)
  const hasTopicCoverage = topicsTotal > 0

  const total = byDiscipline.length
  const completed = byDiscipline.filter(
    (d) => d.status === "CONCLUIDA" || d.status === "COMPLETED" || d.status === "CONCLUÍDA",
  ).length
  const studying = byDiscipline.filter(
    (d) => d.status === "EM_ESTUDO" || d.status === "STUDYING",
  ).length
  const revising = byDiscipline.filter(
    (d) => d.status === "EM_REVISAO" || d.status === "REVISING",
  ).length
  const notStarted = byDiscipline.filter((d) => d.status === "NOT_STARTED").length

  // P0-1: quando o concurso ATIVO tem tópicos, o percentual do edital é a
  // cobertura real de tópicos (mesma regra de Edital/Disciplinas/Dashboard).
  // Sem tópicos cadastrados, mantém a leitura histórica por status.
  // A1: percentual inteiro da fonte única; sem base (total e tópicos 0)
  // fica 0 no número e a tela mostra "—" pela base (nunca 0%).
  const percentage = hasTopicCoverage
    ? (percentOf(topicsCompleted, topicsTotal) ?? 0)
    : (percentOf(completed, total) ?? 0)

  return {
    total,
    completed,
    studying,
    revising,
    notStarted,
    percentage,
    topicsTotal,
    topicsCompleted,
    byDiscipline,
  }
}

// ---------------------------------------------------------------------------
// PRODUTIVIDADE
// ---------------------------------------------------------------------------

/**
 * FÓRMULA (produtividade, 0-100): média ponderada com pesos documentados.
 * Sem questões suficientes (≥5), o peso da acurácia é redistribuído para
 * foco e constância. Retorna null quando há menos de 3 sessões no período.
 *
 *   Atividade 40% → minutos ativos / duração total
 *   Acurácia 30%  → acurácia/100 (somente com ≥5 questões)
 *   Foco 20%      → foco médio (%) / 100
 *   Constância 10%→ dias estudados nos últimos 7 / 7
 */
export function computeProductivity(
  sessions: SessionRecord[],
  questionStats: QuestionStatistics,
  focusPct: number | null,
  studiedDaysLast7: number,
): ProductivityStatistics {
  if (sessions.length === 0) {
    return {
      score: null,
      breakdown: { activeRatioScore: 0, accuracyScore: 0, focusScore: 0, consistencyScore: 0 },
    }
  }

  const totalDuration = sessions.reduce((acc, s) => acc + s.durationMinutes, 0)
  const totalActive = sessions.reduce((acc, s) => acc + activeMinutesOf(s), 0)
  const activeRatioScore = totalDuration > 0 ? totalActive / totalDuration : 0

  const hasAccuracy = questionStats.total >= 5
  const accuracyScore =
    hasAccuracy && questionStats.accuracy !== null ? questionStats.accuracy / 100 : null
  const focusScore = focusPct !== null ? focusPct / 100 : null
  const consistencyScore = studiedDaysLast7 / 7

  let score: number | null
  if (sessions.length < 3) {
    score = null
  } else if (hasAccuracy) {
    score =
      activeRatioScore * 40 +
      (accuracyScore ?? 0) * 30 +
      (focusScore ?? 0) * 20 +
      consistencyScore * 10
  } else {
    score = activeRatioScore * 40 + (focusScore ?? 0) * 45 + consistencyScore * 15
  }

  return {
    score: score === null ? null : Math.round(Math.min(100, Math.max(0, score))),
    weights: hasAccuracy
      ? { activeRatio: 40, accuracy: 30, focus: 20, consistency: 10, hasAccuracy: true, hasFocus: focusScore !== null }
      : { activeRatio: 40, accuracy: null, focus: 45, consistency: 15, hasAccuracy: false, hasFocus: focusScore !== null },
    breakdown: {
      activeRatioScore: Math.round(activeRatioScore * 100),
      accuracyScore: accuracyScore !== null ? Math.round(accuracyScore * 100) : 0,
      focusScore: focusScore !== null ? Math.round(focusScore * 100) : 0,
      consistencyScore: Math.round(consistencyScore * 100),
    },
  }
}

// ---------------------------------------------------------------------------
// ANÁLISE INTELIGENTE (INSIGHTS)
// ---------------------------------------------------------------------------

export interface InsightInput {
  hasPlan: boolean
  sessionsInRange: number
  hoursOfDay: HourBucket[]
  timeOfDayAnalysis: TimeOfDayAnalysis | null
  focusPct: number | null
  questionStats: QuestionStatistics
  streaks: StreakStatistics
  comparisons: ComparisonRow[]
  planning: PlanningStatistics
  revision: RevisionStatistics
  disciplineStats: DisciplineStat[]
  topicStats: TopicStat[]
  timeCards: TimeCardStatistics
  productivity: ProductivityStatistics
  daysSinceLastStudy: number | null
  questionsPerDay: number
}

export function generateInsights(input: InsightInput): Insight[] {
  const insights: Insight[] = []
  const todayRow = input.comparisons.find((c) => c.id === "today_vs_avg")
  const weekRow = input.comparisons.find((c) => c.id === "week_vs_prev")
  const monthRow = input.comparisons.find((c) => c.id === "month_vs_prev")

  if (input.sessionsInRange < 3) {
    insights.push({
      id: "poucas_sessoes",
      severity: "info",
      title: "Ainda poucos dados",
      message:
        "Complete ao menos 3 sessões de estudo para que a análise comece a produzir recomendações personalizadas.",
    })
    return insights
  }

  const minToday = todayRow?.metrics.minutes
  if (
    minToday &&
    minToday.current !== null &&
    minToday.previous !== null &&
    minToday.previous > 0
  ) {
    if (minToday.current >= minToday.previous * 1.2) {
      insights.push({
        id: "hoje_acima",
        severity: "positive",
        title: "Ritmo acima da média",
        message: `Hoje você já estudou ${formatDurationRaw(minToday.current)} — bônus de +${Math.round(((minToday.current - minToday.previous) / minToday.previous) * 100)}% sobre sua média por dia estudado.`,
      })
    } else if (minToday.current <= minToday.previous * 0.5) {
      insights.push({
        id: "hoje_abaixo",
        severity: "warning",
        title: "Começo de dia lento",
        message:
          "Você está abaixo de 50% da sua média diária. Uma sessão de 25 minutos já recoloca o ritmo.",
      })
    }
  }

  if (input.streaks.current >= 3) {
    insights.push({
      id: "streak",
      severity: "positive",
      title: `Sequência de ${input.streaks.current} dias`,
      message: input.streaks.currentEndsToday
        ? "Você está em plena sequência de estudos. Mantenha o hábito hoje!"
        : `Você manteve ${input.streaks.current} dias consecutivos. Sua maior sequência foi de ${input.streaks.longest} dias.`,
    })
  }

  if (input.streaks.longest >= 5 && input.streaks.current < 2) {
    insights.push({
      id: "sequencia_reinicio",
      severity: "info",
      title: "Reinicie sua sequência",
      message: `Sua maior sequência foi de ${input.streaks.longest} dias. Um estudo hoje retoma o hábito — sequências curtas ajudam mais que sessões longas isoladas.`,
    })
  }

  const q = input.questionStats
  if (q.total >= 10 && q.accuracy !== null && q.accuracy < 60) {
    insights.push({
      id: "acuraciabaixa",
      severity: "warning",
      title: `Acurácia de ${Math.round(q.accuracy)}%`,
      message: `Com ${q.total} questões resolvidas, ${q.wrong} erros. Revise os erros dos últimos dias antes de avançar para conteúdo novo.`,
    })
  }

  const criticalTopics = input.topicStats
    .filter((t) => t.questions >= 5 && t.accuracy !== null && t.accuracy < 50)
    .slice(0, 3)
  if (criticalTopics.length > 0) {
    insights.push({
      id: "topicos_fracos",
      severity: "warning",
      title: "Tópicos que precisam de revisão",
      message: criticalTopics
        .map((t) => `${t.topicName} (${Math.round(t.accuracy ?? 0)}%)`)
        .join(", "),
    })
  }

  if (input.timeOfDayAnalysis?.overallBest) {
    const ob = input.timeOfDayAnalysis.overallBest
    insights.push({
      id: "melhor_periodo",
      severity: "positive",
      title: `Melhor horário: ${ob.label} (${ob.range})`,
      message: input.timeOfDayAnalysis.recommendation,
    })
  } else if (input.timeOfDayAnalysis?.notEnoughDataMessage) {
    insights.push({
      id: "melhor_periodo_insuficiente",
      severity: "info",
      title: "Análise de horário",
      message: input.timeOfDayAnalysis.notEnoughDataMessage,
    })
  }

  if (weekRow) {
    const w = weekRow.metrics.minutes
    if (w.previous && w.previous > 0 && w.current !== null) {
      const pct = ((w.current - w.previous) / w.previous) * 100
      if (pct >= 20) {
        insights.push({
          id: "semana_melhor",
          severity: "positive",
          title: "Semana em alta",
          message: `Nesta semana você estuda ${Math.round(pct)}% a mais que na anterior — continue assim.`,
        })
      } else if (pct <= -20) {
        insights.push({
          id: "semana_pior",
          severity: "warning",
          title: "Semana abaixo do esperado",
          message: `Seu tempo de estudo caiu ${Math.abs(Math.round(pct))}% em relação à semana anterior.`,
        })
      }
    }
  }

  if (input.hasPlan && input.planning.adherencePct !== null) {
    if (input.planning.adherencePct >= 100) {
      insights.push({
        id: "plano_aderente",
        severity: "positive",
        title: "Plano 100% cumprido",
        message: `Você já cumpriu ${Math.round(input.planning.adherencePct)}% da meta semanal de ${formatDurationRaw(input.planning.weeklyTargetMinutes)}.`,
      })
    } else if (input.planning.adherencePct < 50) {
      insights.push({
        id: "plano_baixa_aderencia",
        severity: "warning",
        title: "Plano abaixo de 50%",
        message: `Você cumpriu ${Math.round(input.planning.adherencePct)}% da meta semanal (${formatDurationRaw(input.planning.actualWeekMinutes)} de ${formatDurationRaw(input.planning.weeklyTargetMinutes)} planejados).`,
      })
    }
  }

  if (input.revision.overdue > 0) {
    insights.push({
      id: "revisoes_atrasadas",
      severity: "danger",
      title: `${input.revision.overdue} revisões atrasadas`,
      message:
        "Revisões atrasadas aceleram o esquecimento. Reserve 15 minutos para zerar a fila de revisões.",
    })
  } else if (input.revision.totalPending > 0) {
    insights.push({
      id: "revisoes_dia",
      severity: "info",
      title: `${input.revision.totalPending} revisões na fila`,
      message: `Há ${input.revision.totalPending} itens programados (${input.revision.dueToday} para hoje). Revisar em pequenos blocos mantém a memória estável.`,
    })
  }

  const priority = input.disciplineStats
    .slice()
    .sort((a, b) => b.attentionScore - a.attentionScore)[0]
  // Fase H: só com um motivo calculado (antes caía em "não estudada há tempo"
  // mesmo sem esse dado).
  const priorityReason = priority?.attentionReasons[0]
  if (priority && priority.attentionScore >= 40 && priorityReason) {
    insights.push({
      id: "prioridade",
      severity: "warning",
      title: `Foco sugerido: ${priority.name}`,
      message: `Entre suas matérias, ${priority.name} concentra os maiores sinais de atenção: ${priorityReason}.`,
    })
  }

  if (input.daysSinceLastStudy !== null && input.daysSinceLastStudy > 3) {
    insights.push({
      id: "sem_estudo",
      severity: "danger",
      title: `${input.daysSinceLastStudy} dias sem estudar`,
      message: "Após pausas longas, comece com uma revisão rápida antes do conteúdo novo.",
    })
  }

  const bestPeriod = input.hoursOfDay
    .filter((h) => h.minutes > 0)
    .sort((a, b) => b.accuracy ?? -1 - (a.accuracy ?? -1))
  void bestPeriod

  if (input.productivity.score !== null && monthRow) {
    const m = monthRow.metrics.accuracy
    if (m && m.current !== null && m.previous !== null && m.delta !== null && m.delta >= 5) {
      insights.push({
        id: "acuraciamensal",
        severity: "positive",
        title: "Acurácia em evolução",
        message: `Sua acurácia subiu ${Math.round(m.delta)} pontos percentuais no mês.`,
      })
    }
  }

  insights.push({
    id: "visao_geral",
    severity: "info",
    title: "Visão do período",
    message: `No período, você somou ${q.total > 0 ? `${q.total} questões (${Math.round(q.accuracy ?? 0)}% de acerto)` : "estudo registrado sem questões"} e ${formatDurationRaw(input.timeCards.totalMinutes)} de estudo.`,
  })

  return insights
}

// ---------------------------------------------------------------------------
// PRIORIDADES
// ---------------------------------------------------------------------------

export function computePriorities(
  disciplineStats: DisciplineStat[],
  _revisionStats: RevisionStatistics,
): PriorityItem[] {
  return disciplineStats
    .map((d) => {
      const reasons = [...d.attentionReasons]
      let action = "Siga o plano de estudo para esta disciplina."
      if (d.classification === "CRITICO") {
        action = "Retome o estudo imediatamente — comece por uma revisão de 20 minutos."
      } else if (d.classification === "ATENCAO") {
        action = "Priorize esta disciplina nas próximas 2 sessões."
      } else if (d.classification === "EM_DESENVOLVIMENTO") {
        action = "Mantenha a constância: mais um ciclo de prática em 2 dias."
      } else {
        action = "Mantenha com revisões espaçadas a cada 7 dias."
      }
      return {
        disciplineId: d.disciplineId,
        name: d.name,
        area: d.area,
        score: d.attentionScore,
        reasons,
        action,
      }
    })
    .sort((a, b) => b.score - a.score)
}

// ---------------------------------------------------------------------------
// RELATÓRIOS SEMANAIS / MENSAIS
// ---------------------------------------------------------------------------

function reportDeltaText(delta: number | null, isPct: boolean, invert: boolean): string {
  if (delta === null) return "—"
  let sign = ""
  if (delta > 0) sign = "+"
  else if (delta < 0) sign = "-"
  const value = isPct ? `${sign}${Math.round(Math.abs(delta))}pp` : `${sign}${Math.abs(delta)}`
  const up = invert ? delta < 0 : delta > 0
  let arrow = "▼"
  if (up) arrow = "▲"
  else if (delta === 0) arrow = "■"
  return `${value} ${arrow}`
}

/** Relatório: últimos 7 dias vs os 7 anteriores. */
export function computeWeeklyReport(
  buckets: DailyBucket[],
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
): ReportRow[] {
  const today = todayKey(now, timezone)
  const last7Start = addDaysToKey(today, -6)
  const prevStart = last7Start ? addDaysToKey(last7Start, -7) : null
  const prevEnd = last7Start ? addDaysToKey(last7Start, -1) : null

  const cur = last7Start ? buckets.filter((b) => b.date >= last7Start && b.date <= today) : []
  const prev =
    prevStart && prevEnd ? buckets.filter((b) => b.date >= prevStart && b.date <= prevEnd) : []
  const a = aggregateBuckets(cur)
  const b = aggregateBuckets(prev)

  const fmt = (n: number) => (n === 0 ? "0" : n.toLocaleString("pt-BR"))
  const fmtDur = (n: number) => formatDurationRaw(n)
  const numRow = (id: string, label: string, c: number, p: number, invert = false): ReportRow => ({
    id,
    label,
    current: fmt(c),
    previous: fmt(p),
    deltaLabel: reportDeltaText(c - p, false, invert),
    positive: invert ? c < p : c > p,
  })
  const durRow = (id: string, label: string, c: number, p: number): ReportRow => ({
    id,
    label,
    current: fmtDur(c),
    previous: fmtDur(p),
    deltaLabel: reportDeltaText(c - p, false, false),
    positive: c > p,
  })

  const rows: ReportRow[] = []
  rows.push(durRow("tempo", "Tempo de estudo", a.minutes, b.minutes))
  rows.push(numRow("sessoes", "Sessões", a.sessions, b.sessions))
  rows.push(numRow("dias", "Dias estudados", a.studiedDays.size, b.studiedDays.size))
  rows.push(numRow("questoes", "Questões", a.questions, b.questions))
  rows.push(numRow("acertos", "Acertos", a.correct, b.correct))
  const accCur = a.accuracy
  const accPrev = b.accuracy
  rows.push({
    id: "acuraciia",
    label: "Acurácia",
    current: accCur !== null ? `${Math.round(accCur)}%` : "—",
    previous: accPrev !== null ? `${Math.round(accPrev)}%` : "—",
    deltaLabel: reportDeltaText(
      accCur !== null && accPrev !== null ? accCur - accPrev : null,
      true,
      false,
    ),
    positive: accCur !== null && accPrev !== null && accCur >= accPrev,
  })
  const fCur = a.focusAvg
  const fPrev = b.focusAvg
  rows.push({
    id: "foco",
    label: "Foco médio",
    current: fCur !== null ? `${Math.round(fCur)}%` : "—",
    previous: fPrev !== null ? `${Math.round(fPrev)}%` : "—",
    deltaLabel: reportDeltaText(fCur !== null && fPrev !== null ? fCur - fPrev : null, true, false),
    positive: fCur !== null && fPrev !== null && fCur >= fPrev,
  })
  rows.push(numRow("paginas", "Páginas lidas", a.pages, b.pages))
  rows.push(numRow("flashcards", "Flashcards", a.flashcards, b.flashcards))
  rows.push(numRow("pausa", "Minutos em pausa", a.pausedMinutes, b.pausedMinutes, true))

  return rows
}

/** Relatório: mês corrido vs mês anterior completo. */
export function computeMonthlyReport(
  buckets: DailyBucket[],
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
): ReportRow[] {
  const parts = localParts(now.toISOString(), timezone)
  const curMonth = parts
    ? monthKeyFromYmd(parts.year, parts.month)
    : monthKeyOf(todayKey(now, timezone))
  const prevMonth = addMonthsToKey(curMonth, -1)
  const cur = buckets.filter((b) => monthKeyOf(b.date) === curMonth)
  const prev = buckets.filter((b) => monthKeyOf(b.date) === prevMonth)
  const a = aggregateBuckets(cur)
  const b = aggregateBuckets(prev)

  const rows: ReportRow[] = []
  const fmt = (n: number) => (n === 0 ? "0" : n.toLocaleString("pt-BR"))

  rows.push({
    id: "tempo",
    label: "Tempo de estudo",
    current: formatDurationRaw(a.minutes),
    previous: formatDurationRaw(b.minutes),
    deltaLabel: reportDeltaText(a.minutes - b.minutes, false, false),
    positive: a.minutes > b.minutes,
  })
  rows.push({
    id: "dias",
    label: "Dias estudados",
    current: fmt(a.studiedDays.size),
    previous: fmt(b.studiedDays.size),
    deltaLabel: reportDeltaText(a.studiedDays.size - b.studiedDays.size, false, false),
    positive: a.studiedDays.size > b.studiedDays.size,
  })
  rows.push({
    id: "questoes",
    label: "Questões",
    current: fmt(a.questions),
    previous: fmt(b.questions),
    deltaLabel: reportDeltaText(a.questions - b.questions, false, false),
    positive: a.questions > b.questions,
  })
  rows.push({
    id: "sessoes",
    label: "Sessões",
    current: fmt(a.sessions),
    previous: fmt(b.sessions),
    deltaLabel: reportDeltaText(a.sessions - b.sessions, false, false),
    positive: a.sessions > b.sessions,
  })
  rows.push({
    id: "acuraciia",
    label: "Acurácia",
    current: a.accuracy !== null ? `${Math.round(a.accuracy)}%` : "—",
    previous: b.accuracy !== null ? `${Math.round(b.accuracy)}%` : "—",
    deltaLabel: reportDeltaText(
      a.accuracy !== null && b.accuracy !== null ? a.accuracy - b.accuracy : null,
      true,
      false,
    ),
    positive: a.accuracy !== null && b.accuracy !== null && a.accuracy >= b.accuracy,
  })
  rows.push({
    id: "foco",
    label: "Foco médio",
    current: a.focusAvg !== null ? `${Math.round(a.focusAvg)}%` : "—",
    previous: b.focusAvg !== null ? `${Math.round(b.focusAvg)}%` : "—",
    deltaLabel: reportDeltaText(
      a.focusAvg !== null && b.focusAvg !== null ? a.focusAvg - b.focusAvg : null,
      true,
      false,
    ),
    positive: a.focusAvg !== null && b.focusAvg !== null && a.focusAvg >= b.focusAvg,
  })
  rows.push({
    id: "paginas",
    label: "Páginas lidas",
    current: fmt(a.pages),
    previous: fmt(b.pages),
    deltaLabel: reportDeltaText(a.pages - b.pages, false, false),
    positive: a.pages > b.pages,
  })
  rows.push({
    id: "flashcards",
    label: "Flashcards revisados",
    current: fmt(a.flashcards),
    previous: fmt(b.flashcards),
    deltaLabel: reportDeltaText(a.flashcards - b.flashcards, false, false),
    positive: a.flashcards > b.flashcards,
  })

  return rows
}

// ---------------------------------------------------------------------------
// HEATMAP
// ---------------------------------------------------------------------------

export interface HeatmapCell {
  date: string
  minutes: number
  level: 0 | 1 | 2 | 3 | 4
}

/**
 * FÓRMULA (nível do heatmap): 0 = sem estudo; caso contrário, percentis sobre
 * os minutos do período: ≤25% nível 1, ≤50% nível 2, ≤75% nível 3, acima nível 4.
 */
export function buildHeatmap(buckets: DailyBucket[], days: number): HeatmapCell[] {
  const slice = slicesOfBuckets(buckets, days)
  const values = slice
    .filter((b) => b.minutes > 0)
    .map((b) => b.minutes)
    .sort((a, b) => a - b)
  const q25 = values[Math.floor(values.length * 0.25)] ?? 0
  const q50 = values[Math.floor(values.length * 0.5)] ?? 0
  const q75 = values[Math.floor(values.length * 0.75)] ?? 0

  return slice.map((b) => {
    let level: 0 | 1 | 2 | 3 | 4 = 0
    if (b.minutes > 0) {
      if (b.minutes > q75) level = 4
      else if (b.minutes > q50) level = 3
      else if (b.minutes > q25) level = 2
      else level = 1
    }
    return { date: b.date, minutes: b.minutes, level }
  })
}

// ---------------------------------------------------------------------------
// FORMATAÇÃO
// ---------------------------------------------------------------------------

export function formatDurationRaw(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  const h = Math.floor(m / 60)
  const min = m % 60
  if (h === 0) return `${min}min`
  if (min === 0) return `${h}h`
  return `${h}h ${String(min).padStart(2, "0")}min`
}

export function formatMinutesPct(v: number | null): string {
  if (v === null) return "—"
  return `${Math.round(v)}%`
}

export function formatBRDate(key: string): string {
  const d = keyToDate(key)
  if (!d) return key
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`
}

export function formatSmartDate(
  key: string,
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
): string {
  const today = todayKey(now, timezone)
  const diff = daysBetweenKeys(key, today)
  if (diff === 0) return "Hoje"
  if (diff === 1) return "Ontem"
  if (diff > 1 && diff <= 6) {
    const dow = weekdayOfKey(key)
    return dow !== null ? (WEEKDAY_LABELS[dow] ?? key) : key
  }
  return formatBRDate(key)
}
