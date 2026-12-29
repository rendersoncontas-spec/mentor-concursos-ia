"use client"

// Fase 4D (qualidade): helpers puros em statistics-center-format.ts e
// subcomponentes em statistics-center-sections.tsx (extração sem mudar
// comportamento/visual). Aqui fica o componente principal: estado, filtros,
// derivados e a montagem da página.

import { useCallback, useEffect, useMemo, useState } from "react"

import { Download, ListChecks, RefreshCw } from "lucide-react"
import {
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
  todayKey,
  weekStartKeyOf,
} from "@/application/study-analytics/engine/stats-engine"
import { type StatisticsCenterPayload } from "@/application/study-analytics/statistics-center.action"
import { rangeNeedsFullHistory } from "@/application/study-analytics/statistics-window"
import { formatPercentOrDash } from "@/application/study-analytics/metrics"
import { Button } from "@/components/ui/button"
import { Metric, MetricStrip } from "@/components/ui/metric"
import { Skeleton } from "@/components/ui/skeleton"
import { canonicalIdOf } from "@/domain/disciplines/discipline-identity"
import { filterAttempts } from "@/features/statistics/lib/attempts-filter"
import {
  filterSimuladosForStatistics,
  simuladoAnalysisByDiscipline,
} from "@/features/statistics/lib/simulados-by-discipline"
import { buildStatisticsPdf } from "@/features/statistics/lib/statistics-pdf"
import {
  PARTIAL_WINDOW_NOTE,
  buildExportFileName,
  buildExportPeriodLabel,
  buildStatisticsCsv,
  buildTruncationWarnings,
  qualifyWindowTotalLabel,
} from "@/features/statistics/lib/statistics-export"
import { disciplineTrendLabel } from "@/features/statistics/lib/statistics-trend-labels"
import { useUrlFilters } from "@/hooks/use-url-filters"
import { pluralize, pluralWord } from "@/lib/plural"
import { urlFilterDate, urlFilterValue } from "@/lib/url-filters"
import { useStatisticsActionsRef } from "@/features/statistics/statistics-actions"

import {
  ClassificationChip,
  EmptyState,
  HeatmapCalendar,
  ProgressBar,
  SectionCard,
} from "./statistics-charts"
import {
  RANGES,
  WEEK_START_LABEL,
  adherenceClass,
  buildChartData,
  dateFromToday,
  daysSinceLastStudyLabel,
  filterSessions,
  focusBarCls,
  formatDecimal,
  formatPlanningSubtitle,
  rangeDays,
  shortDate,
  typeLabel,
  type RangeId,
} from "./statistics-center-format"
import { StatisticsTimelineSection } from "./statistics-timeline-section"
import {
  BestTimeOfDaySection,
  ComparisonsTable,
  DisciplinasSection,
  Donut,
  ErrorMap,
  EvolutionChart,
  HeatmapLegendNote,
  HoursSection,
  INSIGHT_STYLES,
  PlanTooltip,
  PrioritiesList,
  QTooltip,
  ReportTable,
  RevisionSection,
  statusLabel,
} from "./statistics-center-sections"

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
  // Janela inicial: o payload pode vir recortado (90 dias + semana atual).
  // `fullLoaded` marca que o histórico completo já foi buscado sob demanda;
  // um novo initialData recortado desfaz essa marca (o efeito abaixo busca
  // de novo se o período atual precisar do histórico inteiro).
  const [fullLoaded, setFullLoaded] = useState(false)
  const [loadingFull, setLoadingFull] = useState(false)
  const [seenInitialData, setSeenInitialData] = useState(initialData)
  if (initialData && initialData !== seenInitialData) {
    setSeenInitialData(initialData)
    setPayload(initialData.payload)
    setFullLoaded(false)
    setError(null)
    setLastRefresh(new Date(initialData.loadedAt))
  }

  // ── Filtros ───────────────────────────────────────────────────────────────
  // Filtros na URL (28/12/2026): periodo/inicio/fim/materia/tipo. Sem
  // parâmetro, os padrões de sempre (90 dias, todas, todos); valor
  // inválido cai no padrão. Voltar/recarregar preserva o contexto.
  const { searchParams, writeUrlFilters } = useUrlFilters()
  const urlRange = urlFilterValue(searchParams, "periodo", "90", RANGES.map((r) => r.id)) as RangeId
  const urlCustomStart = urlRange === "custom" ? urlFilterDate(searchParams, "inicio") : ""
  const urlCustomEnd = urlRange === "custom" ? urlFilterDate(searchParams, "fim") : ""
  const urlDisciplineId = urlFilterValue(searchParams, "materia", "all")
  const urlStudyType = urlFilterValue(searchParams, "tipo", "all")
  const [range, setRange] = useState<RangeId>(urlRange)
  const [customStart, setCustomStart] = useState(urlCustomStart)
  const [customEnd, setCustomEnd] = useState(urlCustomEnd)
  // Datas personalizadas APLICADAS aos cálculos. Diferem do que está nos
  // inputs só enquanto o histórico completo está a caminho: aplicar antes
  // mostraria número parcial (só a janela) com cara de total do período.
  const [appliedCustom, setAppliedCustom] = useState({ start: urlCustomStart, end: urlCustomEnd })
  const [disciplineId, setDisciplineId] = useState<string>(urlDisciplineId)
  const [studyType, setStudyType] = useState<string>(urlStudyType)
  // Voltar/avançar do navegador muda a URL sem remontar a tela: o filtro
  // acompanha (padrão "valor da renderização anterior", sem efeito). A
  // escrita da própria tela também passa aqui, mas com os mesmos valores.
  const urlSearch = searchParams.toString()
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch)
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch)
    if (urlRange !== range) setRange(urlRange)
    // Datas só sincronizam no período personalizado: sair dele limpa a URL,
    // mas não apaga as datas digitadas se o aluno voltar ao personalizado.
    if (urlRange === "custom") {
      if (urlCustomStart !== customStart) setCustomStart(urlCustomStart)
      if (urlCustomEnd !== customEnd) setCustomEnd(urlCustomEnd)
      if (urlCustomStart !== appliedCustom.start || urlCustomEnd !== appliedCustom.end) {
        setAppliedCustom({ start: urlCustomStart, end: urlCustomEnd })
      }
    }
    if (urlDisciplineId !== disciplineId) setDisciplineId(urlDisciplineId)
    if (urlStudyType !== studyType) setStudyType(urlStudyType)
  }
  // Estado → URL (sem navegar nem refazer leitura no servidor). Filtro no
  // padrão sai da URL; datas só vão quando personalizadas e aplicadas.
  useEffect(() => {
    writeUrlFilters({
      periodo: range === "90" ? null : range,
      inicio: range === "custom" ? appliedCustom.start || null : null,
      fim: range === "custom" ? appliedCustom.end || null : null,
      materia: disciplineId === "all" ? null : disciplineId,
      tipo: studyType === "all" ? null : studyType,
    })
  }, [writeUrlFilters, range, appliedCustom, disciplineId, studyType])

  // Com dados do servidor, usa o mesmo "agora" do servidor para o HTML do
  // servidor e o do navegador serem idênticos (sem divergência de hidratação).
  const [now] = useState(() => (initialData ? new Date(initialData.loadedAt) : new Date()))

  // Busca no escopo pedido. Devolve se deu certo, para quem troca de
  // período só aplicar a troca depois que o histórico completo chegou —
  // número parcial nunca aparece com cara de total.
  const loadScope = useCallback(
    async (scope: "initial" | "full", silent = false): Promise<boolean> => {
      if (!silent) setLoading(true)
      const { data, error: err } = await statisticsRef.current.getStatisticsCenterAction(scope)
      if (err) {
        setError(err)
        if (!silent) toast.error(err)
      } else if (data) {
        setPayload(data)
        if (scope === "full") setFullLoaded(true)
        setError(null)
        setLastRefresh(new Date())
      }
      if (!silent) setLoading(false)
      return !err && Boolean(data)
    },
    [statisticsRef],
  )

  const load = useCallback(
    async (silent = false) => {
      // Atualizar mantém o escopo que a tela está usando: quem já pediu o
      // histórico completo não volta para a janela no refresh.
      const scope =
        fullLoaded || rangeNeedsFullHistory(payload?.window, range, appliedCustom.start, appliedCustom.end)
          ? "full"
          : "initial"
      await loadScope(scope, silent)
    },
    [loadScope, fullLoaded, payload?.window, range, appliedCustom],
  )

  const loadFullHistory = useCallback(async (): Promise<boolean> => {
    setLoadingFull(true)
    try {
      return await loadScope("full", true)
    } finally {
      setLoadingFull(false)
    }
  }, [loadScope])

  const changeRange = useCallback(
    async (next: RangeId) => {
      if (
        !fullLoaded &&
        rangeNeedsFullHistory(payload?.window, next, appliedCustom.start, appliedCustom.end)
      ) {
        const ok = await loadFullHistory()
        if (!ok) return // mantém o período atual, com os números dele
      }
      setRange(next)
    },
    [fullLoaded, payload?.window, appliedCustom, loadFullHistory],
  )

  const changeCustom = useCallback(
    async (start: string, end: string) => {
      setCustomStart(start)
      setCustomEnd(end)
      if (!start || !end) {
        setAppliedCustom({ start: "", end: "" })
        return
      }
      if (!fullLoaded && rangeNeedsFullHistory(payload?.window, "custom", start, end)) {
        const ok = await loadFullHistory()
        if (!ok) return // datas digitadas ficam, período aplicado não muda
      }
      setAppliedCustom({ start, end })
    },
    [fullLoaded, payload?.window, loadFullHistory],
  )

  const hasInitialData = Boolean(initialData)
  useEffect(() => {
    if (hasInitialData) return
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load, hasInitialData])

  // Um novo payload recortado pode chegar (revalidação da página) com um
  // período maior já selecionado: busca o histórico completo para os
  // números daquele período continuarem sendo os do período inteiro.
  const needsFullNow =
    !fullLoaded &&
    rangeNeedsFullHistory(payload?.window, range, appliedCustom.start, appliedCustom.end)
  useEffect(() => {
    if (!needsFullNow) return
    const timer = window.setTimeout(() => {
      void loadFullHistory()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [needsFullNow, loadFullHistory])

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
    if (range === "custom" && appliedCustom.start && appliedCustom.end) {
      return keysBetween(appliedCustom.start, appliedCustom.end)
    }
    const keys: string[] = []
    for (let i = days - 1; i >= 0; i--) {
      const k = dateFromToday(today, -i)
      if (k) keys.push(k)
    }
    return keys
  }, [range, appliedCustom, days, now, isAllRange, allSessionKeys])

  const registry = useMemo(() => {
    const m = new Map<string, { id: string; name: string; area: string | null }>()
    ;(payload?.disciplines ?? []).forEach((d) => {
      if (d.id) m.set(d.id, d)
    })
    // Agregado do histórico inteiro: disciplina só estudada fora da janela
    // inicial continua com nome/área certos nos rótulos.
    ;(payload?.sessionDisciplines ?? []).forEach((d) => {
      if (d.id && !m.has(d.id)) m.set(d.id, d)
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
  }, [payload?.disciplines, payload?.sessionDisciplines, payload?.sessions])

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
  // Gráficos por matéria têm período próprio (Semana/Mês/Ano/Total): as
  // sessões entram com os filtros de disciplina/tipo da tela, sem o filtro
  // de período dela. Período do gráfico antes da janela inicial busca o
  // histórico completo sob demanda (ensureFullHistory).
  const timelineSessions = useMemo(
    () =>
      (payload?.sessions ?? []).filter((s) => {
        if (effectiveDisciplineId !== "all" && s.disciplineId !== effectiveDisciplineId) return false
        if (studyType !== "all" && s.studyType !== studyType) return false
        return true
      }),
    [payload?.sessions, effectiveDisciplineId, studyType],
  )
  const timelineDisciplineNames = useMemo(() => {
    const names = new Map<string, string>()
    registry.forEach((discipline) => names.set(discipline.id, discipline.name))
    return names
  }, [registry])
  const payloadWindow = payload?.window
  const ensureFullHistory = useCallback(async (): Promise<boolean> => {
    if (fullLoaded || !payloadWindow || payloadWindow.complete) return true
    return loadFullHistory()
  }, [fullLoaded, payloadWindow, loadFullHistory])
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
  const attemptsUnavailable =
    payload !== null && payload !== undefined && payload.attempts === null
  const editalUnavailable =
    payload !== null && payload !== undefined && payload.userDisciplines === null
  const planUnavailable = payload?.activePlanError === true
  const weekStartUnknown =
    payload !== null && payload !== undefined && payload.weekStartDay === null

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
    // Agregado do histórico inteiro primeiro (mesma primeira ocorrência que
    // a varredura das sessões fazia), para a janela inicial não encolher
    // as opções do filtro.
    ;(payload?.sessionDisciplines ?? []).forEach((d) => {
      if (d.id && !byId.has(d.id)) byId.set(d.id, d.name)
    })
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
  }, [allSessions, payload?.disciplines, payload?.sessionDisciplines])
  const sessionStudyTypes = payload?.sessionStudyTypes
  const typeOptions = useMemo(() => {
    if (sessionStudyTypes) return sessionStudyTypes
    const names = new Set<string>()
    allSessions.forEach((s) => {
      if (s.studyType) names.add(s.studyType)
    })
    return [...names].sort()
  }, [allSessions, sessionStudyTypes])

  const hasAnyData =
    (payload?.totalSessions ?? allSessions.length) > 0 || filteredSessions.length > 0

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
      <div role="status" aria-label="Carregando estatísticas" aria-busy="true" className="space-y-3.5">
        <span className="sr-only">Carregando estatísticas…</span>
        <div className="flex flex-col gap-2.5 border-b border-border pb-3 2xl:flex-row 2xl:items-end 2xl:justify-between">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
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
        <section className="space-y-2.5 rounded-lg border border-border bg-card px-4 py-3">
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2.5 rounded-lg border border-border bg-card px-4 py-3">
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-3 w-full rounded-md" />
              <Skeleton className="h-3 w-full rounded-md" />
              <Skeleton className="h-3 w-2/3 rounded-md" />
            </div>
          ))}
        </div>
        <section className="space-y-2.5 rounded-lg border border-border bg-card px-4 py-3">
          <Skeleton className="h-4 w-36 rounded-md" />
          <Skeleton className="h-48 w-full rounded-lg sm:h-60" />
        </section>
      </div>
    )
  }

  if (error && !payload) {
    return (
      <div role="alert" className="rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">
        <p className="font-semibold text-foreground mb-1">
          Não foi possível carregar suas estatísticas
        </p>
        <p className="mb-3">{error}</p>
        <Button onClick={() => load()}>Tentar novamente</Button>
      </div>
    )
  }

  return (
    <div className="space-y-3.5 print:space-y-3">
      {/* ===================== FILTROS (toolbar) ===================== */}
      {/* Fase E — o título da página fica no cabeçalho fixo; aqui ficam só os
          filtros e as ações, numa única barra que quebra de forma previsível. */}
      <div className="flex flex-col gap-2.5 border-b border-border pb-3 2xl:flex-row 2xl:items-end 2xl:justify-between print:hidden">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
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
                  onClick={() => void changeRange(r.id)}
                  disabled={loadingFull}
                  aria-pressed={range === r.id}
                  className={`whitespace-nowrap rounded-[5px] px-2.5 py-1 text-xs font-medium max-md:min-h-10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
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
                onChange={(e) => void changeCustom(e.target.value, customEnd)}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground max-md:min-h-10"
              />
              <input
                type="date"
                value={customEnd}
                min={customStart || undefined}
                aria-label="Data final"
                onChange={(e) => setCustomEnd(e.target.value)}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground max-md:min-h-10"
              />
            </div>
          )}

          <label className="space-y-1">
            <span className="block text-xs text-muted-foreground">Disciplina</span>
            <select
              value={disciplineId}
              onChange={(e) => setDisciplineId(e.target.value)}
              className="h-8 w-48 max-w-[calc(100vw-2rem)] rounded-md border border-input bg-card px-2 text-xs text-foreground max-md:min-h-10"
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
              className="h-8 w-40 max-w-[calc(100vw-2rem)] rounded-md border border-input bg-card px-2 text-xs text-foreground max-md:min-h-10"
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

      {loadingFull && (
        <p role="status" className="text-xs text-muted-foreground">
          Carregando histórico completo…
        </p>
      )}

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
        <div className="rounded-lg border border-dashed border-border p-3 text-center">
          <p className="text-sm font-medium text-foreground mb-1">
            Nenhum estudo registrado no período
          </p>
          <p className="text-[13px] text-muted-foreground mb-3">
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
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <SectionCard title="Sessões" subtitle="Concluídas e interrompidas">
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total</span>
              <span className="font-semibold tabular-nums">{sessionStats.total}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Média de duração</span>
              <span className="font-semibold tabular-nums">{formatDurationRaw(sessionStats.averageMinutes)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Mais longa</span>
              <span className="font-semibold tabular-nums">{formatDurationRaw(sessionStats.longestMinutes)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Concluídas</span>
              <span className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{sessionStats.completed}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Interrompidas</span>
              <span className="font-semibold tabular-nums text-amber-700 dark:text-amber-400">{sessionStats.interrupted}</span>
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
                <span className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{questionStats.correct}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Erros</span>
                <span className="font-semibold tabular-nums text-rose-700 dark:text-rose-400">{questionStats.wrong}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Acurácia</span>
                <span className="font-semibold tabular-nums">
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
            <div className="metric-value text-2xl tabular-nums mb-0.5 sm:text-3xl">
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
              <span className="font-semibold tabular-nums text-lg">
                {streaks.current} {streaks.current === 1 ? "dia" : "dias"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Maior sequência no período</span>
              <span className="font-semibold tabular-nums">{pluralize(streaks.longest, "dia", "dias")}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Últimos 7 dias</span>
              <span className="font-semibold tabular-nums">{frequency.last7Days} de 7</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Últimos 30 dias</span>
              <span className="font-semibold tabular-nums">{frequency.last30Days} de 30</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Média semanal</span>
              <span className="font-semibold tabular-nums">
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

      {/* ===================== GRÁFICOS POR MATÉRIA ===================== */}
      <StatisticsTimelineSection
        sessions={timelineSessions}
        disciplineNames={timelineDisciplineNames}
        weekStartDay={weekStartDay}
        now={now}
        windowStartKey={
          payload?.window && !payload.window.complete ? payload.window.startKey : null
        }
        loadingFull={loadingFull}
        ensureFullHistory={ensureFullHistory}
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
                  <th className="py-1.5 px-2.5 text-left font-semibold">Tópico</th>
                  <th className="py-1.5 px-2.5 text-left font-semibold">Disciplina</th>
                  <th className="py-1.5 px-2.5 text-right font-semibold">Tempo</th>
                  <th className="py-1.5 px-2.5 text-right font-semibold">Questões</th>
                  <th className="py-1.5 px-2.5 text-right font-semibold">Acurácia</th>
                  <th className="py-1.5 px-2.5 text-right font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {topicStats.slice(0, 50).map((t) => (
                  <tr
                    key={`${t.disciplineId}-${t.topicName}`}
                    className="border-t border-border/40 hover:bg-muted/20 transition-colors"
                  >
                    <td className="py-1.5 px-2.5 font-semibold">{t.topicName}</td>
                    <td className="py-1.5 px-2.5 text-muted-foreground">{t.disciplineName}</td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">
                      {formatDurationRaw(t.minutes)}
                    </td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">{t.questions}</td>
                    <td className="py-1.5 px-2.5 text-right font-semibold tabular-nums">
                      {t.accuracy === null ? "—" : `${Math.round(t.accuracy)}%`}
                    </td>
                    <td className="py-1.5 px-2.5 text-right">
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
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <SectionCard
          title="Questões ao longo do tempo"
          subtitle="Volume diário e acurácia em linha"
        >
          {attemptsUnavailable && (
            <EmptyState
              title="Questões indisponíveis"
              message="Não foi possível carregar suas tentativas de questões. Isto não significa que você não respondeu nenhuma — atualize a página em instantes."
            />
          )}
          {!attemptsUnavailable && questionTrend.length === 0 && (
            <EmptyState title="Sem questões" message="Sem questões registradas no período." />
          )}
          {!attemptsUnavailable && questionTrend.length > 0 && (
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
            <span className="metric-value text-2xl tabular-nums text-foreground sm:text-3xl">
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {insights.map((ins) => {
              const style = INSIGHT_STYLES[ins.severity]
              const Icon = style.icon
              return (
                <div key={ins.id} className={`rounded-lg border p-3 flex gap-2.5 ${style.cls}`}>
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
        {planUnavailable && (
          <EmptyState
            title="Plano indisponível"
            message="Não foi possível consultar seu plano de estudo. Isto não quer dizer que você está sem plano ativo — atualize a página em instantes."
          />
        )}
        {!planUnavailable && !planning.hasPlan && (
          <EmptyState title="Sem plano ativo" message="Quando houver um plano ativo, o gráfico mostra o planejado por dia da semana (pela grade do plano) contra o realizado." />
        )}
        {!planUnavailable && planning.hasPlan && (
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
            <span className="metric-value text-2xl tabular-nums text-foreground">
              {edital.total > 0 ? `${Math.round(edital.percentage)}%` : "—"}
            </span>
            <div className="w-20 sm:w-28">
              <ProgressBar pct={edital.percentage} />
            </div>
          </div>
        }
      >
        {editalUnavailable && (
          <EmptyState
            title="Edital indisponível"
            message="Não foi possível carregar suas disciplinas. Isto não significa que você está sem edital cadastrado — atualize a página em instantes."
          />
        )}
        {!editalUnavailable && edital.total === 0 && (
          <EmptyState title="Sem edital" message="Adicione um concurso (edital) para acompanhar a cobertura por disciplina." />
        )}
        {!editalUnavailable && edital.total > 0 && (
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
                    <th className="py-1.5 px-2.5 text-left font-semibold">Disciplina</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold">Área</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold">Estudado</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold">Última sessão</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {edital.byDiscipline.map((d) => (
                    <tr key={d.disciplineId} className="border-t border-border/40 hover:bg-muted/20 transition-colors">
                      <td className="py-1.5 px-2.5 font-semibold">{d.name}</td>
                      <td className="py-1.5 px-2.5 text-muted-foreground">{d.area ?? "—"}</td>
                      <td className="py-1.5 px-2.5 text-right tabular-nums">
                        {formatDurationRaw(d.studiedMinutes)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right tabular-nums">
                        {daysSinceLastStudyLabel(d.daysSinceLastStudy)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right">{statusLabel(d.status)}</td>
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
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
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
