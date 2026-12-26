// Fase 4D (qualidade): helpers puros extraídos de statistics-center-view.tsx
// sem mudar comportamento. O componente principal e as seções
// (statistics-center-sections.tsx) importam daqui; os testes de comportamento
// vivem em statistics-center-format.test.ts.

import {
  dateKeyOf,
  formatDurationRaw,
  mondayKeyOf,
  type DailyBucket,
  type MetricComparison,
} from "@/application/study-analytics/engine/stats-engine"
import type { StatisticsCenterPayload } from "@/application/study-analytics/statistics-center.action"
import type { ComparisonUnit } from "@/features/statistics/lib/statistics-trend-labels"
import { pluralize } from "@/lib/plural"

/** Fase H: rótulo do card "Semana" pelo dia de início configurado (antes fixo "segunda"). */
export const WEEK_START_LABEL = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"]

export type RangeId = "all" | "7" | "30" | "90" | "365" | "custom"

export const RANGES: { id: RangeId; label: string; days: number }[] = [
  { id: "all", label: "Tudo", days: 0 },
  { id: "7", label: "7 dias", days: 7 },
  { id: "30", label: "30 dias", days: 30 },
  { id: "90", label: "90 dias", days: 90 },
  { id: "365", label: "365 dias", days: 365 },
  { id: "custom", label: "Personalizado", days: 0 },
]

export function rangeDays(range: RangeId, customStart: string, customEnd: string): number {
  if (range === "all") return 0
  if (range !== "custom") return RANGES.find((r) => r.id === range)?.days ?? 30
  const from = new Date(customStart + "T00:00:00")
  const to = new Date(customEnd + "T00:00:00")
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || to < from) return 30
  return Math.round((to.getTime() - from.getTime()) / 86400000) + 1
}

export type CmpKey = "minutes" | "questions" | "accuracy" | "focus" | "pages" | "sessions" | "days"

export function metricCmpValue(m: MetricComparison | undefined, key: CmpKey): string {
  if (!m) return "—"
  const v = m.current
  if (v === null) return "—"
  if (key === "accuracy" || key === "focus") return `${Math.round(v)}%`
  if (key === "minutes") return formatDurationRaw(v)
  return String(Math.round(v))
}

export function formatPlanningSubtitle(planning: {
  weeklyTargetMinutes: number
  weeklyTargetQuestions: number
  weeklyTargetDays: number
  weeklyTargetSource?: "configured" | "suggested" | null
}): string {
  const questionTarget =
    planning.weeklyTargetQuestions > 0
      ? pluralize(planning.weeklyTargetQuestions, "questão", "questões")
      : "sem meta de questões"
  const dayTarget =
    planning.weeklyTargetDays > 0
      ? ` · ${pluralize(planning.weeklyTargetDays, "dia", "dias")}`
      : ""
  // S1.3 — mesma terminologia do Planejamento: derivada dos itens = sugerida.
  const goalKind = planning.weeklyTargetSource === "suggested" ? "Meta sugerida" : "Meta semanal"
  return `${goalKind}: ${formatDurationRaw(planning.weeklyTargetMinutes)} · ${questionTarget}${dayTarget}`
}

/** Percentual/score em pt-BR (vírgula decimal), sem mudar o valor. */
export function formatDecimal(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
}

export function adherenceClass(adherencePct: number | null): string {
  // Sem base (null/NaN): nem verde, nem vermelho — percentual não existe.
  if (adherencePct === null || !Number.isFinite(adherencePct)) return "text-muted-foreground"
  if (adherencePct >= 100) return "text-emerald-700 dark:text-emerald-400"
  if (adherencePct >= 50) return "text-amber-700 dark:text-amber-400"
  return "text-rose-700 dark:text-rose-400"
}

export function daysSinceLastStudyLabel(days: number | null): string {
  if (days === null) return "nunca"
  if (days === 0) return "hoje"
  return `${days}d`
}

export function dateFromToday(today: string, offsetDays: number): string | null {
  const d = new Date(today + "T00:00:00Z")
  d.setUTCDate(d.getUTCDate() + offsetDays)
  return d.toISOString().slice(0, 10)
}

export function filterSessions(
  sessions: StatisticsCenterPayload["sessions"],
  rangeKeys: string[],
  disciplineId: string,
  studyType: string,
  timezone: string,
  isAllRange: boolean,
) {
  if (isAllRange) {
    return sessions.filter((s) => {
      if (disciplineId !== "all" && s.disciplineId !== disciplineId) return false
      if (studyType !== "all" && s.studyType !== studyType) return false
      return true
    })
  }
  const min = rangeKeys[0]
  const max = rangeKeys[rangeKeys.length - 1]
  return sessions.filter((s) => {
    const k = dateKeyOf(s.startedAt, timezone)
    if (!k || !min || !max) return false
    if (k < min || k > max) return false
    if (disciplineId !== "all" && s.disciplineId !== disciplineId) return false
    if (studyType !== "all" && s.studyType !== studyType) return false
    return true
  })
}


export function buildChartData(buckets: DailyBucket[], rangeDays: number, _timezone: string) {
  if (rangeDays > 90) {
    const groups = new Map<string, DailyBucket>()
    buckets.forEach((b) => {
      const monday = mondayKeyOf(b.date)
      if (!monday) return
      let g = groups.get(monday)
      if (!g) {
        g = { ...b }
        groups.set(monday, g)
      } else {
        g.minutes += b.minutes
        g.sessions += b.sessions
        g.questions += b.questions
        g.correct += b.correct
        g.wrong += b.wrong
        g.pages += b.pages
        g.focusSum += b.focusSum
        g.focusCount += b.focusCount
      }
    })
    return [...groups.entries()].map(([monday, g]) => ({
      label: shortDate(monday),
      date: monday,
      minutos: Math.round(g.minutes),
      questoes: g.questions,
      acuracia: g.questions > 0 ? Math.round((g.correct / g.questions) * 100) : null,
      foco: g.focusCount > 0 ? Math.round(g.focusSum / g.focusCount) : null,
      paginas: g.pages,
      sessoes: g.sessions,
    }))
  }
  return buckets.map((b) => ({
    label: shortDate(b.date),
    date: b.date,
    minutos: Math.round(b.minutes),
    questoes: b.questions,
    acuracia: b.accuracy === null ? null : Math.round(b.accuracy),
    foco: b.focusAvg === null ? null : Math.round(b.focusAvg),
    paginas: b.pages,
    sessoes: b.sessions,
  }))
}

export function shortDate(key: string): string {
  const [, m, d] = key.split("-")
  return `${d}/${m}`
}

export function typeLabel(t: string): string {
  const map: Record<string, string> = {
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
  return map[t] ?? t
}

export function focusBarCls(pct: number | null): string {
  if (pct === null) return "bg-muted"
  // V2.5: marca para a quantidade, terracota só abaixo de 50%.
  if (pct >= 50) return "bg-primary"
  return "bg-accent"
}

export function formatEvolutionValue(metric: string, value: number): string {
  if (metric === "minutos") return formatDurationRaw(value)
  if (metric === "acuracia" || metric === "foco") return `${Math.round(value)}%`
  return String(Math.round(value))
}

// ─── Evolução ───────────────────────────────────────────────────────────────

export const EVO_METRICS = [
  { id: "minutos", label: "Tempo" },
  { id: "questoes", label: "Questões" },
  { id: "acuracia", label: "Acurácia" },
  { id: "foco", label: "Foco" },
  { id: "paginas", label: "Páginas" },
  { id: "sessoes", label: "Sessões" },
]

export type EvolutionDataPoint = {
  label: string
  date: string
  minutos: number
  questoes: number
  acuracia: number | null
  foco: number | null
  paginas: number
  sessoes: number
}

export const CMP_UNITS: Record<CmpKey, ComparisonUnit> = {
  minutes: "minutes",
  sessions: "sessions",
  days: "days",
  questions: "questions",
  accuracy: "pp",
  focus: "pp",
  pages: "pages",
}

export const CMP_COLUMNS: { key: CmpKey; label: string }[] = [
  { key: "minutes", label: "Tempo" },
  { key: "sessions", label: "Sessões" },
  { key: "days", label: "Dias" },
  { key: "questions", label: "Questões" },
  { key: "accuracy", label: "Acurácia" },
  { key: "focus", label: "Foco" },
  { key: "pages", label: "Páginas" },
]
