"use client"

import { useCallback, useEffect, useMemo, useState, type ElementType, type ReactNode } from "react"

import {
  AlertTriangle,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Info,
  ListChecks,
  RefreshCw,
  Clock3,
  XCircle,
} from "lucide-react"
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { toast } from "sonner"

import {
  type ComparisonRow,
  type DailyBucket,
  type DisciplineStat,
  type HourBucket,
  type Insight,
  type MetricComparison,
  type PriorityItem,
  type TimeOfDayAnalysis,
  type TopicStat,
  addDaysToKey,
  buildDayBuckets,
  buildDayBucketsFromKeys,
  buildHeatmap,
  computeComparisons,
  computeDisciplineStats,
  computeEditalCoverage,
  computeFocusStatistics,
  computeFrequency,
  computeHoursOfDay,
  computeMonthlyReport,
  computePlanning,
  computePriorities,
  computeProductivity,
  computeQuestionStatistics,
  computeQuestionTrend,
  computeRevisionStatistics,
  computeSessionStatistics,
  computeStreaks,
  computeTimeCards,
  computeTimeOfDayAnalysis,
  computeTopicStats,
  computeWeeklyReport,
  dateKeyOf,
  formatBRDate,
  formatDurationRaw,
  generateInsights,
  keysBetween,
  mondayKeyOf,
  todayKey,
  weekStartKeyOf,
} from "@/application/study-analytics/engine/stats-engine"
import { type StatisticsCenterPayload } from "@/application/study-analytics/statistics-center.action"
import { formatPercentOrDash, percentOf } from "@/application/study-analytics/metrics"
import { Button } from "@/components/ui/button"
import { Metric, MetricStrip } from "@/components/ui/metric"
import { Skeleton } from "@/components/ui/skeleton"
import { buildStatisticsPdf } from "@/features/statistics/lib/statistics-pdf"
import {
  PARTIAL_WINDOW_NOTE,
  buildExportFileName,
  buildExportPeriodLabel,
  buildStatisticsCsv,
  buildTruncationWarnings,
  qualifyWindowTotalLabel,
} from "@/features/statistics/lib/statistics-export"
import {
  disciplineTrendLabel,
  reportDeltaLabel,
  type ComparisonUnit,
} from "@/features/statistics/lib/statistics-trend-labels"
import { pluralize, pluralWord } from "@/lib/plural"
import { useStatisticsActionsRef } from "@/features/statistics/statistics-actions"

import {
  ClassificationChip,
  DeltaBadge,
  EmptyState,
  HeatmapCalendar,
  ProgressBar,
  SectionCard,
} from "./statistics-charts"

const TIMEZONE = "America/Sao_Paulo"

/**
 * Sinal de revisão vazio, usado quando a leitura de revisões falhou (Fase I.6,
 * M3). Não é "zero revisões" apresentado ao aluno: é a ausência de sinal para os
 * derivados (insights e atenção), que só falam de revisão quando há número > 0.
 * A seção de revisões, essa sim, mostra o erro explicitamente.
 */
const EMPTY_REVISION_STATISTICS: ReturnType<typeof computeRevisionStatistics> = {
  totalPending: 0,
  overdue: 0,
  dueToday: 0,
  upcoming: 0,
  completedLast30: 0,
  completionRate: null,
  byDiscipline: [],
}

/** Fase H: rótulo do card "Semana" pelo dia de início configurado (antes fixo "segunda"). */
const WEEK_START_LABEL = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"]

type RangeId = "all" | "7" | "30" | "90" | "365" | "custom"

const RANGES: { id: RangeId; label: string; days: number }[] = [
  { id: "all", label: "Tudo", days: 0 },
  { id: "7", label: "7 dias", days: 7 },
  { id: "30", label: "30 dias", days: 30 },
  { id: "90", label: "90 dias", days: 90 },
  { id: "365", label: "365 dias", days: 365 },
  { id: "custom", label: "Personalizado", days: 0 },
]

function rangeDays(range: RangeId, customStart: string, customEnd: string): number {
  if (range === "all") return 0
  if (range !== "custom") return RANGES.find((r) => r.id === range)?.days ?? 30
  const from = new Date(customStart + "T00:00:00")
  const to = new Date(customEnd + "T00:00:00")
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || to < from) return 30
  return Math.round((to.getTime() - from.getTime()) / 86400000) + 1
}

type CmpKey = "minutes" | "questions" | "accuracy" | "focus" | "pages" | "sessions" | "days"

function metricCmpValue(m: MetricComparison | undefined, key: CmpKey): string {
  if (!m) return "—"
  const v = m.current
  if (v === null) return "—"
  if (key === "accuracy" || key === "focus") return `${Math.round(v)}%`
  if (key === "minutes") return formatDurationRaw(v)
  return String(Math.round(v))
}

function formatPlanningSubtitle(planning: {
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
function formatDecimal(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
}

function adherenceClass(adherencePct: number | null): string {
  // Sem base (null/NaN): nem verde, nem vermelho — percentual não existe.
  if (adherencePct === null || !Number.isFinite(adherencePct)) return "text-muted-foreground"
  if (adherencePct >= 100) return "text-emerald-700 dark:text-emerald-400"
  if (adherencePct >= 50) return "text-amber-700 dark:text-amber-400"
  return "text-rose-700 dark:text-rose-400"
}

function daysSinceLastStudyLabel(days: number | null): string {
  if (days === null) return "nunca"
  if (days === 0) return "hoje"
  return `${days}d`
}

const INSIGHT_STYLES: Record<Insight["severity"], { icon: typeof Info; cls: string }> = {
  positive: { icon: CheckCircle2, cls: "border-emerald-500/30 bg-emerald-500/5" },
  info: { icon: Info, cls: "border-border bg-muted/40" },
  warning: { icon: AlertTriangle, cls: "border-amber-500/30 bg-amber-500/5" },
  danger: { icon: XCircle, cls: "border-rose-500/30 bg-rose-500/5" },
}

export interface StatisticsCenterInitialData {
  payload: StatisticsCenterPayload
  /** Momento (ISO) em que o servidor montou a página. */
  loadedAt: string
}

export function StatisticsCenterView({ initialData }: { initialData?: StatisticsCenterInitialData | null } = {}) {
  const statisticsRef = useStatisticsActionsRef()
  // ── Estado bruto ──────────────────────────────────────────────────────────
  // Fase F (performance): quando a página já trouxe os dados do servidor, a
  // tela nasce pronta — sem esperar o JavaScript carregar, hidratar e só
  // então disparar a Server Action (que ainda entrava na fila de actions).
  const [payload, setPayload] = useState<StatisticsCenterPayload | null>(initialData?.payload ?? null)
  const [loading, setLoading] = useState(!initialData)
  const [error, setError] = useState<string | null>(null)
  const [lastRefresh, setLastRefresh] = useState<Date | null>(() =>
    initialData ? new Date(initialData.loadedAt) : null,
  )

  // Fase F.2: se a página for re-renderizada no servidor (ex.: um estudo salvo
  // nesta aba — a Server Action revalida /estatisticas), os dados novos chegam
  // como um NOVO `initialData`; antes eram ignorados depois da montagem.
  // Padrão "valor da renderização anterior" do React (sem efeito).
  const [seenInitialData, setSeenInitialData] = useState(initialData)
  if (initialData && initialData !== seenInitialData) {
    setSeenInitialData(initialData)
    setPayload(initialData.payload)
    setError(null)
    setLastRefresh(new Date(initialData.loadedAt))
  }

  // ── Filtros ───────────────────────────────────────────────────────────────
  const [range, setRange] = useState<RangeId>("90")
  const [customStart, setCustomStart] = useState("")
  const [customEnd, setCustomEnd] = useState("")
  const [disciplineId, setDisciplineId] = useState<string>("all")
  const [studyType, setStudyType] = useState<string>("all")

  // Com dados do servidor, usa o mesmo "agora" do servidor para o HTML do
  // servidor e o do navegador serem idênticos (sem divergência de hidratação).
  const [now] = useState(() => (initialData ? new Date(initialData.loadedAt) : new Date()))

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    const { data, error: err } = await statisticsRef.current.getStatisticsCenterAction()
    if (err) {
      setError(err)
      if (!silent) toast.error(err)
    } else if (data) {
      setPayload(data)
      setError(null)
      setLastRefresh(new Date())
    }
    if (!silent) setLoading(false)
  }, [statisticsRef])

  const hasInitialData = Boolean(initialData)
  useEffect(() => {
    if (hasInitialData) return
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load, hasInitialData])

  // ── Filtros derivados ─────────────────────────────────────────────────────
  const days = rangeDays(range, customStart, customEnd)
  const isAllRange = range === "all"
  const allSessionKeys = useMemo(() => {
    if (!isAllRange) return [] as string[]
    const keys = new Set<string>()
    for (const s of payload?.sessions ?? []) {
      const k = dateKeyOf(s.startedAt, TIMEZONE)
      if (k) keys.add(k)
    }
    for (const a of payload?.attempts ?? []) {
      if (!a.answeredAt) continue
      const k = dateKeyOf(a.answeredAt, TIMEZONE)
      if (k) keys.add(k)
    }
    return [...keys].sort()
  }, [payload, isAllRange])

  const rangeKeys = useMemo(() => {
    if (isAllRange) return allSessionKeys
    const today = todayKey(now, TIMEZONE)
    if (range === "custom" && customStart && customEnd) {
      return keysBetween(customStart, customEnd)
    }
    const keys: string[] = []
    for (let i = days - 1; i >= 0; i--) {
      const k = dateFromToday(today, -i)
      if (k) keys.push(k)
    }
    return keys
  }, [range, customStart, customEnd, days, now, isAllRange, allSessionKeys])

  const registry = useMemo(() => {
    const m = new Map<string, { id: string; name: string; area: string | null }>()
    ;(payload?.disciplines ?? []).forEach((d) => {
      if (d.id) m.set(d.id, d)
    })
    ;(payload?.sessions ?? []).forEach((s) => {
      if (s.disciplineId && !m.has(s.disciplineId)) {
        m.set(s.disciplineId, {
          id: s.disciplineId,
          name: s.disciplineName ?? s.disciplineId,
          area: s.disciplineArea,
        })
      }
    })
    return m
  }, [payload?.disciplines, payload?.sessions])

  // G2.13: os ids do payload já estão na identidade canônica; um filtro que
  // chegue com id de alias é resolvido para a canônica antes de filtrar.
  const effectiveDisciplineId = useMemo(
    () => (disciplineId === "all" ? "all" : canonicalIdOf(payload?.identity, disciplineId)),
    [disciplineId, payload?.identity],
  )

  const filteredSessions = useMemo(
    () =>
      filterSessions(
        payload?.sessions ?? [],
        rangeKeys,
        effectiveDisciplineId,
        studyType,
        TIMEZONE,
        isAllRange,
      ),
    [payload, rangeKeys, effectiveDisciplineId, studyType, isAllRange],
  )
  const filteredAttempts = useMemo(
    () => filterAttempts(payload?.attempts ?? [], rangeKeys, effectiveDisciplineId, studyType, TIMEZONE, isAllRange),
    [payload, rangeKeys, effectiveDisciplineId, studyType, isAllRange],
  )
  // G2.13: simulados por disciplina (mesmo cálculo da tela de Simulados).
  const simuladosUnavailable = Boolean(payload) && payload?.simulados === null
  const simuladoByDiscipline = useMemo(
    () =>
      simuladoAnalysisByDiscipline(
        filterSimuladosForStatistics(payload?.simulados ?? [], rangeKeys, isAllRange, effectiveDisciplineId),
      ),
    [payload?.simulados, rangeKeys, isAllRange, effectiveDisciplineId],
  )

  // ── Cálculos ──────────────────────────────────────────────────────────────
  const isCustomRange = range === "custom" && Boolean(customStart && customEnd)
  const buckets = useMemo(
    () =>
      isAllRange || isCustomRange
        ? buildDayBucketsFromKeys(filteredSessions, filteredAttempts, rangeKeys, TIMEZONE)
        : buildDayBuckets(
            filteredSessions,
            filteredAttempts,
            Math.max(1, rangeKeys.length),
            now,
            TIMEZONE,
          ),
    [filteredSessions, filteredAttempts, rangeKeys, now, isAllRange, isCustomRange],
  )
  // ── Fase I.8: o que NÃO pôde ser lido ────────────────────────────────────
  // Cada leitura do payload que falha vira estado de erro da SEÇÃO que fala
  // sobre aquele dado — a página continua mostrando o resto, que é verdadeiro.
  const attemptsUnavailable = payload != null && payload.attempts === null
  const editalUnavailable = payload != null && payload.userDisciplines === null
  const planUnavailable = payload?.activePlanError === true
  const weekStartUnknown = payload != null && payload.weekStartDay === null

  // A semana continua começando no domingo quando não há preferência: a regra
  // do produto não mudou. O que a tela passa a saber é QUANDO esse domingo veio
  // de uma leitura que falhou — e aí ela avisa, em vez de apresentar o padrão
  // como se fosse escolha do aluno.
  const weekStartDay = payload?.weekStartDay ?? 0
  const timeCards = useMemo(
    () => computeTimeCards(buckets, now, TIMEZONE, weekStartDay),
    [buckets, now, weekStartDay],
  )
  const sessionStats = useMemo(() => computeSessionStatistics(filteredSessions), [filteredSessions])
  const questionStats = useMemo(
    () => computeQuestionStatistics(filteredSessions, filteredAttempts),
    [filteredSessions, filteredAttempts],
  )
  const focusStats = useMemo(() => computeFocusStatistics(filteredSessions), [filteredSessions])
  const streaks = useMemo(
    () =>
      computeStreaks(
        new Set(buckets.filter((b) => b.minutes > 0).map((b) => b.date)),
        now,
        TIMEZONE,
      ),
    [buckets, now],
  )
  const frequency = useMemo(() => computeFrequency(buckets, now, TIMEZONE, weekStartDay), [buckets, now, weekStartDay])
  // Fase I.6 (achado M3): `null` nas leituras de revisão quer dizer que a consulta
  // não respondeu. Nesse caso NÃO calculamos estatística de revisão: a seção
  // mostra erro em vez de "Sem revisões", e nenhum número de revisão é exibido.
  const revisionStats = useMemo(() => {
    if (!payload || payload.reviewItems === null || payload.reviewsCompletedLast30 === null) return null
    return computeRevisionStatistics(
      payload.reviewItems,
      payload.reviewsCompletedLast30,
      now,
      registry,
    )
  }, [payload, now, registry])
  // Sem dado de revisão não há sinal de revisão: mapa vazio significa "nenhuma
  // informação", e é assim que os derivados (atenção, insights) se comportam —
  // eles ficam calados em vez de afirmar que não há atraso.
  const revisionSignal = useMemo(
    () => revisionStats ?? EMPTY_REVISION_STATISTICS,
    [revisionStats],
  )
  const overdueByDiscipline = useMemo(() => {
    const m = new Map<string, number>()
    revisionStats?.byDiscipline.forEach((d) => m.set(d.disciplineId, d.overdue))
    return m
  }, [revisionStats])

  const disciplineStats = useMemo(
    () =>
      computeDisciplineStats(
        filteredSessions,
        filteredAttempts,
        registry,
        payload?.userDisciplines ?? [],
        overdueByDiscipline,
        timeCards.totalMinutes,
        now,
        TIMEZONE,
      ),
    [
      filteredSessions,
      filteredAttempts,
      registry,
      payload?.userDisciplines,
      overdueByDiscipline,
      timeCards.totalMinutes,
      now,
    ],
  )
  const topicStats = useMemo(
    () => computeTopicStats(filteredSessions, now, TIMEZONE),
    [filteredSessions, now],
  )
  const hoursOfDay = useMemo(
    () => computeHoursOfDay(filteredSessions, filteredAttempts, TIMEZONE),
    [filteredSessions, filteredAttempts],
  )
  const timeOfDayAnalysis = useMemo(
    () => computeTimeOfDayAnalysis(filteredSessions, filteredAttempts, TIMEZONE),
    [filteredSessions, filteredAttempts],
  )
  const comparisons = useMemo(
    () => computeComparisons(buckets, now, TIMEZONE, weekStartDay),
    [buckets, now, weekStartDay],
  )
  // Fase 3C: Planejado × Realizado é a semana ATUAL contra a meta do
  // plano — não pode herdar o filtro de período/disciplina/tipo da
  // tela (período de 7 dias cortava o começo da semana; filtro de
  // disciplina comparava uma disciplina com a meta inteira). Os
  // buckets daqui são do histórico sem filtro, cobrindo a série de 28
  // dias e a semana inteira (inclusive dia futuro dentro da semana,
  // como o Dashboard conta). É o que faz "Questões da semana" bater
  // com o Dashboard.
  const planningBuckets = useMemo(() => {
    const today = todayKey(now, TIMEZONE)
    const weekStart = weekStartKeyOf(today, weekStartDay) ?? today
    const keys = new Set<string>()
    for (let i = 27; i >= 0; i--) {
      const k = addDaysToKey(today, -i)
      if (k) keys.add(k)
    }
    for (let i = 0; i < 7; i++) {
      const k = addDaysToKey(weekStart, i)
      if (k) keys.add(k)
    }
    return buildDayBucketsFromKeys(
      payload?.sessions ?? [],
      payload?.attempts ?? [],
      [...keys].sort(),
      TIMEZONE,
    )
  }, [payload, now, weekStartDay])
  const planning = useMemo(
    () => computePlanning(payload?.activePlan ?? null, planningBuckets, now, TIMEZONE, weekStartDay),
    [payload?.activePlan, planningBuckets, now, weekStartDay],
  )
  const edital = useMemo(
    () => computeEditalCoverage(payload?.userDisciplines ?? [], disciplineStats, registry, now),
    [payload?.userDisciplines, disciplineStats, registry, now],
  )
  const productivity = useMemo(
    () =>
      computeProductivity(
        filteredSessions,
        questionStats,
        focusStats.averagePct,
        frequency.last7Days,
      ),
    [filteredSessions, questionStats, focusStats.averagePct, frequency.last7Days],
  )
  const questionTrend = useMemo(() => computeQuestionTrend(buckets), [buckets])
  const heatmap = useMemo(
    () => buildHeatmap(buckets, Math.min(rangeKeys.length, 365)),
    [buckets, rangeKeys],
  )
  const insights = useMemo(
    () =>
      generateInsights({
        hasPlan: planning.hasPlan,
        sessionsInRange: filteredSessions.length,
        hoursOfDay,
        timeOfDayAnalysis,
        focusPct: focusStats.averagePct,
        questionStats,
        streaks,
        comparisons,
        planning,
        revision: revisionSignal,
        disciplineStats,
        topicStats,
        timeCards,
        productivity,
        daysSinceLastStudy: frequency.daysSinceLastStudy,
        questionsPerDay:
          (isAllRange ? rangeKeys.length : days) > 0
            ? questionStats.total / (isAllRange ? rangeKeys.length : days)
            : 0,
      }),
    [
      filteredSessions.length,
      hoursOfDay,
      timeOfDayAnalysis,
      focusStats.averagePct,
      questionStats,
      streaks,
      comparisons,
      planning,
      revisionSignal,
      disciplineStats,
      topicStats,
      timeCards,
      productivity,
      frequency.daysSinceLastStudy,
      days,
      isAllRange,
      rangeKeys.length,
    ],
  )
  const priorities = useMemo(
    () => computePriorities(disciplineStats, revisionSignal),
    [disciplineStats, revisionSignal],
  )
  const weeklyReport = useMemo(() => computeWeeklyReport(buckets, now, TIMEZONE), [buckets, now])
  const monthlyReport = useMemo(() => computeMonthlyReport(buckets, now, TIMEZONE), [buckets, now])
  const effectiveDays = isAllRange ? rangeKeys.length : days
  const chartData = useMemo(
    () => buildChartData(buckets, effectiveDays, TIMEZONE),
    [buckets, effectiveDays],
  )

  // Opções de filtro (a partir dos dados totais, não filtrados)
  const allSessions = useMemo(() => payload?.sessions ?? [], [payload?.sessions])
  const disciplineOptions = useMemo(() => {
    const byId = new Map<string, string>()
    allSessions.forEach((s) => {
      if (s.disciplineId && !byId.has(s.disciplineId))
        byId.set(s.disciplineId, s.disciplineName ?? s.disciplineId)
    })
    ;(payload?.disciplines ?? []).forEach((d) => {
      if (d.id) byId.set(d.id, d.name)
    })
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [allSessions, payload?.disciplines])
  const typeOptions = useMemo(() => {
    const names = new Set<string>()
    allSessions.forEach((s) => {
      if (s.studyType) names.add(s.studyType)
    })
    return [...names].sort()
  }, [allSessions])

  const hasAnyData = allSessions.length > 0 || filteredSessions.length > 0

  // ── Export ────────────────────────────────────────────────────────────────
  // Fase A1: período/filtros verdadeiros no cabeçalho e no nome do arquivo,
  // CSV com escape (statistics-export.ts) e avisos de truncamento/tentativas
  // viajando junto — número parcial não sai com cara de total.
  const truncationWarnings = buildTruncationWarnings({
    sessionsTruncated: payload?.sessionsTruncated,
    sessionsLimit: payload?.sessionsLimit,
    attemptsTruncated: payload?.attemptsTruncated,
    attemptsLimit: payload?.attemptsLimit,
  })
  const exportFirstKey = rangeKeys[0] ?? null
  const exportLastKey = rangeKeys[rangeKeys.length - 1] ?? null
  const exportPeriodLabel = buildExportPeriodLabel({
    range,
    firstKey: exportFirstKey,
    lastKey: exportLastKey,
  })
  const exportFilterParts: string[] = []
  if (disciplineId !== "all") {
    const name = disciplineOptions.find((d) => d.id === disciplineId)?.name ?? disciplineId
    exportFilterParts.push(`Disciplina: ${name}`)
  }
  if (studyType !== "all") exportFilterParts.push(`Tipo de estudo: ${typeLabel(studyType)}`)
  const exportFiltersLabel =
    exportFilterParts.length > 0 ? exportFilterParts.join(" · ") : null
  const classificationLabels: Record<string, string> = {
    DOMINADO: "Dominado",
    EM_DESENVOLVIMENTO: "Em desenvolvimento",
    ATENCAO: "Atenção",
    CRITICO: "Crítico",
  }
  const exportNotes = [
    ...truncationWarnings,
    ...(attemptsUnavailable
      ? [
          "As tentativas de questões não puderam ser lidas agora; os números de questões deste relatório podem estar incompletos. Atualize a página e exporte de novo para conferir.",
        ]
      : []),
  ]
  const exportGeneratedAtLabel = () => {
    const clickedAt = new Date()
    return (
      `${formatBRDate(todayKey(clickedAt, TIMEZONE))} às ` +
      `${clickedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TIMEZONE })} ` +
      `(${TIMEZONE.replace("_", " ")})`
    )
  }
  const disciplineTrendText = (d: (typeof disciplineStats)[number]) =>
    disciplineTrendLabel({
      trendDirection: d.trendDirection,
      deltaPct: d.accuracyTrend,
      firstHalfMinutes: d.firstHalfMinutes,
      secondHalfMinutes: d.secondHalfMinutes,
    })

  const exportCSV = () => {
    const csv = buildStatisticsCsv({
      periodLabel: exportPeriodLabel,
      filtersLabel: exportFiltersLabel,
      generatedAtLabel: exportGeneratedAtLabel(),
      notes: exportNotes,
      days: buckets,
      disciplines: disciplineStats.map((d) => ({
        name: d.name,
        minutes: d.minutes,
        sessions: d.sessions,
        questions: d.questions,
        correct: d.correct,
        accuracy: d.accuracy,
        trendLabel: disciplineTrendText(d),
        classificationLabel: classificationLabels[d.classification] ?? d.classification,
        attentionScore: d.attentionScore,
      })),
    })
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = buildExportFileName({
      range,
      firstKey: exportFirstKey,
      lastKey: exportLastKey,
      extension: "csv",
    })
    a.click()
    URL.revokeObjectURL(url)
  }

  // Item 12 da P2: o botão "PDF" chamava só a impressão do navegador — nenhum
  // arquivo era gerado e, onde o diálogo de impressão é suprimido, o clique
  // parecia morto. Agora monta um PDF de verdade (sem dependência nova, ver
  // statistics-pdf.ts) com os MESMOS buckets/disciplineStats da tela e do
  // CSV, e baixa como o CSV. Se a geração falhar, o aluno vê o motivo.
  // Fase A1: totais de janela (Hoje/Semana/Mês/30/90 dias) somam os buckets
  // JÁ filtrados — janela que não cabe no período sai marcada como parcial,
  // e janela fora do período é omitida em vez de virar zero fingido.
  const exportPDF = () => {
    try {
      const today = todayKey(now, TIMEZONE)
      const weekStart = weekStartKeyOf(today, weekStartDay) ?? today
      const windowTotals: { label: string; value: string }[] = []
      const addWindowTotal = (
        label: string,
        startKey: string | null,
        minutes: number,
      ) => {
        if (!startKey) return
        const qualified = qualifyWindowTotalLabel(
          label,
          startKey,
          today,
          exportFirstKey,
          exportLastKey,
        )
        if (qualified) {
          windowTotals.push({ label: qualified, value: formatDurationRaw(minutes) })
        }
      }
      addWindowTotal("Hoje", today, timeCards.todayMinutes)
      addWindowTotal("Semana", weekStart, timeCards.weekMinutes)
      addWindowTotal("Mês", `${today.slice(0, 8)}01`, timeCards.monthMinutes)
      addWindowTotal("Últimos 30 dias", addDaysToKey(today, -29), timeCards.last30Minutes)
      addWindowTotal("Últimos 90 dias", addDaysToKey(today, -89), timeCards.last90Minutes)
      const hasPartialWindow = windowTotals.some((t) => t.label.includes("parcial"))
      const bytes = buildStatisticsPdf({
        periodLabel: exportPeriodLabel,
        filtersLabel: exportFiltersLabel,
        generatedAtLabel: exportGeneratedAtLabel(),
        totals: [
          { label: "Tempo total no período", value: formatDurationRaw(timeCards.totalMinutes) },
          { label: "Dias estudados", value: String(timeCards.studiedDayCount) },
          ...windowTotals,
          { label: "Média por dia estudado", value: formatDurationRaw(timeCards.avgPerStudiedDay) },
          { label: "Média por dia do período", value: formatDurationRaw(timeCards.avgPerPeriodDay) },
          { label: "Sessões", value: String(sessionStats.total) },
          { label: "Sessões concluídas", value: String(sessionStats.completed) },
          { label: "Sessões interrompidas", value: String(sessionStats.interrupted) },
          { label: "Questões", value: String(questionStats.total) },
          { label: "Acertos", value: String(questionStats.correct) },
          { label: "Erros", value: String(questionStats.wrong) },
          {
            label: "Acurácia",
            value: questionStats.accuracy === null ? "—" : `${Math.round(questionStats.accuracy)}%`,
          },
          {
            label: "Foco médio",
            value: focusStats.average === null ? "—" : `${Math.round(focusStats.average)}%`,
          },
          {
            label: "Sequência atual (no período)",
            value: `${streaks.current} ${streaks.current === 1 ? "dia" : "dias"}`,
          },
          { label: "Maior sequência (no período)", value: pluralize(streaks.longest, "dia", "dias") },
        ],
        disciplines: disciplineStats.map((d) => ({
          name: d.name,
          timeLabel: formatDurationRaw(d.minutes),
          sessions: d.sessions,
          questions: d.questions,
          correct: d.correct,
          accuracyLabel: d.accuracy === null ? "—" : `${Math.round(d.accuracy)}%`,
          classificationLabel: classificationLabels[d.classification] ?? d.classification,
        })),
        days: buckets.map((b) => ({
          dateLabel: formatBRDate(b.date),
          minutes: b.minutes,
          sessions: b.sessions,
          questions: b.questions,
          correct: b.correct,
          wrong: b.wrong,
          accuracyLabel: b.accuracy === null ? "—" : `${Math.round(b.accuracy)}%`,
          focusLabel: b.focusAvg === null ? "—" : `${Math.round(b.focusAvg)}%`,
          pages: b.pages,
          flashcards: b.flashcards,
        })),
        notes: [...exportNotes, ...(hasPartialWindow ? [PARTIAL_WINDOW_NOTE] : [])],
      })
      const blob = new Blob([bytes], { type: "application/pdf" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = buildExportFileName({
        range,
        firstKey: exportFirstKey,
        lastKey: exportLastKey,
        extension: "pdf",
      })
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success("PDF das estatísticas gerado. Confira a pasta de downloads.")
    } catch (err) {
      toast.error(
        err instanceof Error
          ? `Não foi possível gerar o PDF: ${err.message}`
          : "Não foi possível gerar o PDF das estatísticas.",
      )
    }
  }

  if (loading && !payload) {
    // Skeleton espelhando o layout real: barra de filtros, seção de tempo
    // com as duas faixas de métricas, cartões base e gráfico de evolução.
    return (
      <div role="status" aria-label="Carregando estatísticas" aria-busy="true" className="space-y-5">
        <span className="sr-only">Carregando estatísticas…</span>
        <div className="flex flex-col gap-3 border-b border-border pb-4 2xl:flex-row 2xl:items-end 2xl:justify-between">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <div className="space-y-1">
              <Skeleton className="h-3 w-14 rounded-md" />
              <Skeleton className="h-8 w-72 max-w-full rounded-md" />
            </div>
            <div className="space-y-1">
              <Skeleton className="h-3 w-16 rounded-md" />
              <Skeleton className="h-8 w-48 max-w-full rounded-md" />
            </div>
            <div className="space-y-1">
              <Skeleton className="h-3 w-20 rounded-md" />
              <Skeleton className="h-8 w-40 max-w-full rounded-md" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-8 w-24 rounded-md" />
            <Skeleton className="h-8 w-20 rounded-md" />
            <Skeleton className="h-8 w-20 rounded-md" />
          </div>
        </div>
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-32 rounded-md" />
            <Skeleton className="h-3 w-72 max-w-full rounded-md" />
          </div>
          <MetricStrip className="-mx-4">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton className="h-3 w-16 rounded-md" />
                <Skeleton className="h-6 w-14 rounded-md" />
                <Skeleton className="h-3 w-20 rounded-md" />
              </div>
            ))}
          </MetricStrip>
          <MetricStrip className="-mx-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton className="h-3 w-24 rounded-md" />
                <Skeleton className="h-6 w-14 rounded-md" />
                <Skeleton className="h-3 w-28 rounded-md" />
              </div>
            ))}
          </MetricStrip>
        </section>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-3 rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-3 w-full rounded-md" />
              <Skeleton className="h-3 w-full rounded-md" />
              <Skeleton className="h-3 w-2/3 rounded-md" />
            </div>
          ))}
        </div>
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <Skeleton className="h-4 w-36 rounded-md" />
          <Skeleton className="h-48 w-full rounded-lg sm:h-60" />
        </section>
      </div>
    )
  }

  if (error && !payload) {
    return (
      <div role="alert" className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
        <p className="font-semibold text-foreground mb-1">
          Não foi possível carregar suas estatísticas
        </p>
        <p className="mb-4">{error}</p>
        <Button onClick={() => load()}>Tentar novamente</Button>
      </div>
    )
  }

  return (
    <div className="space-y-5 print:space-y-4">
      {/* ===================== FILTROS (toolbar) ===================== */}
      {/* Fase E — o título da página fica no cabeçalho fixo; aqui ficam só os
          filtros e as ações, numa única barra que quebra de forma previsível. */}
      <div className="flex flex-col gap-3 border-b border-border pb-4 2xl:flex-row 2xl:items-end 2xl:justify-between print:hidden">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="max-w-full min-w-0 space-y-1">
            <p id="stats-range-label" className="text-xs text-muted-foreground">Período</p>
            <div
              role="group"
              aria-labelledby="stats-range-label"
              className="flex max-w-full items-center overflow-x-auto rounded-md bg-muted p-0.5"
            >
              {RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRange(r.id)}
                  aria-pressed={range === r.id}
                  className={`whitespace-nowrap rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    range === r.id
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {range === "custom" && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={customStart}
                max={customEnd || undefined}
                aria-label="Data inicial"
                onChange={(e) => setCustomStart(e.target.value)}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
              />
              <input
                type="date"
                value={customEnd}
                min={customStart || undefined}
                aria-label="Data final"
                onChange={(e) => setCustomEnd(e.target.value)}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
              />
            </div>
          )}

          <label className="space-y-1">
            <span className="block text-xs text-muted-foreground">Disciplina</span>
            <select
              value={disciplineId}
              onChange={(e) => setDisciplineId(e.target.value)}
              className="h-8 w-48 max-w-[calc(100vw-2rem)] rounded-md border border-input bg-card px-2 text-xs text-foreground"
            >
              <option value="all">Todas</option>
              {disciplineOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-xs text-muted-foreground">Tipo de estudo</span>
            <select
              value={studyType}
              onChange={(e) => setStudyType(e.target.value)}
              className="h-8 w-40 max-w-[calc(100vw-2rem)] rounded-md border border-input bg-card px-2 text-xs text-foreground"
            >
              <option value="all">Todos</option>
              {typeOptions.map((t) => (
                <option key={t} value={t}>
                  {typeLabel(t)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-1 text-xs text-muted-foreground tabular-nums">
            {filteredSessions.length} {filteredSessions.length === 1 ? "sessão" : "sessões"} no período
            {lastRefresh && (
              <>
                {" "}
                · atualizado às{" "}
                {lastRefresh.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TIMEZONE })}
              </>
            )}
          </p>
          <Button variant="outline" size="sm" onClick={() => load(true)}>
            <RefreshCw aria-hidden className="h-3.5 w-3.5" /> Atualizar
          </Button>
          <Button variant="outline" size="sm" onClick={exportCSV}>
            <Download aria-hidden className="h-3.5 w-3.5" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={exportPDF}
            title="Baixar relatório das estatísticas em PDF (mesmos números da tela)"
          >
            <Download aria-hidden className="h-3.5 w-3.5" /> PDF
          </Button>
        </div>
      </div>

      {truncationWarnings.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[13px] leading-snug text-foreground"
        >
          {truncationWarnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </div>
      )}

      {!hasAnyData && (
        <div className="rounded-lg border border-dashed border-border p-4 text-center">
          <p className="text-sm font-medium text-foreground mb-1">
            Nenhum estudo registrado no período
          </p>
          <p className="text-[13px] text-muted-foreground mb-4">
            Registre uma sessão de estudo para começar a ver suas estatísticas reais.
          </p>
          <Button asChild size="sm">
            <a href="/dashboard/history">Registrar sessão</a>
          </Button>
        </div>
      )}

      {/* ===================== CARDS DE TEMPO ===================== */}
      <SectionCard
        title="Tempo de estudo"
        subtitle={`Hoje, semana, mês e janelas no período selecionado (fuso ${TIMEZONE.replace("_", " ")})`}
      >
        <MetricStrip className="-mx-4">
          <Metric
            label="Hoje"
            value={formatDurationRaw(timeCards.todayMinutes)}
            hint="sessões de hoje"
          />
          <Metric
            label="Semana"
            value={formatDurationRaw(timeCards.weekMinutes)}
            hint={`${WEEK_START_LABEL[weekStartDay] ?? "domingo"} → hoje`}
          />
          <Metric
            label="Mês"
            value={formatDurationRaw(timeCards.monthMinutes)}
            hint="dia 1 → hoje"
          />
          <Metric
            label="Últimos 30d"
            value={formatDurationRaw(timeCards.last30Minutes)}
            hint="janela móvel"
          />
          <Metric
            label="Últimos 90d"
            value={formatDurationRaw(timeCards.last90Minutes)}
            hint="janela móvel"
          />
          <Metric
            label="Total no período"
            value={formatDurationRaw(timeCards.totalMinutes)}
            hint={`${pluralize(timeCards.studiedDayCount, "dia", "dias")} ${pluralWord(timeCards.studiedDayCount, "estudado", "estudados")}`}
          />
        </MetricStrip>
        <MetricStrip className="-mx-4">
          <Metric
            label="Média por dia estudado"
            value={formatDurationRaw(timeCards.avgPerStudiedDay)}
            hint="minutos ÷ dias com sessão"
          />
          <Metric
            label="Média por dia do período"
            value={formatDurationRaw(timeCards.avgPerPeriodDay)}
            hint="minutos ÷ dias do período"
          />
          <Metric
            label="Maior dia"
            value={timeCards.bestDay ? formatDurationRaw(timeCards.bestDay.minutes) : "—"}
            hint={timeCards.bestDay ? formatBRDate(timeCards.bestDay.date) : "sem estudo"}
          />
          <Metric
            label="Menor dia"
            value={timeCards.worstDay ? formatDurationRaw(timeCards.worstDay.minutes) : "—"}
            hint={timeCards.worstDay ? formatBRDate(timeCards.worstDay.date) : "—"}
          />
        </MetricStrip>
        {timeCards.totalMinutes === 0 && filteredSessions.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Há sessões registradas, mas nenhuma com duração válida no período.
          </p>
        )}
      </SectionCard>

      {/* ===================== MÉTRICAS BASE ===================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <SectionCard title="Sessões" subtitle="Concluídas e interrompidas">
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total</span>
              <span className="font-semibold">{sessionStats.total}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Média de duração</span>
              <span className="font-semibold">{formatDurationRaw(sessionStats.averageMinutes)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Mais longa</span>
              <span className="font-semibold">{formatDurationRaw(sessionStats.longestMinutes)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Concluídas</span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">{sessionStats.completed}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Interrompidas</span>
              <span className="font-semibold text-amber-700 dark:text-amber-400">{sessionStats.interrupted}</span>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="Desempenho"
          subtitle={`${pluralize(questionStats.total, "questão", "questões")} no período`}
        >
          <div className="flex items-center gap-4">
            <Donut value={questionStats.accuracy} size={84} />
            <div className="space-y-1 text-sm flex-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Acertos</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">{questionStats.correct}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Erros</span>
                <span className="font-semibold text-rose-700 dark:text-rose-400">{questionStats.wrong}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Acurácia</span>
                <span className="font-semibold">
                  {questionStats.accuracy === null ? "—" : `${Math.round(questionStats.accuracy)}%`}
                </span>
              </div>
            </div>
          </div>
          {questionStats.total === 0 && (
            <p className="text-xs text-muted-foreground">
              Acurácia aparece quando houver questões respondidas (manual ou pela plataforma).
            </p>
          )}
        </SectionCard>

        <SectionCard title="Qualidade" subtitle="Foco e pausas">
          <div className="text-sm">
            <div className="metric-value text-3xl mb-1">
              {focusStats.average === null ? "—" : `${Math.round(focusStats.average)}%`}
            </div>
            <p className="text-xs text-muted-foreground mb-3">foco médio das sessões</p>
            <ProgressBar pct={focusStats.average ?? 0} barClass={focusBarCls(focusStats.average)} />
            <div className="flex justify-between mt-2 text-xs text-muted-foreground">
              <span>Ativo {formatDurationRaw(focusStats.totalActiveMinutes)}</span>
              <span>Pausa {formatDurationRaw(focusStats.totalPausedMinutes)}</span>
            </div>
            <div className="flex justify-between mt-1 text-xs text-muted-foreground">
              <span>
                {focusStats.activeRatio !== null
                  ? `${Math.round(focusStats.activeRatio * 100)}% do tempo ativo`
                  : ""}
              </span>
              <span>
                {focusStats.best !== null ? `melhor ${Math.round(focusStats.best)}%` : ""}
              </span>
            </div>
          </div>
        </SectionCard>

        {/* Fase 3C: a sequência sai dos buckets filtrados — o escopo
            vai no subtítulo para não contradizer o recorde do
            histórico inteiro (ex.: maior sequência de 47 dias fora do
            período de 90 dias/filtro não aparece aqui). */}
        <SectionCard
          title="Constância"
          subtitle={`Sequência e frequência no período selecionado (${exportPeriodLabel})${exportFiltersLabel ? ` · ${exportFiltersLabel}` : ""}`}
        >
          <div className="text-sm space-y-1.5">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Sequência atual</span>
              <span className="font-semibold text-lg">
                {streaks.current} {streaks.current === 1 ? "dia" : "dias"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Maior sequência no período</span>
              <span className="font-semibold">{pluralize(streaks.longest, "dia", "dias")}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Últimos 7 dias</span>
              <span className="font-semibold">{frequency.last7Days} de 7</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Últimos 30 dias</span>
              <span className="font-semibold">{frequency.last30Days} de 30</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Média semanal</span>
              <span className="font-semibold">
                {/* pt-BR: "0,3 dia" (singular até 1), "2,0 dias" */}
                {frequency.weeklyAvgDays.toLocaleString("pt-BR", {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}{" "}
                {frequency.weeklyAvgDays > 0 && frequency.weeklyAvgDays <= 1 ? "dia" : "dias"}
              </span>
            </div>
            {frequency.daysSinceLastStudy !== null && frequency.daysSinceLastStudy > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400 font-semibold">
                {pluralize(frequency.daysSinceLastStudy, "dia", "dias")} sem estudar
                {streaks.current === 0 ? " — quebre o ciclo hoje" : ""}
              </p>
            )}
            {/* V2.5: removido o "Sequência de N dias!" em verde — repetia a linha
                "Sequência atual" logo acima, só como comemoração. */}
          </div>
        </SectionCard>
      </div>

      {/* ===================== EVOLUÇÃO ===================== */}
      <EvolutionChart
        data={chartData}
        rangeDays={effectiveDays}
        empty={filteredSessions.length === 0}
      />

      {/* ===================== HEATMAP ===================== */}
      <SectionCard
        title="Calendário de atividade"
        subtitle="Intensidade de estudo por dia (nível por percentil)"
        action={<HeatmapLegendNote weekStartUnknown={weekStartUnknown} />}
      >
        {heatmap.length > 0 ? (
          <HeatmapCalendar cells={heatmap} now={now} timezone={TIMEZONE} />
        ) : (
          <EmptyState title="Sem dados" message="Sem dados no período selecionado." />
        )}
      </SectionCard>

      {/* ===================== DISCIPLINAS ===================== */}
      <DisciplinasSection
        stats={disciplineStats}
        totalMinutes={timeCards.totalMinutes}
        empty={filteredSessions.length === 0}
        simuladoByDiscipline={simuladoByDiscipline}
        simuladosUnavailable={simuladosUnavailable}
        mergedNames={payload?.identity?.memberNames ?? {}}
      />

      {/* ===================== TÓPICOS ===================== */}
      <SectionCard
        title="Matérias (tópicos)"
        subtitle="Agrupados por tema registrado nas sessões no período — tempo é a duração dessas sessões; classificação pela mesma regra das disciplinas"
      >
        {topicStats.length === 0 ? (
          <EmptyState title="Sem tópicos" message="Registre tópicos nas sessões (ex.: “Controle de Constitucionalidade”) para ver o desempenho por assunto." />
        ) : (
          <div className="overflow-x-auto sm:max-h-96 sm:overflow-auto">
            <table className="w-full min-w-[640px] text-xs">
              <thead>
                <tr className="type-label border-b">
                  <th className="py-2.5 px-3 text-left font-semibold">Tópico</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Disciplina</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Tempo</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Questões</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Acurácia</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {topicStats.slice(0, 50).map((t) => (
                  <tr
                    key={`${t.disciplineId}-${t.topicName}`}
                    className="border-t border-border/40 hover:bg-muted/20 transition-colors"
                  >
                    <td className="py-2.5 px-3 font-semibold">{t.topicName}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">{t.disciplineName}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatDurationRaw(t.minutes)}
                    </td>
                    <td className="py-2.5 px-3 text-right">{t.questions}</td>
                    <td className="py-2.5 px-3 text-right font-semibold">
                      {t.accuracy === null ? "—" : `${Math.round(t.accuracy)}%`}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <ClassificationChip classification={t.classification} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* ===================== QUESTÕES ===================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard
          title="Questões ao longo do tempo"
          subtitle="Volume diário e acurácia em linha"
        >
          {attemptsUnavailable ? (
            <EmptyState
              title="Questões indisponíveis"
              message="Não foi possível carregar suas tentativas de questões. Isto não significa que você não respondeu nenhuma — atualize a página em instantes."
            />
          ) : questionTrend.length === 0 ? (
            <EmptyState title="Sem questões" message="Sem questões registradas no período." />
          ) : (
            <div className="h-44 sm:h-56">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={questionTrend}
                  margin={{ top: 5, right: 10, bottom: 5, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={shortDate}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    yAxisId="q"
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickLine={false}
                    axisLine={false}
                    width={28}
                  />
                  <YAxis
                    yAxisId="a"
                    orientation="right"
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickLine={false}
                    axisLine={false}
                    width={30}
                  />
                  <Tooltip content={<QTooltip />} />
                  <Legend
                    wrapperStyle={{ fontSize: "11px" }}
                    formatter={(v) => (
                      <span style={{ color: "hsl(var(--muted-foreground))" }}>{v}</span>
                    )}
                  />
                  <Bar
                    yAxisId="q"
                    dataKey="questions"
                    name="Questões"
                    fill="hsl(var(--primary))"
                    radius={[3, 3, 0, 0]}
                    barSize={Math.max(2, Math.min(10, 360 / questionTrend.length))}
                  />
                  <Line
                    yAxisId="a"
                    type="monotone"
                    dataKey="accuracy"
                    name="Acurácia %"
                    stroke="#22c55e"
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Mapa de erros"
          subtitle="Onde os erros se concentram (rever antes de avançar)"
        >
          <ErrorMap
            disciplineStats={disciplineStats}
            topicStats={topicStats.filter((t) => t.wrong > 0)}
            empty={questionStats.total === 0}
            unavailable={attemptsUnavailable}
          />
        </SectionCard>
      </div>

      {/* ===================== PRODUTIVIDADE ===================== */}
      <SectionCard
        title="Produtividade"
        subtitle="Índice 0-100 com fórmula documentada abaixo"
        action={
          productivity.score !== null ? (
            <span className="metric-value text-3xl text-foreground">
              {formatDecimal(productivity.score)}
            </span>
          ) : null
        }
      >
        {productivity.score === null ? (
          <div>
            <EmptyState title="Produtividade indisponível" message="Complete ao menos 3 sessões no período para calcular o índice de produtividade — a fórmula soma tempo ativo (40%), acurácia (30%), foco (20%) e constância (10%); com menos de 5 questões a acurácia sai e os pesos passam a 40%, 45% e 15%." />
          </div>
        ) : (
          <MetricStrip className="-mx-4">
            {/* Fase H: pesos e valores conforme o cálculo realmente feito. */}
            <Metric
              label={`Tempo ativo (${productivity.weights?.activeRatio ?? 40}%)`}
              value={`${formatDecimal(productivity.breakdown.activeRatioScore)}%`}
              hint="minutos ativos ÷ duração total"
            />
            <Metric
              label={
                productivity.weights?.accuracy
                  ? `Acurácia (${productivity.weights.accuracy}%)`
                  : "Acurácia (fora do índice)"
              }
              value={
                productivity.weights?.hasAccuracy === false
                  ? "—"
                  : `${formatDecimal(productivity.breakdown.accuracyScore)}%`
              }
              hint={
                productivity.weights?.hasAccuracy === false
                  ? "menos de 5 questões no período"
                  : "com ≥5 questões no período"
              }
            />
            <Metric
              label={`Foco (${productivity.weights?.focus ?? 20}%)`}
              value={
                productivity.weights?.hasFocus === false ? "—" : `${formatDecimal(productivity.breakdown.focusScore)}%`
              }
              hint={
                productivity.weights?.hasFocus === false
                  ? "sem foco registrado (conta como 0 no índice)"
                  : "foco médio das sessões"
              }
            />
            <Metric
              label={`Constância (${productivity.weights?.consistency ?? 10}%)`}
              value={`${formatDecimal(productivity.breakdown.consistencyScore)}%`}
              hint="dias estudados nos últimos 7"
            />
          </MetricStrip>
        )}
      </SectionCard>

      {/* ===================== ANÁLISE INTELIGENTE ===================== */}
      <SectionCard
        title="Observações sobre seus dados"
        subtitle="Padrões calculados a partir dos seus registros de estudo"
      >
        <BestTimeOfDaySection analysis={timeOfDayAnalysis} />
        {insights.length === 0 ? (
          <EmptyState title="Ainda sem observações" message="Registre mais sessões para que padrões possam ser calculados." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {insights.map((ins) => {
              const style = INSIGHT_STYLES[ins.severity]
              const Icon = style.icon
              return (
                <div key={ins.id} className={`rounded-lg border p-4 flex gap-3 ${style.cls}`}>
                  <Icon className="h-4 w-4 mt-0.5 shrink-0 text-foreground/70" />
                  <div>
                    <p className="text-xs font-semibold text-foreground">{ins.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                      {ins.message}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </SectionCard>

      {/* ===================== PRIORIDADES ===================== */}
      <SectionCard
        title="Prioridades de estudo"
        subtitle="Score de atenção 0-100: desempenho 30% · erros 15% · abandono 20% · revisão atrasada 15% · cobertura 10% · tendência 10%"
        action={<ListChecks className="h-4 w-4 text-primary" />}
      >
        {priorities.length === 0 ? (
          <EmptyState title="Sem prioridades" message="Sem disciplinas estudadas no período." />
        ) : (
          <PrioritiesList priorities={priorities} />
        )}
      </SectionCard>

      {/* ===================== REVISÕES ===================== */}
      <RevisionSection revision={revisionStats} />

      {/* ===================== PLANEJADO X REALIZADO ===================== */}
      <SectionCard
        title="Planejado × Realizado"
        subtitle={
          planning.hasPlan
            ? formatPlanningSubtitle(planning)
            : "Sem plano ativo — crie um plano no concurso para acompanhar aqui"
        }
        action={
          planning.hasPlan ? (
            <span className={`text-xs font-semibold ${adherenceClass(planning.adherencePct)}`}>
              {/* A1: sem base (adherencePct null/NaN) é "—", nunca NaN%/0%. */}
              {formatPercentOrDash(
                planning.adherencePct === null ? null : Math.round(planning.adherencePct),
              )}{" "}
              da meta semanal
            </span>
          ) : null
        }
      >
        {planUnavailable ? (
          <EmptyState
            title="Plano indisponível"
            message="Não foi possível consultar seu plano de estudo. Isto não quer dizer que você está sem plano ativo — atualize a página em instantes."
          />
        ) : !planning.hasPlan ? (
          <EmptyState title="Sem plano ativo" message="Quando houver um plano ativo, o gráfico mostra o planejado por dia da semana (pela grade do plano) contra o realizado." />
        ) : (
          <>
            <MetricStrip className="-mx-4">
              <Metric
                label={planning.weeklyTargetSource === "suggested" ? "Meta sugerida" : "Meta semanal"}
                value={formatDurationRaw(planning.weeklyTargetMinutes)}
                hint="minutos planejados"
              />
              <Metric
                label="Realizado na semana"
                value={formatDurationRaw(planning.actualWeekMinutes)}
                hint={`${pluralize(planning.actualWeekDays, "dia", "dias")} · semana atual`}
              />
              <Metric
                label="Aderência"
                value={formatPercentOrDash(
                  planning.adherencePct === null ? null : Math.round(planning.adherencePct),
                )}
                hint="realizado ÷ meta semanal"
              />
              <Metric
                label="Questões da semana"
                value={String(planning.actualWeekQuestions)}
                hint={
                  planning.weeklyTargetQuestions > 0
                    ? `meta ${planning.weeklyTargetQuestions} · semana atual, mesma conta do Dashboard`
                    : "sem meta · semana atual, mesma conta do Dashboard"
                }
              />
            </MetricStrip>
            <div className="h-40 sm:h-48">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={planning.series}
                  margin={{ top: 5, right: 10, bottom: 5, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={shortDate}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={32}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickLine={false}
                    axisLine={false}
                    width={40}
                    tickFormatter={(v: number) => formatDurationRaw(v)}
                  />
                  <Tooltip content={<PlanTooltip />} />
                  <Legend
                    wrapperStyle={{ fontSize: "11px" }}
                    formatter={(v) => (
                      <span style={{ color: "hsl(var(--muted-foreground))" }}>{v}</span>
                    )}
                  />
                  <Bar
                    dataKey="actualMinutes"
                    name="Realizado"
                    fill="hsl(var(--primary))"
                    radius={[3, 3, 0, 0]}
                  />
                  <Line
                    type="stepAfter"
                    dataKey="plannedMinutes"
                    name="Planejado"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </SectionCard>

      {/* ===================== EDITAL ===================== */}
      <SectionCard
        title="Progresso no edital"
        subtitle="Status das disciplinas do seu concurso e cobertura geral"
        action={
          <div className="flex items-center gap-2">
            <span className="metric-value text-2xl text-foreground">
              {edital.total > 0 ? `${Math.round(edital.percentage)}%` : "—"}
            </span>
            <div className="w-28">
              <ProgressBar pct={edital.percentage} />
            </div>
          </div>
        }
      >
        {editalUnavailable ? (
          <EmptyState
            title="Edital indisponível"
            message="Não foi possível carregar suas disciplinas. Isto não significa que você está sem edital cadastrado — atualize a página em instantes."
          />
        ) : edital.total === 0 ? (
          <EmptyState title="Sem edital" message="Adicione um concurso (edital) para acompanhar a cobertura por disciplina." />
        ) : (
          <>
            <MetricStrip className="-mx-4">
              <Metric label="Total" value={edital.total} hint="disciplinas no edital" />
              <Metric
                label="Tópicos concluídos"
                value={`${edital.topicsCompleted}/${edital.topicsTotal}`}
                hint={edital.topicsTotal > 0 ? "cobertura por tópicos do edital" : "sem tópicos cadastrados"}
              />
              {/* Fase 3C: rótulo em pt-BR — o código cru do status
                  (EM_ESTUDO/NOT_STARTED) não vai para a tela. */}
              <Metric label="Em estudo" value={edital.studying} hint="disciplinas em estudo" />
              <Metric label="Não iniciadas" value={edital.notStarted} hint="disciplinas não iniciadas" />
            </MetricStrip>
            <div role="region" aria-label="Disciplinas do edital (tabela rolável)" tabIndex={0} className="max-h-72 overflow-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              <table className="w-full text-xs min-w-[480px]">
                <thead>
                  <tr className="type-label border-b">
                    <th className="py-2.5 px-3 text-left font-semibold">Disciplina</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Área</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Estudado</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Última sessão</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {edital.byDiscipline.map((d) => (
                    <tr key={d.disciplineId} className="border-t border-border/40 hover:bg-muted/20 transition-colors">
                      <td className="py-2.5 px-3 font-semibold">{d.name}</td>
                      <td className="py-2.5 px-3 text-muted-foreground">{d.area ?? "—"}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {formatDurationRaw(d.studiedMinutes)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {daysSinceLastStudyLabel(d.daysSinceLastStudy)}
                      </td>
                      <td className="py-2.5 px-3 text-right">{statusLabel(d.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SectionCard>

      {/* ===================== EU VS EU ===================== */}
      <SectionCard
        title="Eu × Eu"
        subtitle="Comparações do período atual contra seus próprios períodos anteriores"
      >
        <ComparisonsTable rows={comparisons} />
      </SectionCard>

      {/* ===================== HORÁRIOS ===================== */}
      <SectionCard
        title="Períodos do dia"
        subtitle="Manhã, tarde, noite e madrugada — por tempo e desempenho registrado"
      >
        <HoursSection hours={hoursOfDay} empty={filteredSessions.length === 0} />
      </SectionCard>

      {/* ===================== RESUMOS ===================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard title="Resumo semanal" subtitle="Últimos 7 dias em relação aos 7 anteriores">
          <ReportTable rows={weeklyReport} />
        </SectionCard>
        <SectionCard title="Resumo mensal" subtitle="Mês corrido em relação ao mês anterior completo">
          <ReportTable rows={monthlyReport} />
        </SectionCard>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════════

function dateFromToday(today: string, offsetDays: number): string | null {
  const d = new Date(today + "T00:00:00Z")
  d.setUTCDate(d.getUTCDate() + offsetDays)
  return d.toISOString().slice(0, 10)
}

function filterSessions(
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

import { filterAttempts } from "@/features/statistics/lib/attempts-filter"
import { filterSimuladosForStatistics, simuladoAnalysisByDiscipline } from "@/features/statistics/lib/simulados-by-discipline"
import { canonicalIdOf } from "@/domain/disciplines/discipline-identity"
import type { SimuladoSubjectAnalysis } from "@/domain/simulados/types"

function buildChartData(buckets: DailyBucket[], rangeDays: number, _timezone: string) {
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

function shortDate(key: string): string {
  const [, m, d] = key.split("-")
  return `${d}/${m}`
}

function typeLabel(t: string): string {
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

function statusLabel(status: string): ReactNode {
  const map: Record<string, { label: string; icon: ElementType; className: string }> = {
    CONCLUIDA: { label: "Concluída", icon: CheckCircle2, className: "text-emerald-700 dark:text-emerald-400" },
    COMPLETED: { label: "Concluída", icon: CheckCircle2, className: "text-emerald-700 dark:text-emerald-400" },
    CONCLUÍDA: { label: "Concluída", icon: CheckCircle2, className: "text-emerald-700 dark:text-emerald-400" },
    EM_ESTUDO: { label: "Em estudo", icon: BookOpen, className: "text-primary" },
    STUDYING: { label: "Em estudo", icon: BookOpen, className: "text-primary" },
    EM_REVISAO: { label: "Em revisão", icon: RefreshCw, className: "text-amber-700 dark:text-amber-400" },
    REVISING: { label: "Em revisão", icon: RefreshCw, className: "text-amber-700 dark:text-amber-400" },
    NOT_STARTED: { label: "Não iniciada", icon: Clock, className: "text-muted-foreground" },
    NOT_STARTED_: { label: "Não iniciada", icon: Clock, className: "text-muted-foreground" },
  }
  const entry = map[status]
  if (!entry) return status
  const Icon = entry.icon
  return (
    <span className={`inline-flex items-center gap-1 justify-end ${entry.className}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {entry.label}
    </span>
  )
}

function focusBarCls(pct: number | null): string {
  if (pct === null) return "bg-muted"
  // V2.5: marca para a quantidade, terracota só abaixo de 50%.
  if (pct >= 50) return "bg-primary"
  return "bg-accent"
}

function Donut({ value, size }: { value: number | null; size: number }) {
  const v = value === null ? 0 : Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
        <circle
          cx="18"
          cy="18"
          r="15.9"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.8"
          className="text-muted/40"
        />
        <circle
          cx="18"
          cy="18"
          r="15.9"
          fill="none"
          stroke="hsl(var(--primary))"
          strokeWidth="3.8"
          strokeLinecap="round"
          strokeDasharray={`${v}, 100`}
          className={value === null ? "opacity-30" : ""}
        />
      </svg>
      <div
        className="absolute inset-0 flex items-center justify-center font-semibold tabular-nums"
        style={{ fontSize: size / 4.6 }}
      >
        {value === null ? "—" : `${v}%`}
      </div>
    </div>
  )
}

function HeatmapLegendNote({ weekStartUnknown = false }: { weekStartUnknown?: boolean }) {
  // Fase I.8: quando a preferência de início de semana não pôde ser lida, a tela
  // usa o domingo padrão do produto e DIZ que está fazendo isso — em vez de
  // apresentar o padrão como se fosse a configuração do aluno.
  if (weekStartUnknown) {
    return (
      <span className="text-xs text-muted-foreground">
        Não foi possível ler sua preferência de início de semana; exibindo a partir de domingo.
      </span>
    )
  }
  return (
    <span className="type-caption">
      níveis por percentil de minutos por dia
    </span>
  )
}

function formatEvolutionValue(metric: string, value: number): string {
  if (metric === "minutos") return formatDurationRaw(value)
  if (metric === "acuracia" || metric === "foco") return `${Math.round(value)}%`
  return String(Math.round(value))
}

// ─── Evolução ───────────────────────────────────────────────────────────────

const EVO_METRICS = [
  { id: "minutos", label: "Tempo" },
  { id: "questoes", label: "Questões" },
  { id: "acuracia", label: "Acurácia" },
  { id: "foco", label: "Foco" },
  { id: "paginas", label: "Páginas" },
  { id: "sessoes", label: "Sessões" },
]

type EvolutionDataPoint = {
  label: string
  date: string
  minutos: number
  questoes: number
  acuracia: number | null
  foco: number | null
  paginas: number
  sessoes: number
}

type ChartTooltipProps = {
  active?: boolean
  label?: string
  payload?: {
    value?: number
    payload?: EvolutionDataPoint & {
      actualMinutes?: number
      plannedMinutes?: number
      actualSessions?: number
    }
  }[]
}

function EvolutionChart({
  data,
  rangeDays,
  empty,
}: {
  data: EvolutionDataPoint[]
  rangeDays: number
  empty: boolean
}) {
  const [metric, setMetric] = useState("minutos")
  const lineBased = metric === "acuracia" || metric === "foco"
  let color = "hsl(var(--primary))"
  if (metric === "acuracia") color = "#22c55e"
  else if (metric === "foco") color = "#8b5cf6"

  const fmt = (value: number) => formatEvolutionValue(metric, value)

  return (
    <SectionCard
      title="Evolução"
      subtitle={rangeDays > 90 ? "Agregado por semana" : "Por dia"}
      action={
        <div className="flex gap-1 bg-muted/50 p-1 rounded-lg flex-wrap print:hidden">
          {EVO_METRICS.map((m) => (
            <button
              key={m.id}
              onClick={() => setMetric(m.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                metric === m.id
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      }
    >
      {empty || data.length === 0 ? (
        <EmptyState title="Sem sessões" message="Sem sessões no período selecionado." />
      ) : (
        <div className="h-48 sm:h-60">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
              <defs>
                <linearGradient id="evoFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.3} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                tickLine={false}
                axisLine={false}
                width={38}
                tickFormatter={fmt}
              />
              <Tooltip content={<EvoTooltip metric={metric} />} />
              {lineBased ? (
                <Line
                  type="monotone"
                  dataKey={metric}
                  stroke={color}
                  strokeWidth={2.5}
                  dot={false}
                  activeDot={{ r: 5 }}
                />
              ) : (
                <Area
                  type="monotone"
                  dataKey={metric}
                  stroke={color}
                  strokeWidth={2.5}
                  fill="url(#evoFill)"
                  dot={false}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </SectionCard>
  )
}

function EvoTooltip({ active, payload, label, metric }: ChartTooltipProps & { metric: string }) {
  if (!active || !payload?.length) return null
  const v = payload[0]?.value
  const full = payload[0]?.payload
  return (
    <div className="rounded-lg border bg-card p-3 shadow-lg text-xs space-y-1">
      <p className="font-semibold mb-1">{label}</p>
      <p>
        <span className="text-muted-foreground">
          {EVO_METRICS.find((m) => m.id === metric)?.label}:{" "}
        </span>
        <span className="font-semibold">{formatEvolutionValue(metric, v ?? 0)}</span>
      </p>
      {(full?.sessoes ?? 0) > 0 && (
        <p className="text-muted-foreground">
          {pluralize(full?.sessoes ?? 0, "sessão", "sessões")}
        </p>
      )}
      {(full?.questoes ?? 0) > 0 && (
        <p className="text-muted-foreground">
          {pluralize(full?.questoes ?? 0, "questão", "questões")}
        </p>
      )}
    </div>
  )
}

function QTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload?.length) return null
  const p = payload[0]?.payload as { questions?: number; accuracy?: number | null } | undefined
  return (
    <div className="rounded-lg border bg-card p-3 shadow-lg text-xs space-y-0.5">
      <p className="font-semibold mb-1">{label}</p>
      {(p?.questions ?? 0) > 0 && (
        <p>
          <span className="text-muted-foreground">Questões: </span>
          <span className="font-semibold">{p?.questions}</span>
        </p>
      )}
      {p?.accuracy !== null && p?.accuracy !== undefined && (
        <p>
          <span className="text-muted-foreground">Acurácia: </span>
          <span className="font-semibold">{Math.round(p.accuracy)}%</span>
        </p>
      )}
    </div>
  )
}

function PlanTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload?.length) return null
  const p = payload[0]?.payload
  return (
    <div className="rounded-lg border bg-card p-3 shadow-lg text-xs space-y-0.5">
      <p className="font-semibold mb-1">{label}</p>
      <p>
        <span className="text-muted-foreground">Realizado: </span>
        <span className="font-semibold">{formatDurationRaw(p?.actualMinutes ?? 0)}</span>
      </p>
      <p>
        <span className="text-muted-foreground">Planejado: </span>
        <span className="font-semibold">{formatDurationRaw(p?.plannedMinutes ?? 0)}</span>
      </p>
      {(p?.actualSessions ?? 0) > 0 && (
        <p className="text-muted-foreground">
          {pluralize(p?.actualSessions ?? 0, "sessão", "sessões")}
        </p>
      )}
    </div>
  )
}

// ─── Prioridades (lista compacta: 1 linha por item, máx. 10 + ver todas) ───

const PRIORITIES_VISIBLE = 10

function PrioritiesList({ priorities }: { priorities: PriorityItem[] }) {
  const [showAll, setShowAll] = useState(false)
  const visible = showAll ? priorities : priorities.slice(0, PRIORITIES_VISIBLE)

  return (
    <div>
      <ol className="divide-y divide-border rounded-lg border">
        {visible.map((p, i) => (
          <li
            key={p.disciplineId}
            className="flex items-start gap-2.5 px-3 py-2 hover:bg-muted/30"
          >
            <span
              aria-hidden="true"
              className="text-[11px] font-semibold tabular-nums text-muted-foreground pt-px shrink-0 w-5"
            >
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-xs font-semibold truncate" title={p.name}>{p.name}</span>
              {p.reasons.length > 0 && (
                <span className="block text-[11px] text-muted-foreground truncate" title={p.reasons.join(" · ")}>
                  {p.reasons.join(" · ")}
                </span>
              )}
              <span className="block text-xs text-foreground/80 font-medium truncate" title={p.action}>
                → {p.action}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-sm font-semibold tabular-nums text-primary leading-none">
                {formatDecimal(p.score)}
              </span>
              <span className="block text-[11px] text-muted-foreground tabular-nums">
                /100
              </span>
            </span>
          </li>
        ))}
      </ol>
      {priorities.length > PRIORITIES_VISIBLE && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="mt-2 w-full rounded-lg border px-3 py-1.5 text-xs font-semibold text-primary hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
        >
          {showAll
            ? "Mostrar menos"
            : `Ver todas as prioridades (${priorities.length})`}
        </button>
      )}
    </div>
  )
}

// ─── Disciplinas ────────────────────────────────────────────────────────────

type SortKey = "tempo" | "questoes" | "acuracia" | "prioridade" | "erros"

function DisciplinasSection({
  stats,
  totalMinutes,
  empty,
  simuladoByDiscipline,
  simuladosUnavailable,
  mergedNames,
}: {
  stats: DisciplineStat[]
  totalMinutes: number
  empty: boolean
  /** G2.13: análise de simulados por identidade canônica, no período/filtro. */
  simuladoByDiscipline: Map<string, SimuladoSubjectAnalysis>
  simuladosUnavailable: boolean
  /** G2.13: outras entradas do catálogo somadas em cada identidade. */
  mergedNames: Record<string, string[]>
}) {
  const [sort, setSort] = useState<SortKey>("tempo")

  // Reformulação visual: uma linha por disciplina (accordion); só o detalhe
  // expande. Nenhum dado some — secundários vão para a 2ª linha/detalhe.
  const [openId, setOpenId] = useState<string | null>(null)

  const sorted = useMemo(() => {
    const list = [...stats]
    switch (sort) {
      case "tempo":
        return list.sort((a, b) => b.minutes - a.minutes)
      case "questoes":
        return list.sort((a, b) => b.questions - a.questions)
      case "acuracia":
        return list.sort((a, b) => (b.accuracy ?? -1) - (a.accuracy ?? -1))
      case "erros":
        return list.sort((a, b) => b.wrong - a.wrong)
      case "prioridade":
        return list.sort((a, b) => b.attentionScore - a.attentionScore)
      default:
        return list
    }
  }, [stats, sort])

  return (
    <SectionCard
      title="Desempenho por disciplina"
      subtitle="Fórmulas documentadas: acurácia = acertos ÷ questões · tendência = 2ª metade ÷ 1ª metade do período · classificação pelas regras do painel"
      action={
        <select
          aria-label="Ordenar disciplinas"
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          className="rounded-lg border bg-card px-2.5 py-1.5 text-xs text-foreground print:hidden"
        >
          <option value="tempo">Por tempo</option>
          <option value="questoes">Por questões</option>
          <option value="acuracia">Por acurácia</option>
          <option value="erros">Por erros</option>
          <option value="prioridade">Por prioridade</option>
        </select>
      }
    >
      {empty || sorted.length === 0 ? (
        <EmptyState title="Sem sessões" message="Sem sessões no período — estude uma disciplina para vê-la aqui." />
      ) : (
        <div>
          {/* Cabeçalho da lista (desktop; mobile usa linha compacta) */}
          <div
            aria-hidden="true"
            className="hidden md:grid grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_4.5rem_4rem_5.5rem_10rem] items-center gap-2 px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
          >
            <span>Disciplina</span>
            <span className="text-right">Tempo</span>
            <span className="text-right">Quest.</span>
            <span className="text-right">Acurác.</span>
            <span className="text-right">Erros</span>
            <span className="text-right">Tendência</span>
            <span className="text-right">Situação</span>
          </div>
          <ul className="divide-y divide-border rounded-lg border">
            {sorted.map((d) => {
              const maxMinutes = Math.max(...sorted.map((x) => x.minutes), 1)
              const pct = (d.minutes / maxMinutes) * 100
              // A1: participação no tempo pela fonte única — total 0 é sem
              // base ("— do tempo"), nunca "0% do tempo".
              const shareLabel = formatPercentOrDash(percentOf(d.minutes, totalMinutes))
              const isOpen = openId === d.disciplineId
              const detailId = `disc-detail-${d.disciplineId}`
              let lastStudy: string | null = null
              if (d.daysSinceLastStudy === 0) lastStudy = "hoje"
              else if (d.daysSinceLastStudy !== null) {
                lastStudy = `${d.daysSinceLastStudy}d`
              }
              let lastStudyDetail = "nunca"
              if (lastStudy === "hoje") lastStudyDetail = "hoje"
              else if (lastStudy !== null) {
                lastStudyDetail = `há ${pluralize(d.daysSinceLastStudy ?? 0, "dia", "dias")}`
              }
              return (
                <li key={d.disciplineId}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={detailId}
                    aria-label={`${d.name}: ${formatDurationRaw(d.minutes)}, ${pluralize(d.questions, "questão", "questões")}, ver detalhes`}
                    onClick={() => setOpenId(isOpen ? null : d.disciplineId)}
                    className="w-full text-left px-3 py-2 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
                  >
                    <span className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_4.5rem_4rem_5.5rem_10rem] items-center gap-x-2 gap-y-0.5">
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold truncate" title={d.name}>{d.name}</span>
                        <span
                          className="block text-[11px] text-muted-foreground truncate"
                          title={`${d.area ?? "Geral"} · ${pluralize(d.sessions, "sessão", "sessões")} · ${shareLabel} do tempo${lastStudy !== null ? ` · último estudo ${lastStudy === "hoje" ? "hoje" : `há ${pluralize(d.daysSinceLastStudy ?? 0, "dia", "dias")}`}` : ""}`}
                        >
                          {d.area ?? "Geral"} · {pluralize(d.sessions, "sessão", "sessões")} · {shareLabel} do tempo
                          {lastStudy !== null ? ` · último estudo ${lastStudy === "hoje" ? "hoje" : `há ${pluralize(d.daysSinceLastStudy ?? 0, "dia", "dias")}`}` : ""}
                        </span>
                        {/* Linha compacta mobile: Questões · Acurácia · Erros */}
                        <span className="block text-[11px] text-muted-foreground md:hidden">
                          Questões {d.questions} · Acurácia {d.accuracy === null ? "—" : `${Math.round(d.accuracy)}%`} · Erros {d.wrong}
                        </span>
                      </span>
                      <span className="md:hidden justify-self-end">
                        <ClassificationChip classification={d.classification} />
                      </span>
                      <span className="hidden md:block text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                        {formatDurationRaw(d.minutes)}
                      </span>
                      <span className="hidden md:block text-right text-xs tabular-nums">
                        {d.questions}
                      </span>
                      <span className="hidden md:block text-right text-xs tabular-nums">
                        {d.accuracy === null ? "—" : `${Math.round(d.accuracy)}%`}
                      </span>
                      <span className="hidden md:block text-right text-xs font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                        {d.wrong}
                      </span>
                      <span className="hidden md:flex md:justify-end">
                        <TendenciaChip trend={d.trendDirection} delta={d.accuracyTrend} firstHalfMinutes={d.firstHalfMinutes} secondHalfMinutes={d.secondHalfMinutes} />
                      </span>
                      <span className="hidden md:flex md:justify-end">
                        <ClassificationChip classification={d.classification} />
                      </span>
                    </span>
                    {/* Linha mobile 2: tendência à direita da 2ª linha */}
                    <span className="mt-0.5 flex items-center justify-between md:hidden">
                      <TendenciaChip trend={d.trendDirection} delta={d.accuracyTrend} firstHalfMinutes={d.firstHalfMinutes} secondHalfMinutes={d.secondHalfMinutes} />
                      <span
                        aria-hidden="true"
                        className={`text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </span>
                    </span>
                  </button>
                  {isOpen && (
                    <div
                      id={detailId}
                      className="px-3 pb-3 pt-1 border-t border-border/50 bg-muted/20"
                    >
                      <div className="flex items-center gap-2 py-1.5">
                        <div className="flex-1">
                          <ProgressBar pct={pct} height="h-1.5" />
                        </div>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {shareLabel} do tempo total · atenção {formatDecimal(d.attentionScore)}/100
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1.5 text-xs">
                        <div><dt className="text-muted-foreground">Tempo total</dt><dd className="font-semibold">{formatDurationRaw(d.minutes)}</dd></div>
                        <div><dt className="text-muted-foreground">Sessões</dt><dd className="font-semibold">{d.sessions}</dd></div>
                        <div><dt className="text-muted-foreground">Questões</dt><dd className="font-semibold">{d.questions}</dd></div>
                        <div><dt className="text-muted-foreground">Acurácia</dt><dd className="font-semibold">{d.accuracy === null ? "—" : `${Math.round(d.accuracy)}%`}</dd></div>
                        <div><dt className="text-muted-foreground">Erros</dt><dd className="font-semibold text-rose-700 dark:text-rose-400">{d.wrong}</dd></div>
                        <div><dt className="text-muted-foreground">Foco</dt><dd className="font-semibold">{d.focusAvg === null ? "—" : `${Math.round(d.focusAvg)}%`}</dd></div>
                        <div><dt className="text-muted-foreground">Tendência</dt><dd className="font-semibold"><TendenciaChip trend={d.trendDirection} delta={d.accuracyTrend} firstHalfMinutes={d.firstHalfMinutes} secondHalfMinutes={d.secondHalfMinutes} /></dd></div>
                        <div><dt className="text-muted-foreground">Atenção</dt><dd className="font-semibold">{formatDecimal(d.attentionScore)}/100</dd></div>
                        <div><dt className="text-muted-foreground">Páginas</dt><dd className="font-semibold">{d.pages}</dd></div>
                        <div><dt className="text-muted-foreground">Flashcards</dt><dd className="font-semibold">{d.flashcards}</dd></div>
                        <div><dt className="text-muted-foreground">Último estudo</dt><dd className="font-semibold">{lastStudyDetail}</dd></div>
                      </dl>
                      <SimuladoDisciplineSummary
                        analysis={simuladoByDiscipline.get(d.disciplineId)}
                        unavailable={simuladosUnavailable}
                      />
                      {(mergedNames[d.disciplineId] ?? []).length > 0 && (
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          Inclui também: {(mergedNames[d.disciplineId] ?? []).join(", ")} (mesma matéria no catálogo).
                        </p>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </SectionCard>
  )
}

/** G2.13 — simulados da disciplina no período (cálculo de buildSubjectAnalysis). */
function SimuladoDisciplineSummary({
  analysis,
  unavailable,
}: {
  analysis: SimuladoSubjectAnalysis | undefined
  unavailable: boolean
}) {
  if (unavailable) {
    return <p className="mt-1.5 text-xs text-muted-foreground">Simulados indisponíveis no momento.</p>
  }
  if (!analysis) return null
  const evolution = analysis.evolutionPp
  let evolutionLabel = "—"
  if (evolution !== null) evolutionLabel = `${evolution > 0 ? "+" : ""}${evolution.toFixed(1).replace(".", ",")} p.p.`
  return (
    <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 border-t border-border/40 pt-1.5 text-xs">
      <div><dt className="text-muted-foreground">Simulados</dt><dd className="font-semibold">{analysis.simuladosCount}</dd></div>
      <div><dt className="text-muted-foreground">Média nos simulados</dt><dd className="font-semibold">{analysis.accuracy === null ? "—" : `${Math.round(analysis.accuracy)}%`}</dd></div>
      <div><dt className="text-muted-foreground">Evolução</dt><dd className="font-semibold">{evolutionLabel}</dd></div>
    </dl>
  )
}

function TendenciaChip({
  trend,
  delta,
  firstHalfMinutes,
  secondHalfMinutes,
}: {
  trend: "UP" | "DOWN" | "STABLE"
  delta: number | null
  firstHalfMinutes: number
  secondHalfMinutes: number
}) {
  // Fase A1: percentual só com base suficiente; base pequena sai em tempo
  // absoluto e sem base o texto diz isso (nada de "+2792%").
  const label = disciplineTrendLabel({
    trendDirection: trend,
    deltaPct: delta,
    firstHalfMinutes,
    secondHalfMinutes,
  })
  let cls = "text-rose-700 dark:text-rose-400"
  if (delta === null || trend === "STABLE") cls = "text-muted-foreground"
  else if (trend === "UP") cls = "text-emerald-700 dark:text-emerald-400"
  return <span className={cls}>{label}</span>
}

// ─── Mapa de erros ──────────────────────────────────────────────────────────

function ErrorMap({
  disciplineStats,
  topicStats,
  empty,
  unavailable,
}: {
  disciplineStats: DisciplineStat[]
  topicStats: TopicStat[]
  empty: boolean
  /** Fase I.8: a leitura das tentativas falhou — "sem erros" seria mentira. */
  unavailable: boolean
}) {
  const byDiscipline = [...disciplineStats]
    .sort((a, b) => b.wrong - a.wrong)
    .filter((d) => d.wrong > 0)
  const byTopic = [...topicStats].sort((a, b) => b.wrong - a.wrong).slice(0, 5)

  if (unavailable) {
    return (
      <div>
        <EmptyState
          title="Erros indisponíveis"
          message="A leitura das suas tentativas de questões falhou, então não dá para dizer onde você errou. Atualize a página em instantes."
        />
      </div>
    )
  }

  if (empty || (byDiscipline.length === 0 && byTopic.length === 0)) {
    return (
      <div>
        <EmptyState title="Sem erros" message="Nenhum erro registrado — sem questões respondidas ou tudo certo por aqui." />
      </div>
    )
  }

  const maxErr = Math.max(...byDiscipline.map((d) => d.wrong), 1)

  return (
    <div className="space-y-4">
      <div>
        <p className="type-label mb-2">Por disciplina</p>
        <div className="space-y-2">
          {byDiscipline.slice(0, 5).map((d) => (
            <div key={d.disciplineId} className="flex items-center gap-2 text-xs">
              <span className="w-28 min-w-0 shrink truncate font-semibold sm:w-40" title={d.name}>{d.name}</span>
              <div className="flex-1 h-2 bg-muted/40 rounded-full overflow-hidden">
                <div
                  className="h-full bg-accent rounded-full"
                  style={{ width: `${(d.wrong / maxErr) * 100}%` }}
                />
              </div>
              <span className="font-semibold tabular-nums text-foreground w-6 text-right">{d.wrong}</span>
            </div>
          ))}
        </div>
      </div>
      {byTopic.length > 0 && (
        <div>
          <p className="type-label mb-2">Por tópico</p>
          <div className="space-y-1.5">
            {byTopic.map((t) => (
              <div
                key={`${t.disciplineId}-${t.topicName}`}
                className="flex items-center justify-between text-xs border border-border/40 rounded-md px-2.5 py-1.5"
              >
                <span className="truncate font-medium" title={`${t.topicName} · ${t.disciplineName}`}>
                  {t.topicName} <span className="text-muted-foreground">· {t.disciplineName}</span>
                </span>
                <span className="font-semibold text-rose-700 dark:text-rose-400">
                  {pluralize(t.wrong, "erro", "erros")}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Revisões ───────────────────────────────────────────────────────────────

function RevisionSection({
  revision,
}: {
  revision: ReturnType<typeof computeRevisionStatistics> | null
}) {
  return (
    <SectionCard
      title="Revisões (memória)"
      subtitle="Fila do motor de repetição espaçada — atrasadas, de hoje e concluídas nos últimos 30 dias"
      action={<Brain className="h-4 w-4 text-primary" />}
    >
      {/*
        Fase I.6 (M3): três estados distintos. `null` = a consulta não respondeu,
        e aí não mostramos número nenhum — antes esse caso caía no estado vazio e
        dizia "Sem revisões", como se o aluno nunca tivesse revisado.
      */}
      {revision === null && (
        <EmptyState
          title="Não foi possível carregar as revisões"
          message="A consulta ao servidor falhou, então não temos como mostrar sua fila nem as revisões concluídas. Atualize a página em instantes."
        />
      )}
      {revision !== null && revision.totalPending === 0 && revision.completedLast30 === 0 && (
        <EmptyState title="Sem revisões" message="Nenhum item de revisão ainda. Quando o motor de repetição espaçada tiver itens, eles aparecem aqui com a taxa de conclusão." />
      )}
      {revision !== null && (revision.totalPending > 0 || revision.completedLast30 > 0) && (
        <>
          <MetricStrip className="-mx-4">
            <Metric label="Pendentes" value={revision.totalPending} hint="em fila" />
            <Metric
              label="Atrasadas"
              value={revision.overdue}
              hint="vencidas"
            />
            <Metric label="Para hoje" value={revision.dueToday} hint="vencimento de hoje" />
            <Metric label="Concluídas 30d" value={revision.completedLast30} hint="últimos 30 dias" />
            <Metric
              label="Taxa de conclusão"
              value={
                revision.completionRate === null ? "—" : `${Math.round(revision.completionRate)}%`
              }
              hint="concluídas ÷ (concluídas + pendentes)"
            />
          </MetricStrip>
          {revision.byDiscipline.length > 0 && (
            <div role="region" aria-label="Revisões por disciplina (tabela rolável)" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:max-h-56 sm:overflow-auto">
              <table className="w-full text-xs min-w-[380px]">
                <thead>
                  <tr className="type-label border-b">
                    <th className="py-2.5 px-3 text-left font-semibold">Disciplina</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Atrasadas</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Próximas</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {revision.byDiscipline.map((d) => (
                    <tr key={d.disciplineId} className="border-t border-border/40 hover:bg-muted/20 transition-colors">
                      <td className="py-2.5 px-3 font-semibold">{d.name}</td>
                      <td
                        className={`font-semibold py-2.5 px-3 text-right ${d.overdue > 0 ? "text-rose-700 dark:text-rose-400" : ""}`}
                      >
                        {d.overdue}
                      </td>
                      <td className="py-2.5 px-3 text-right">{d.dueSoon}</td>
                      <td className="py-2.5 px-3 text-right">{d.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </SectionCard>
  )
}

// ─── Eu × Eu ────────────────────────────────────────────────────────────────

const CMP_UNITS: Record<CmpKey, ComparisonUnit> = {
  minutes: "minutes",
  sessions: "sessions",
  days: "days",
  questions: "questions",
  accuracy: "pp",
  focus: "pp",
  pages: "pages",
}

const CMP_COLUMNS: { key: CmpKey; label: string }[] = [
  { key: "minutes", label: "Tempo" },
  { key: "sessions", label: "Sessões" },
  { key: "days", label: "Dias" },
  { key: "questions", label: "Questões" },
  { key: "accuracy", label: "Acurácia" },
  { key: "focus", label: "Foco" },
  { key: "pages", label: "Páginas" },
]

function ComparisonsTable({ rows }: { rows: ComparisonRow[] }) {
  return (
    <div role="region" aria-label="Comparação entre períodos (tabela rolável)" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <table className="w-full min-w-[720px] text-xs">
        <thead>
          <tr className="type-label border-b">
            <th className="py-2.5 px-3 text-left font-semibold">Comparação</th>
            {CMP_COLUMNS.map((c) => (
              <th key={c.key} className="py-2.5 px-3 text-right font-semibold min-w-16">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-border/40 hover:bg-muted/20 transition-colors">
              <td className="py-2.5 px-3">
                <p className="font-semibold">{r.label}</p>
                <p className="text-[11px] text-muted-foreground">{r.detail}</p>
              </td>
              {CMP_COLUMNS.map((c) => {
                const m = r.metrics[c.key]
                return (
                  <td key={c.key} className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">
                    <p className="font-semibold">{metricCmpValue(m, c.key)}</p>
                    <p>
                      <DeltaBadge delta={m?.delta ?? null} previous={m?.previous ?? null} unit={CMP_UNITS[c.key]} />
                    </p>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ─── Horários ───────────────────────────────────────────────────────────────

function BestTimeOfDaySection({ analysis }: { analysis: TimeOfDayAnalysis }) {
  if (!analysis.hasEnoughData || !analysis.overallBest) {
    return (
      <div className="rounded-lg border border-border/60 bg-muted/5 p-4">
        <div className="flex items-center gap-2 mb-2">
          <Clock3 aria-hidden className="h-4 w-4 text-muted-foreground" />
          <p className="text-xs font-semibold">Análise de melhor horário</p>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {analysis.notEnoughDataMessage ??
            "Ainda não temos dados suficientes para identificar seu melhor horário."}
        </p>
      </div>
    )
  }

  const ob = analysis.overallBest
  const bf = analysis.bestByFocus
  const ba = analysis.bestByAccuracy

  return (
    <div className="space-y-4">
      {/* === DESTAQUE: MELHOR HORÁRIO === */}
      <div className="rounded-lg border border-primary/40 bg-primary/5 p-4">
        <div className="flex items-center gap-2 mb-3">
          <Clock3 aria-hidden className="h-4 w-4 text-primary" />
          <p className="text-xs font-semibold text-foreground">Melhor horário para você</p>
        </div>

        <div className="flex flex-wrap items-baseline gap-2 mb-3">
          <p className="metric-value text-lg text-foreground">{ob.label}</p>
          <span className="text-sm tabular-nums text-muted-foreground">{ob.range}</span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <p className="type-label">
              Foco médio
            </p>
            <p className="text-lg font-semibold text-foreground">
              {ob.focusAvg !== null ? `${Math.round(ob.focusAvg)}%` : "—"}
            </p>
          </div>
          <div>
            <p className="type-label">
              Acerto
            </p>
            <p className="text-lg font-semibold text-foreground">
              {ob.accuracy !== null ? `${Math.round(ob.accuracy)}%` : "—"}
            </p>
          </div>
          <div>
            <p className="type-label">
              Tempo estudado
            </p>
            <p className="text-lg font-semibold text-foreground">
              {formatDurationRaw(ob.totalMinutes)}
            </p>
          </div>
          <div>
            <p className="type-label">
              Questões
            </p>
            <p className="text-lg font-semibold text-foreground">{ob.questions}</p>
          </div>
        </div>

        <p className="text-xs text-muted-foreground mt-3 leading-relaxed">
          {analysis.recommendation}
        </p>
      </div>

      {/* === MELHOR FOCO & MELHOR ACERTO === */}
      {(bf || ba) && bf?.period !== ba?.period && (
        <div className={bf && ba ? "grid grid-cols-1 gap-3 divide-y divide-border/60 sm:grid-cols-2 sm:divide-x sm:divide-y-0" : ""}>
          {bf && (
            <div className="pt-3 sm:pt-0 sm:pr-3">
              <p className="type-label">
                Melhor foco
              </p>
              <p className="text-sm font-semibold text-foreground mt-0.5">{bf.label}</p>
              <p className="text-xs tabular-nums text-muted-foreground">{bf.range}</p>
              <p className="metric-value text-lg text-foreground mt-1">
                {bf.focusAvg !== null ? `${Math.round(bf.focusAvg)}%` : "—"}
              </p>
            </div>
          )}
          {ba && (
            <div className="pt-3 sm:pt-0 sm:pl-3">
              <p className="type-label">
                Melhor acerto
              </p>
              <p className="text-sm font-semibold text-foreground mt-0.5">{ba.label}</p>
              <p className="text-xs tabular-nums text-muted-foreground">{ba.range}</p>
              <p className="metric-value text-lg text-foreground mt-1">
                {ba.accuracy !== null ? `${Math.round(ba.accuracy)}%` : "—"}
              </p>
            </div>
          )}
        </div>
      )}

      {/* === TABELA COMPARATIVA === */}
      <div className="rounded-lg border border-border/60 overflow-hidden">
        <div className="px-3 py-2 border-b border-border/40 bg-muted/5">
          <p className="text-xs font-semibold text-foreground">Desempenho por horário</p>
        </div>
        <div role="region" aria-label="Desempenho por horário (tabela rolável)" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <table className="w-full min-w-[640px] text-xs">
            <thead>
              <tr className="type-label border-b">
                <th className="py-2.5 px-3 text-left font-semibold">Horário</th>
                <th className="py-2.5 px-3 text-left font-semibold">Período</th>
                <th className="py-2.5 px-3 text-right font-semibold">Foco</th>
                <th className="py-2.5 px-3 text-right font-semibold">Acerto</th>
                <th className="py-2.5 px-3 text-right font-semibold">Tempo</th>
                <th className="py-2.5 px-3 text-right font-semibold">Sessões</th>
              </tr>
            </thead>
            <tbody>
              {analysis.buckets.map((b) => {
                const isBest = ob.period === b.period
                return (
                  <tr
                    key={b.period}
                    className={`border-b border-border/20 transition-colors ${isBest ? "bg-primary/5" : "hover:bg-muted/20"}`}
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 font-semibold tabular-nums">{b.range}</td>
                    <td className="py-2.5 px-3">
                      <span className="font-semibold">{b.label}</span>
                      {isBest && (
                        <span className="ml-2 inline-flex items-center text-[11px] font-medium text-primary bg-primary/10 px-1.5 py-0.5 rounded-sm">
                          Melhor
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span
                        className={`font-semibold ${b.focusAvg !== null ? "text-foreground" : "text-muted-foreground"}`}
                      >
                        {b.focusAvg !== null ? `${Math.round(b.focusAvg)}%` : "—"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span
                        className={`font-semibold ${b.accuracy !== null ? "text-foreground" : "text-muted-foreground"}`}
                      >
                        {b.accuracy !== null ? `${Math.round(b.accuracy)}%` : "—"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">
                      {formatDurationRaw(b.totalMinutes)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold">{b.sessions}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* DETALHAMENTO COMPLETO POR FAIXA */}
        <div className="px-3 py-2.5 border-t border-border/40 space-y-1.5">
          {analysis.buckets.map((b) => {
            const isBest = ob.period === b.period
            return (
              <div
                key={b.period}
                className={`text-xs ${isBest ? "text-primary font-semibold" : "text-muted-foreground"}`}
              >
                <span className="tabular-nums">{b.range}</span>
                {" — "}
                <span>Tempo: {formatDurationRaw(b.totalMinutes)}</span>
                {" · "}
                <span>Sessões: {b.sessions}</span>
                {" · "}
                <span>Questões: {b.questions}</span>
                {" · "}
                <span>Acertos: {b.correct}</span>
                {" · "}
                <span>Taxa: {b.accuracy !== null ? `${Math.round(b.accuracy)}%` : "—"}</span>
                {" · "}
                <span>Foco: {b.focusAvg !== null ? `${Math.round(b.focusAvg)}%` : "—"}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function HoursSection({ hours, empty }: { hours: HourBucket[]; empty: boolean }) {
  if (empty || hours.every((h) => h.minutes === 0 && h.questions === 0)) {
    return <EmptyState title="Sem sessões" message="Sem sessões no período — os períodos do dia aparecem aqui." />
  }
  const maxMinutes = Math.max(...hours.map((h) => h.minutes), 1)
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {hours.map((h) => (
        <div
          key={h.period}
          className={`rounded-lg border p-4 ${h.best ? "border-emerald-500/40 bg-emerald-500/5" : "border-border/60"}`}
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold">{h.label}</p>
            {/* Fase H: o destaque vem da maior acurácia (≥ 5 questões) OU, sem
                nenhum período com 5 questões, do maior tempo — o texto diz qual. */}
            {h.best && (
              <span className="text-[11px] font-medium text-success">
                {h.questions >= 5 ? "Melhor rendimento" : "Mais tempo de estudo"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-2">
            <div className="flex-1 h-2 bg-muted/40 rounded-full overflow-hidden">
              <div
                className="h-full bg-primary rounded-full"
                style={{ width: `${(h.minutes / maxMinutes) * 100}%` }}
              />
            </div>
            <span className="text-xs font-semibold tabular-nums">{formatDurationRaw(h.minutes)}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 mt-2 text-xs">
            <div>
              <p className="text-muted-foreground">Sessões</p>
              <p className="font-semibold">{h.sessions}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Questões</p>
              <p className="font-semibold">{h.questions}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Acurácia</p>
              <p className="font-semibold">
                {h.accuracy === null ? "—" : `${Math.round(h.accuracy)}%`}
              </p>
            </div>
          </div>
          {h.best && h.questions >= 5 && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1.5">
              Melhor desempenho registrado (maior acurácia com ≥ 5 questões) — considere fixar a
              prática nesse horário.
            </p>
          )}
          {h.best && h.questions < 5 && (
            <p className="text-xs text-muted-foreground mt-1.5">
              Período com mais tempo de estudo. Nenhum período tem 5 ou mais questões para comparar
              acurácia.
            </p>
          )}
        </div>
      ))}
    </div>
  )
}

// ─── Relatório ──────────────────────────────────────────────────────────────

function ReportTable({
  rows,
}: {
  rows: {
    id: string
    label: string
    current: string
    previous: string
    deltaLabel: string
    positive: boolean
  }[]
}) {
  return (
    <div role="region" aria-label="Relatório do período (tabela rolável)" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <table className="w-full text-xs">
        <thead>
          <tr className="type-label border-b">
            <th className="py-2.5 px-3 text-left font-semibold">Métrica</th>
            <th className="py-2.5 px-3 text-right font-semibold">Atual</th>
            <th className="py-2.5 px-3 text-right font-semibold">Anterior</th>
            <th className="py-2.5 px-3 text-right font-semibold">Δ</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            let deltaCls = "text-rose-700 dark:text-rose-400"
            if (r.deltaLabel === "—" || r.deltaLabel.startsWith("0")) {
              deltaCls = "text-muted-foreground"
            } else if (r.positive) {
              deltaCls = "text-emerald-700 dark:text-emerald-400"
            }
            return (
            <tr key={r.id} className="border-t border-border/40 hover:bg-muted/20 transition-colors">
              <td className="py-2.5 px-3 font-semibold">{r.label}</td>
              <td className="py-2.5 px-3 text-right font-semibold">{r.current}</td>
              <td className="py-2.5 px-3 text-right text-muted-foreground">{r.previous}</td>
              <td
                className={`py-2.5 px-3 text-right font-semibold ${deltaCls}`}
              >
                {reportDeltaLabel(r.id, r.deltaLabel)}
              </td>
            </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
