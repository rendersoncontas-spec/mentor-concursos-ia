"use client"

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"

import Image from "next/image"

import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Crown,
  Eye,
  Flame,
  ListChecks,
  Loader2,
  type LucideIcon,
  Medal,
  Minus,
  RotateCw,
  Target,
  Timer,
  TrendingDown,
  TrendingUp,
  Trophy,
  Users,
} from "lucide-react"
import { toast } from "sonner"

import {
  type RankingPersonalContext,
  getGlobalRankingAction,
  getRankingPersonalContextAction,
} from "@/application/study-analytics/study-analytics.actions"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

import {
  getMetricValue,
  calculateDistanceAhead,
  formatDistance,
  type RankingMetric,
} from "../lib/ranking-engine"

import dynamic from "next/dynamic"

// Modal fora do bundle inicial da rota (28/12/2026): chunk sob demanda,
// montado no primeiro clique num aluno.
const loadPublicStudyProfileModal = () =>
  import("./public-study-profile-modal").then((mod) => mod.PublicStudyProfileModal)
const PublicStudyProfileModal = dynamic(loadPublicStudyProfileModal, { ssr: false })
import { top1CountsLabel } from "@/features/ranking/lib/top1-counts-label"
import {
  averageMultiplierLabel,
  participationNotice,
} from "@/features/ranking/lib/ranking-participation"
import { pluralize, pluralWord } from "@/lib/plural"
import {
  PODIUM_MEDALS,
  RANKING_LOAD_ERROR_MESSAGE,
  RANKING_WINNERS_ERROR_MESSAGE,
  type PodiumSlot,
  buildPodiumSlots,
  formatRankingDisplayName,
  formatRankingHoursLabel,
} from "@/features/ranking/lib/ranking-display"
import { displayableAvatarUrl } from "@/lib/avatar-display"
import { formatGoalMinutes } from "@/lib/format-duration"
import { initialsForName } from "@/lib/initials"
import { daysAgoKeyInSaoPaulo, getDayInSaoPaulo } from "@/lib/sao-paulo"
import { getSaoPauloWeekRange } from "@/lib/study-time-calculator"

export interface RankingStudent {
  rank: number
  id: string
  name: string
  avatar: string
  targetContest: string
  hours: string
  totalMinutes: number
  questions: number
  pages: number
  initials: string
  bgColor: string
  hasActivity: boolean
}

export type RankingPeriod = "today" | "this_week" | "last_week" | "this_month" | "general"

export interface GlobalRankingData {
  totalParticipants: number
  rankingTempo: RankingStudent[]
  rankingQuestions: RankingStudent[]
  rankingPages: RankingStudent[]
  userStats: {
    tempo: RankingStudent | null
    questoes: RankingStudent | null
    paginas: RankingStudent | null
  }
}

const PERIODS: { id: RankingPeriod; label: string }[] = [
  { id: "this_week", label: "Esta semana" },
  { id: "last_week", label: "Semana passada" },
  { id: "today", label: "Hoje" },
  { id: "this_month", label: "Este mês" },
  { id: "general", label: "Geral" },
]

const METRICS: { id: RankingMetric; label: string; icon: LucideIcon }[] = [
  { id: "TEMPO", label: "Tempo de Estudo", icon: Timer },
  { id: "QUESTOES", label: "Questões", icon: ListChecks },
  { id: "PAGINAS", label: "Páginas Lidas", icon: BookOpen },
]

function isMedalRank(rank: number): boolean {
  return rank >= 1 && rank <= 3
}

function medalStyleFor(rank: number): { color: string; fill: string } {
  if (rank === 1) return { color: "#FFA828", fill: "#FFA828" }
  if (rank === 2) return { color: "#C0C0C0", fill: "#C0C0C0" }
  return { color: "#A86534", fill: "#A86534" }
}

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ring-offset-background"

// A1: o rótulo do período usa a mesma janela do placar — semana fixa
// segunda–domingo em America/Sao_Paulo. Antes usava o fuso do aparelho
// (getDay/getDate locais), então perto da meia-noite o texto podia mostrar
// uma semana diferente da que o ranking estava somando.
const fmtFullKey = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`
const fmtShortKey = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`

function mondayKeyForOffset(offset: number, now: Date = new Date()): string {
  const { mondayKey } = getSaoPauloWeekRange(getDayInSaoPaulo(now), 1)
  return daysAgoKeyInSaoPaulo(-offset * 7, mondayKey)
}

function periodRangeFor(period: RankingPeriod): { label: string; range: string } {
  const todayKey = getDayInSaoPaulo(new Date())
  if (period === "today") {
    return { label: "Hoje", range: fmtFullKey(todayKey) }
  }
  if (period === "this_week" || period === "last_week") {
    const mondayKey = mondayKeyForOffset(period === "last_week" ? -1 : 0)
    const sundayKey = daysAgoKeyInSaoPaulo(-6, mondayKey)
    const label = period === "last_week" ? "Semana anterior" : "Esta semana"
    return { label, range: `${fmtFullKey(mondayKey)} — ${fmtFullKey(sundayKey)}` }
  }
  if (period === "this_month") {
    const months = [
      "janeiro", "fevereiro", "março", "abril", "maio", "junho",
      "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
    ]
    const label = `${months[Number(todayKey.slice(5, 7)) - 1]} de ${todayKey.slice(0, 4)}`
    return { label: "Este mês", range: label }
  }
  return { label: "Ranking geral", range: "Todo o histórico" }
}

function formatWeekRange(offset: number): string {
  const mondayKey = mondayKeyForOffset(offset)
  const sundayKey = daysAgoKeyInSaoPaulo(-6, mondayKey)
  return `${fmtShortKey(mondayKey)} — ${fmtShortKey(sundayKey)}`
}

function cleanStudentName(name: string): string {
  return formatRankingDisplayName(name.replace(/\s*\(Você\)\s*$/i, ""))
}

function isCurrentUserStudent(student: RankingStudent, currentUserId: string | null): boolean {
  if (currentUserId && student.id === currentUserId) return true
  return /\(você\)$/i.test(student.name)
}

function metricLabelFor(metric: RankingMetric): string {
  if (metric === "TEMPO") return "Tempo de Estudo"
  if (metric === "QUESTOES") return "Questões"
  return "Páginas Lidas"
}

function metricValueFor(student: RankingStudent, metric: RankingMetric): string {
  if (metric === "TEMPO") return formatRankingHoursLabel(student.hours)
  if (metric === "QUESTOES") return pluralize(student.questions, "questão", "questões")
  return pluralize(student.pages, "página", "páginas")
}

/** "1 questão acumulada" / "2 páginas acumuladas" (gênero e número da métrica). */
function accumulatedLabel(student: RankingStudent | null | undefined, metric: RankingMetric): string {
  if (!student) return "0 acumulados"
  if (metric === "QUESTOES")
    return `${pluralize(student.questions, "questão", "questões")} ${pluralWord(student.questions, "acumulada", "acumuladas")}`
  if (metric === "PAGINAS")
    return `${pluralize(student.pages, "página", "páginas")} ${pluralWord(student.pages, "acumulada", "acumuladas")}`
  return `${formatRankingHoursLabel(student.hours)} acumulados`
}

// Valor numérico da métrica (para cálculos de distância/progresso)
function metricNumber(student: RankingStudent, metric: RankingMetric): number {
  return getMetricValue(student, metric)
}

function formatGoalTime(minutes: number): string {
  // Fase 3E: meta semanal sempre em h/min (29h), nunca "1d 5h" — o
  // formatador do ranking-engine converte 24h+ em dias.
  return formatGoalMinutes(minutes)
}

function Avatar({
  student,
  sizeClass,
  imgSize,
}: {
  student: RankingStudent
  sizeClass: string
  imgSize: number
}) {
  // Foto só a que o servidor devolveu (já validada, respeitando o tipo
  // de avatar escolhido). Nada de ler foto do navegador: sem escopo por
  // usuário, ela podia ser de outra conta neste aparelho ou ignorar a
  // escolha de usar iniciais. Sem foto do servidor, iniciais do nome.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  // Fase 3E: foto genérica/silhueta cai para as iniciais, como nas
  // outras telas — placeholder não é foto da pessoa.
  const avatarSrc = displayableAvatarUrl(student.avatar)

  if (avatarSrc && failedSrc !== avatarSrc) {
    return (
      <Image
        src={avatarSrc}
        alt={`Foto de ${cleanStudentName(student.name)}`}
        width={imgSize}
        height={imgSize}
        unoptimized
        onError={() => setFailedSrc(avatarSrc)}
        className={`${sizeClass} rounded-full object-cover flex-shrink-0 bg-muted`}
      />
    )
  }
  return (
    <div
      className={`${sizeClass} font-semibold rounded-full flex items-center justify-center text-white flex-shrink-0 ${student.bgColor}`}
    >
      {initialsForName(cleanStudentName(student.name))}
    </div>
  )
}

function ProgressBar({
  value,
  className = "",
  ariaLabel,
}: {
  value: number
  className?: string
  ariaLabel: string
}) {
  const safe = Math.max(0, Math.min(100, value))
  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuenow={safe}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`h-2 w-full overflow-hidden rounded-full bg-muted ${className}`}
    >
      <div
        className="h-full rounded-full bg-primary transition-all duration-500 ease-out"
        style={{ width: `${safe}%` }}
      />
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   VIEW PRINCIPAL DO RANKING
──────────────────────────────────────────────────────────────────────────────*/
/** Dados da primeira carga, lidos no servidor pela página (mesmas actions). */
export interface RankingInitialData {
  data: GlobalRankingData
  prevWeekData: GlobalRankingData | null
  personal: RankingPersonalContext | null
}

export function RankingView({
  initialData = null,
}: {
  initialData?: RankingInitialData | null
}) {
  const [activeTab, setActiveTab] = useState<RankingMetric>("TEMPO")
  const [period, setPeriod] = useState<RankingPeriod>("this_week")
  const [loading, setLoading] = useState(!initialData)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [data, setData] = useState<GlobalRankingData | null>(initialData?.data ?? null)
  const [prevWeekData, setPrevWeekData] = useState<GlobalRankingData | null>(
    initialData?.prevWeekData ?? null,
  )
  const [personal, setPersonal] = useState<RankingPersonalContext | null>(
    initialData?.personal ?? null,
  )
  // Sem flag, sequência/recorde/meta apareciam como 0 antes de carregar
  // (e para sempre, se a busca falhasse). O estado separa carregando,
  // pronto e falha para a tela mostrar "—" honesto em vez de zero falso.
  const [personalStatus, setPersonalStatus] = useState<"loading" | "ready" | "error">(
    initialData?.personal ? "ready" : "loading",
  )
  // Com initialData a primeira carga já veio do servidor: o efeito abaixo
  // pula só essa primeira rodada (trocar de período ou tentar de novo
  // busca normalmente).
  const skipInitialLoadRef = useRef(Boolean(initialData))
  const [selectedProfileStudent, setSelectedProfileStudent] = useState<RankingStudent | null>(null)
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false)
  const [profileModalMounted, setProfileModalMounted] = useState(false)

  const handleOpenProfile = (student: RankingStudent) => {
    if (!student?.id) return
    setSelectedProfileStudent(student)
    setProfileModalMounted(true)
    setIsProfileModalOpen(true)
  }

  useEffect(() => {
    if (skipInitialLoadRef.current && period === "this_week" && reloadKey === 0) {
      skipInitialLoadRef.current = false
      return
    }
    let cancelled = false

    async function loadRanking() {
      setLoading(true)
      setError(null)
      try {
        const res = await getGlobalRankingAction(period)
        if (cancelled) return
        if (res?.error) {
          // Erro cru do servidor nunca vai para a tela nem para o toast.
          setError(RANKING_LOAD_ERROR_MESSAGE)
          toast.error(RANKING_LOAD_ERROR_MESSAGE)
        } else if (res?.data) {
          setData(res.data as GlobalRankingData)
        }
      } catch {
        if (cancelled) return
        setError(RANKING_LOAD_ERROR_MESSAGE)
        toast.error(RANKING_LOAD_ERROR_MESSAGE)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    // Semana anterior: usado no comparativo de posições
    async function loadPreviousWeek() {
      if (period !== "this_week") {
        setPrevWeekData(null)
        return
      }
      try {
        const res = await getGlobalRankingAction("last_week")
        if (cancelled) return
        setPrevWeekData((res?.data as GlobalRankingData | null) ?? null)
      } catch {
        if (!cancelled) setPrevWeekData(null)
      }
    }

    loadRanking()
    loadPreviousWeek()

    return () => {
      cancelled = true
    }
  }, [period, reloadKey])

  // Meta semanal + constância
  useEffect(() => {
    if (initialData?.personal && reloadKey === 0) return
    let cancelled = false
    // "loading" é o estado inicial e volta no onRetry; setar aqui também
    // disparava set-state-in-effect sem mudar o que a tela mostra.
    getRankingPersonalContextAction()
      .then((res) => {
        if (cancelled) return
        if (res.data) {
          setPersonal(res.data)
          setPersonalStatus("ready")
        } else {
          setPersonalStatus("error")
        }
      })
      .catch(() => {
        if (!cancelled) setPersonalStatus("error")
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey, initialData])

  const currentRanking = useMemo(() => {
    if (!data) return []
    if (activeTab === "TEMPO") return data.rankingTempo
    if (activeTab === "QUESTOES") return data.rankingQuestions
    return data.rankingPages
  }, [data, activeTab])

  const currentUserStats = useMemo(() => {
    if (!data) return null
    if (activeTab === "TEMPO") return data.userStats.tempo
    if (activeTab === "QUESTOES") return data.userStats.questoes
    return data.userStats.paginas
  }, [data, activeTab])

  const prevUserStats = useMemo(() => {
    if (!prevWeekData) return null
    if (activeTab === "TEMPO") return prevWeekData.userStats.tempo
    if (activeTab === "QUESTOES") return prevWeekData.userStats.questoes
    return prevWeekData.userStats.paginas
  }, [prevWeekData, activeTab])

  const rankedStudents = useMemo(
    () => currentRanking.filter((student) => student.hasActivity !== false),
    [currentRanking],
  )

  // Degraus na posição real de cada ativo, sem renumerar 1/2/3: se o
  // 1º real está inativo nesta métrica, ninguém ganha ouro nem coroa.
  const podiumSlots = useMemo(
    () => buildPodiumSlots(rankedStudents.slice(0, 3)),
    [rankedStudents],
  )

  const myIndex = useMemo(
    () =>
      rankedStudents.findIndex((student) =>
        isCurrentUserStudent(student, currentUserStats?.id ?? null),
      ),
    [rankedStudents, currentUserStats],
  )

  const above = myIndex > 0 ? (rankedStudents[myIndex - 1] ?? null) : null
  const below = myIndex >= 0 ? (rankedStudents[myIndex + 1] ?? null) : null

  const positionDelta = useMemo(() => {
    const current = currentUserStats?.rank
    const previous = prevUserStats?.rank
    if (typeof current !== "number" || typeof previous !== "number") return null
    return previous - current
  }, [currentUserStats, prevUserStats])

  const isCurrentUserId = currentUserStats?.id ?? null

  const scrollToMyRow = () => {
    const row = document.getElementById("minha-posicao-ranking")
    row?.scrollIntoView({ behavior: "smooth", block: "center" })
  }

  let positionCaption: ReactNode = (
    <span className="text-xs font-semibold text-muted-foreground">Ranking Geral</span>
  )
  if (positionDelta !== null) {
    if (positionDelta > 0) {
      positionCaption = (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
          <TrendingUp className="h-3.5 w-3.5" />
          Subiu {positionDelta} {positionDelta === 1 ? "posição" : "posições"}
        </span>
      )
    } else if (positionDelta < 0) {
      positionCaption = (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 bg-rose-500/10 px-2 py-0.5 rounded-full border border-rose-500/20">
          <TrendingDown className="h-3.5 w-3.5" />
          Caiu {Math.abs(positionDelta)} {Math.abs(positionDelta) === 1 ? "posição" : "posições"}
        </span>
      )
    } else {
      positionCaption = (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground bg-muted/60 px-2 py-0.5 rounded-full border">
          <Minus className="h-3.5 w-3.5" /> Manteve posição
        </span>
      )
    }
  }

  if (loading && !data) return <RankingSkeleton />

  if (error && !data) {
    return (
      <RankingErrorState
        message={error}
        onRetry={() => {
          setPersonalStatus("loading")
          setReloadKey((key) => key + 1)
        }}
      />
    )
  }

  const totalParticipants = data?.totalParticipants ?? 0
  const periodInfo = periodRangeFor(period)
  // P3 item 17: "único" é quem pontuou sozinho no período — mesmo que
  // existam outros cadastrados sem atividade, não há comparação real.
  const isOnlyParticipant = rankedStudents.length === 1 && myIndex >= 0
  const fewParticipantsNotice = participationNotice({
    totalParticipants,
    activeParticipants: rankedStudents.length,
    period,
    isCurrentUserActive: myIndex >= 0,
  })
  // Multiplicador sobre a média só com 3+ ativos; com 1–2 a média inclui
  // o próprio usuário e o texto virava absurdo ("450x a média").
  const comparisonLabel =
    myIndex >= 0 && currentUserStats
      ? averageMultiplierLabel({
          userValue: metricNumber(currentUserStats, activeTab),
          averageValue:
            rankedStudents.length > 0
              ? rankedStudents.reduce(
                  (sum, student) => sum + metricNumber(student, activeTab),
                  0,
                ) / rankedStudents.length
              : 0,
          activeParticipants: rankedStudents.length,
        })
      : null
  if (isOnlyParticipant) {
    // Sem ninguém para comparar, "manteve/subiu posição" não significa nada.
    positionCaption = null
  }
  let podiumCaption = "Três melhores do período"
  if (rankedStudents.length === 1) {
    podiumCaption = "Um participante neste período"
  } else if (rankedStudents.length === 2) {
    podiumCaption = "Dois participantes neste período"
  } else if ((rankedStudents[0]?.rank ?? 1) > 1) {
    podiumCaption = "Posições reais dos mais ativos no período"
  }
  // Carregando/falha do contexto pessoal só vira "—" se ainda não há
  // dado nenhum; com dado em tela, ele continua valendo na recarga.
  const personalLoading = personalStatus === "loading" && !personal
  const personalError = personalStatus === "error" && !personal
  let streakCaption = "Não foi possível carregar agora"
  if (personal) {
    streakCaption = `Recorde: ${pluralize(personal.streak.longestDays, "dia", "dias")}`
  } else if (personalLoading) {
    streakCaption = "Carregando sua sequência…"
  }

  return (
    <div className="space-y-3.5">
      {/* ── FILTROS ──────────────────────────────────────────────────────────
          Fase E: o título fica no cabeçalho fixo da página. Aqui, uma única
          barra com período, participantes e métrica (antes: um cartão de
          cabeçalho com ícone grande + uma segunda barra de status). O select
          "Ranking Global" tinha só uma opção e nenhuma ação — virou texto. */}
      <div className="flex flex-col gap-2.5 border-b border-border pb-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
          <Select value={period} onValueChange={(value) => setPeriod(value as RankingPeriod)}>
            <SelectTrigger aria-label="Período do ranking" className="h-8 w-[160px] text-xs max-md:min-h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <CalendarDays aria-hidden className="h-3.5 w-3.5" />
            <span className="tabular-nums">{periodInfo.range}</span>
          </span>
          {period === "this_week" && (
            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-warning" />
              Em andamento
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Users aria-hidden className="h-3.5 w-3.5" />
            <span className="tabular-nums">
              {totalParticipants} {totalParticipants === 1 ? "participante" : "participantes"} · ranking global
            </span>
          </span>
          {loading && data && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> Atualizando…
            </span>
          )}
        </div>

        {/* Abas de métricas */}
        <div
          role="group"
          aria-label="Métrica do ranking"
          className="flex max-w-full items-center self-start overflow-x-auto rounded-md bg-muted p-0.5"
        >
          {METRICS.map(({ id, label, icon: MetricIcon }) => {
            const selected = activeTab === id
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                aria-pressed={selected}
                type="button"
                className={`inline-flex whitespace-nowrap items-center justify-center gap-1.5 rounded-[5px] px-3 py-1 text-xs max-md:min-h-10 font-medium transition-colors ${FOCUS_RING} ${
                  selected
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <MetricIcon aria-hidden className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* ── RESUMO DO SEU DESEMPENHO: uma única superfície dividida, não 4
             cards idênticos repetindo ícone + título + número ────────────── */}
      <section
        key={`band-${activeTab}`}
        className="grid grid-cols-2 overflow-hidden rounded-lg border bg-card [&>*]:border-border max-lg:[&>*:nth-child(even)]:border-l max-lg:[&>*:nth-child(n+3)]:border-t lg:grid-cols-4 lg:divide-x lg:divide-border animate-fade-in"
        aria-label="Resumo das suas métricas"
      >
        <MetricSummaryCard
          icon={Timer}
          label="Tempo Estudado"
          value={formatRankingHoursLabel(data?.userStats.tempo?.hours) || "0min"}
          caption="no período selecionado"
          highlight={activeTab === "TEMPO"}
        />
        <MetricSummaryCard
          icon={ListChecks}
          label="Questões Feitas"
          value={data?.userStats.tempo?.questions ?? 0}
          caption={pluralWord(data?.userStats.tempo?.questions ?? 0, "questão resolvida", "questões resolvidas")}
          highlight={activeTab === "QUESTOES"}
        />
        <MetricSummaryCard
          icon={BookOpen}
          label="Páginas Lidas"
          value={data?.userStats.tempo?.pages ?? 0}
          caption={pluralWord(data?.userStats.tempo?.pages ?? 0, "página concluída", "páginas concluídas")}
          highlight={activeTab === "PAGINAS"}
        />
        <MetricSummaryCard
          icon={Flame}
          label="Sequência Atual"
          value={
            personal
              ? pluralize(personal.streak.consecutiveDays, "dia", "dias")
              : "—"
          }
          caption={streakCaption}
          highlight={false}
        />
      </section>

      {/* P3 item 17: com 1–2 participantes ativos, dizer isso com todas as
          letras em vez de linguagem de liderança ou multiplicador da média. */}
      {fewParticipantsNotice && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-foreground">
          <Users aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="text-[13px] leading-relaxed">{fewParticipantsNotice}</p>
        </div>
      )}

      {/* ── ÁREA DE BATALHA: SUA POSIÇÃO & PRÓXIMO ALVO ─────────────────────── */}
      <section
        key={`duel-${activeTab}`}
        className="grid grid-cols-1 lg:grid-cols-2 gap-3 animate-fade-in"
        aria-label="Sua posição e próximo alvo no ranking"
      >
        <SuaPosicaoCard
          student={currentUserStats}
          hasActivity={currentUserStats?.hasActivity ?? false}
          metric={activeTab}
          above={above}
          below={below}
          totalParticipants={totalParticipants}
          isOnlyParticipant={isOnlyParticipant}
          positionCaption={positionCaption}
          top1Counts={personal?.top1Counts ?? null}
          comparisonLabel={comparisonLabel}
        />
        <ProximoAlvoCard
          student={currentUserStats}
          metric={activeTab}
          above={above}
          below={below}
          totalParticipants={totalParticipants}
          isOnlyParticipant={isOnlyParticipant}
        />
      </section>

      {/* ── AVISOS E FEEDBACKS ─────────────────────────────────────────────── */}
      {data &&
        rankedStudents.length > 0 &&
        (!currentUserStats || !currentUserStats.hasActivity) && (
          <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-foreground">
            <AlertCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <p className="text-[13px] leading-relaxed">
              Você ainda não registrou {metricLabelFor(activeTab).toLowerCase()} no período
              selecionado. Estude hoje para pontuar e subir no ranking!
            </p>
          </div>
        )}

      {/* ── PÓDIO TOP 3 GLORIOSO ───────────────────────────────────────────── */}
      {podiumSlots.length > 0 && (
        <section key={`podium-${activeTab}-${period}`} className="animate-fade-in space-y-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[13px] font-semibold text-foreground flex items-center gap-2">
              <Crown className="h-4 w-4 text-amber-500" /> Pódio
            </h2>
            <span className="text-xs text-muted-foreground font-medium">
              {podiumCaption}
            </span>
          </div>

          <div className="bg-card border rounded-lg p-3 sm:p-4">
            <div className="grid grid-cols-3 gap-2 sm:gap-4 items-end max-w-3xl mx-auto pt-1">
              {/* DOM na ordem real das posições (leitura/teclado); o
                  visual vem das classes order-* de cada degrau: com o
                  1º real, clássico 2-1-3; sem ele, ordem real da
                  esquerda para a direita, sem campeão inventado. */}
              {podiumSlots.map((slot) => (
                <PodiumPedestal
                  key={`podium-${slot.rank}`}
                  slot={slot}
                  metric={activeTab}
                  isYou={
                    slot.student
                      ? isCurrentUserStudent(slot.student, isCurrentUserId)
                      : false
                  }
                  onSelect={handleOpenProfile}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ── GRID PRINCIPAL: LISTA GERAL + SIDEBAR ──────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* COLUNA ESQUERDA: LISTA COMPLETA DE PARTICIPANTES (8 cols) */}
        <section className="lg:col-span-8 rounded-lg border bg-card overflow-hidden min-w-0">
          <div className="px-3 py-2.5 border-b bg-muted/20 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[13px] font-semibold text-foreground flex items-center gap-2">
                <Trophy className="h-4 w-4 text-primary" /> Classificação Geral
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Todos os alunos participantes ordenados por{" "}
                {metricLabelFor(activeTab).toLowerCase()}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-muted text-muted-foreground">
                {rankedStudents.length}{" "}
                {rankedStudents.length === 1 ? "aluno ativo" : "alunos ativos"}
              </span>
              {myIndex >= 0 && (
                <button
                  onClick={scrollToMyRow}
                  className={`inline-flex items-center gap-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 px-3 py-1.5 text-xs font-semibold transition-colors ${FOCUS_RING}`}
                  aria-label="Ir para a minha posição na lista"
                >
                  <Crosshair className="h-3.5 w-3.5" /> Minha posição
                </button>
              )}
            </div>
          </div>

          <div>
            {rankedStudents.length === 0 && (
              <div className="flex flex-col items-center justify-center px-4 py-5 text-center space-y-2">
                <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center">
                  <Users className="h-6 w-6 text-muted-foreground/40" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-foreground">Nenhum registro ainda</h3>
                  <p className="text-xs text-muted-foreground max-w-xs mx-auto">
                    Seja o primeiro a estudar e garantir o topo do pódio!
                  </p>
                </div>
              </div>
            )}

            <div key={`list-${activeTab}`} className="divide-y divide-border animate-fade-in">
              {rankedStudents.map((student, idx) => {
                const isYou = isCurrentUserStudent(student, isCurrentUserId)
                const prevStudent = idx > 0 ? (rankedStudents[idx - 1] ?? null) : null
                const nextStudent =
                  idx < rankedStudents.length - 1 ? (rankedStudents[idx + 1] ?? null) : null

                const aheadDistance = prevStudent
                  ? calculateDistanceAhead(
                      metricNumber(prevStudent, activeTab),
                      metricNumber(student, activeTab),
                      activeTab,
                    )
                  : 0
                const behindDistance = nextStudent
                  ? calculateDistanceAhead(
                      metricNumber(student, activeTab),
                      metricNumber(nextStudent, activeTab),
                      activeTab,
                    )
                  : 0

                return (
                  <div
                    key={student.id || `pos-${student.rank}`}
                    id={isYou ? "minha-posicao-ranking" : undefined}
                    className="scroll-mt-8"
                  >
                    {isYou && prevStudent && aheadDistance > 0 && (
                      <GapLine
                        icon={<ArrowUp className="h-3.5 w-3.5" />}
                        text={`Faltam ${formatDistance(aheadDistance, activeTab)} para ultrapassar #${prevStudent.rank} ${cleanStudentName(prevStudent.name)}`}
                      />
                    )}
                    <RankRankingRow
                      student={student}
                      metric={activeTab}
                      isYou={isYou}
                      onSelect={handleOpenProfile}
                    />
                    {isYou && nextStudent && behindDistance > 0 && (
                      <GapLine
                        icon={<ArrowDown className="h-3.5 w-3.5" />}
                        text={`Você tem ${formatDistance(behindDistance, activeTab)} de vantagem sobre #${nextStudent.rank} ${cleanStudentName(nextStudent.name)}`}
                      />
                    )}
                  </div>
                )
              })}
            </div>

            {/* Usuário fora do ranking ativo */}
            {currentUserStats && myIndex < 0 && (
              <div
                id="minha-posicao-ranking"
                className="space-y-2 border-t border-dashed border-border py-3 scroll-mt-8"
              >
                <p className="type-label px-4">
                  Sua posição atual (sem atividade no período)
                </p>
                <RankRankingRow
                  student={currentUserStats}
                  metric={activeTab}
                  isYou
                  onSelect={handleOpenProfile}
                />
              </div>
            )}
          </div>
        </section>

        {/* COLUNA DIREITA: WIDGETS DE ENGAJAMENTO (4 cols) */}
        <aside className="lg:col-span-4 space-y-3 min-w-0">
          <WeeklyGoalCard
            personal={personal}
            loading={personalLoading}
            failed={personalError}
          />
          <ConsistencyCard
            personal={personal}
            loading={personalLoading}
            failed={personalError}
          />
          {period === "this_week" && <WeeklyWinnersCard onSelectStudent={handleOpenProfile} />}
        </aside>
      </div>

      {/* Modal de Perfil Público de Estudos */}
      {(isProfileModalOpen || profileModalMounted) && (
        <PublicStudyProfileModal
          open={isProfileModalOpen}
          onOpenChange={setIsProfileModalOpen}
          userId={selectedProfileStudent?.id ?? null}
          initialName={
            selectedProfileStudent ? cleanStudentName(selectedProfileStudent.name) : undefined
          }
          initialBgColor={selectedProfileStudent?.bgColor}
          initialRank={selectedProfileStudent?.rank}
        />
      )}
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   CARD: RESUMO DE MÉTRICA INDIVIDUAL
──────────────────────────────────────────────────────────────────────────────*/
function MetricSummaryCard({
  icon: Icon,
  label,
  value,
  caption,
  highlight,
}: {
  icon: LucideIcon
  label: string
  value: ReactNode
  caption: string
  highlight: boolean
}) {
  return (
    <div
      className={`relative px-3 py-2.5 transition-colors duration-150 ${highlight ? "bg-primary/[0.05] shadow-[inset_2px_0_0_hsl(var(--primary))]" : ""}`}
    >
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon aria-hidden className="h-3.5 w-3.5" />
        <span className="truncate" title={label}>{label}</span>
      </span>
      <span
        className="mt-0.5 block text-lg font-semibold text-foreground tabular-nums truncate"
        title={typeof value === "string" || typeof value === "number" ? String(value) : undefined}
      >
        {value}
      </span>
      <p className="text-[11px] text-muted-foreground truncate" title={caption}>{caption}</p>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   CARD: SUA POSIÇÃO
──────────────────────────────────────────────────────────────────────────────*/
function SuaPosicaoCard({
  student,
  hasActivity,
  metric,
  above,
  below,
  totalParticipants,
  isOnlyParticipant,
  positionCaption,
  top1Counts,
  comparisonLabel,
}: {
  student: RankingStudent | null
  hasActivity: boolean
  metric: RankingMetric
  above: RankingStudent | null
  below: RankingStudent | null
  totalParticipants: number
  isOnlyParticipant: boolean
  positionCaption: ReactNode
  top1Counts: { daysAtTop: number; weeksAtTop: number } | null
  comparisonLabel: string | null
}) {
  const rank = student?.rank ?? 0
  const value = student ? metricNumber(student, metric) : 0
  const aboveValue = above ? metricNumber(above, metric) : null
  const belowValue = below ? metricNumber(below, metric) : null

  let rankLabel = "Fora do ranking"
  if (rank > 0) {
    rankLabel = isMedalRank(rank) ? ordinalLabelFor(rank) : `${rank}º lugar`
  }
  let progress = 0
  let goalLabel = ""
  let message = "Estude hoje e comece a subir no Ranking Global."

  if (student && hasActivity && rank > 0) {
    // Calcular distância até o usuário imediatamente à frente
    const distanceToLeader = aboveValue !== null
      ? calculateDistanceAhead(aboveValue, value, metric)
      : 0

    // Verificar se está empatado com o usuário à frente
    const isTiedWithAbove =
      aboveValue !== null && aboveValue === value

    if (isOnlyParticipant) {
      // P3 item 17: sem ninguém para comparar, nada de "líder absoluto"
      // nem barra de progresso contra um objetivo que não existe.
      message = "Você é o único participante neste período."
      goalLabel = ""
      progress = 0
    } else if (rank === 1) {
      message = "Parabéns! Você está no topo da liderança."
      goalLabel =
        belowValue !== null && below
          ? `Vantagem de ${formatDistance(calculateDistanceAhead(value, belowValue, metric), metric)} sobre o 2º`
          : "Defenda seu primeiro lugar"
      progress = 100
    } else if (isTiedWithAbove) {
      const aheadName = above ? cleanStudentName(above.name) : "o líder"
      message = `Você está empatado com ${aheadName}.`
      goalLabel = "Objetivo: Conquistar o 1º lugar"
      progress =
        aboveValue !== null && aboveValue > 0
          ? Math.min(100, Math.round((value / aboveValue) * 100))
          : 0
    } else if (rank === 2) {
      message =
        distanceToLeader > 0
          ? `Faltam apenas ${formatDistance(distanceToLeader, metric)} para assumir a liderança.`
          : "Você é o 2º colocado. Falta pouco para o topo!"
      goalLabel = "Objetivo: Conquistar o 1º lugar"
      progress =
        aboveValue !== null && aboveValue > 0
          ? Math.min(100, Math.round((value / aboveValue) * 100))
          : 0
    } else if (rank === 3) {
      message =
        distanceToLeader > 0
          ? `Faltam ${formatDistance(distanceToLeader, metric)} para alcançar o 2º lugar.`
          : "Você está no pódio! Mantenha a dedicação."
      goalLabel = "Objetivo: Subir para o 2º lugar"
      progress =
        aboveValue !== null && aboveValue > 0
          ? Math.min(100, Math.round((value / aboveValue) * 100))
          : 100
    } else if (rank <= 10) {
      message =
        distanceToLeader > 0
          ? `Você está a ${formatDistance(distanceToLeader, metric)} de passar o #${above?.rank}.`
          : "Você está no TOP 10! Acelere para entrar no pódio."
      goalLabel = `Objetivo: Ultrapassar o #${above?.rank ?? rank - 1}`
      progress =
        aboveValue !== null && aboveValue > 0
          ? Math.min(100, Math.round((value / aboveValue) * 100))
          : 0
    } else {
      const positionsToTop10 = rank - 10
      message = `Suba ${positionsToTop10} ${
        positionsToTop10 === 1 ? "posição" : "posições"
      } para conquistar uma vaga no TOP 10.`
      goalLabel =
        distanceToLeader > 0
          ? `Faltam ${formatDistance(distanceToLeader, metric)} para o #${above?.rank}`
          : "Mantenha o foco nos estudos diários"
      progress =
        aboveValue !== null && aboveValue > 0
          ? Math.min(100, Math.round((value / aboveValue) * 100))
          : 0
    }
  } else if (student && !hasActivity && totalParticipants > 0) {
    message = "Cadastre suas sessões de estudo para pontuar e disputar o pódio."
    goalLabel = "Registre seu primeiro estudo do período"
  }

  return (
    <div className="relative flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-3.5">

      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <span className="text-[11px] font-semibold text-primary flex items-center gap-1.5">
            <Trophy className="h-4 w-4" /> Sua Classificação
          </span>
          <div className="flex items-baseline gap-3 pt-1">
            <span className="text-2xl sm:text-3xl font-semibold tracking-tight text-primary leading-none tabular-nums">
              {rank > 0 ? `#${rank}` : "#--"}
            </span>
            <div>
              <p className="text-base font-semibold text-foreground flex items-center gap-1.5">
                {rankLabel}
                {isMedalRank(rank) && <Medal className="h-4 w-4" style={medalStyleFor(rank)} />}
              </p>
              <p className="text-xs font-semibold text-muted-foreground mt-0.5 tabular-nums">
                {accumulatedLabel(student, metric)}
              </p>
            </div>
          </div>
          {top1Counts && (top1Counts.daysAtTop > 0 || top1Counts.weeksAtTop > 0) && (
            // Dois contadores independentes (get_ranking_top1_counts): quantos
            // DIAS e quantas SEMANAS o aluno fechou em 1º no ranking de tempo.
            // "40 dias e 7 semanas em 1º lugar" parecia uma duração somada;
            // agora cada contador aparece como "N vezes" no seu período.
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 pt-1">
              <Crown aria-hidden className="h-3.5 w-3.5 shrink-0" />
              <span>{top1CountsLabel(top1Counts)}</span>
            </p>
          )}
        </div>

        {positionCaption && <div className="shrink-0">{positionCaption}</div>}
      </div>

      <div className="mt-auto space-y-2.5 border-t border-border/60 pt-3">
        <p className="text-xs sm:text-sm font-semibold text-foreground leading-snug">{message}</p>

        {comparisonLabel && (
          <p className="text-xs text-muted-foreground tabular-nums">{comparisonLabel}</p>
        )}

        {goalLabel && (
          <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Target className="h-3.5 w-3.5 text-primary" /> {goalLabel}
            </span>
            <span className="font-semibold tabular-nums text-foreground">{progress}%</span>
          </div>
        )}

        {!isOnlyParticipant && (
          <ProgressBar
            value={progress}
            ariaLabel="Progresso em direção ao próximo objetivo no ranking"
          />
        )}
      </div>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   CARD: PRÓXIMO ALVO / DEFESA
──────────────────────────────────────────────────────────────────────────────*/
function renderAboveTargetBanner(
  above: RankingStudent | null,
  metric: RankingMetric,
  userValue: number,
  isTop1: boolean,
  isOnlyParticipant: boolean,
) {
  if (isOnlyParticipant) {
    return (
      <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-border bg-muted/30 p-2.5">
        <Users aria-hidden className="h-5 w-5 text-muted-foreground shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">Sem adversário neste período</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Você é o único participante — não há posição para defender ainda.
          </p>
        </div>
      </div>
    )
  }
  if (above) {
    const distance = calculateDistanceAhead(metricNumber(above, metric), userValue, metric)

    return (
      <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-border bg-muted/30 p-2.5">
        <Avatar student={above} sizeClass="h-12 w-12 text-sm shadow-sm" imgSize={96} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-primary">#{above.rank}</span>
            <p className="text-sm font-semibold text-foreground truncate" title={cleanStudentName(above.name)}>
              {cleanStudentName(above.name)}
            </p>
          </div>
          <p className="text-xs text-muted-foreground font-medium">
            {metricValueFor(above, metric)}
          </p>
        </div>
        <div className="text-right">
          <span className="type-label block">
            Faltam
          </span>
          <span className="text-sm font-semibold text-primary tabular-nums">
            {distance > 0 ? formatDistance(distance, metric) : "Empatado"}
          </span>
        </div>
      </div>
    )
  }

  if (isTop1) {
    return (
      <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-border bg-muted/30 p-2.5">
        <Crown aria-hidden className="h-5 w-5 text-amber-500 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">Você está no topo!</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Mantenha o ritmo para defender sua posição.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-border bg-muted/30 p-2.5">
      <Target className="h-6 w-6 text-muted-foreground/50 shrink-0" />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">Disputa aberta</p>
        <p className="text-xs text-muted-foreground mt-0.5">
          Estude para registrar seu tempo e definir o próximo alvo.
        </p>
      </div>
    </div>
  )
}

function renderBelowDefenseBanner(
  below: RankingStudent | null,
  belowValue: number | null,
  userValue: number,
  metric: RankingMetric,
  isOnlyParticipant: boolean,
) {
  if (below && belowValue !== null && userValue >= belowValue) {
    const advantage = calculateDistanceAhead(userValue, belowValue, metric)
    const advantageFormatted = formatDistance(advantage, metric)

    return (
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
        <Eye aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p
          className="text-xs font-semibold text-foreground leading-snug truncate"
          title={`Atenção: ${cleanStudentName(below.name)} (#${below.rank}) está a apenas ${advantageFormatted} de você.`}
        >
          Atenção:{" "}
          <span className="font-medium text-foreground">{cleanStudentName(below.name)}</span>{" "}
          (#{below.rank}) está a apenas{" "}
          <span className="text-foreground tabular-nums font-semibold">
            {advantageFormatted}
          </span>{" "}
          de você.
        </p>
      </div>
    )
  }

  if (isOnlyParticipant) {
    return (
      <p className="text-xs text-muted-foreground font-semibold px-1">
        Chame outros concurseiros para medir o nível de preparação!
      </p>
    )
  }

  return (
    <p className="text-xs text-muted-foreground font-semibold px-1">
      Continue firme para garantir sua melhor colocação histórica.
    </p>
  )
}

function ProximoAlvoCard({
  student,
  metric,
  above,
  below,
  totalParticipants: _totalParticipants,
  isOnlyParticipant,
}: {
  student: RankingStudent | null
  metric: RankingMetric
  above: RankingStudent | null
  below: RankingStudent | null
  totalParticipants?: number
  isOnlyParticipant: boolean
}) {
  const isTop1 = student?.rank === 1
  const userValue = student ? metricNumber(student, metric) : 0
  const belowValue = below ? metricNumber(below, metric) : null
  let targetTitle = "Próximo Adversário à Frente"
  if (isOnlyParticipant) {
    targetTitle = "Próximo alvo"
  } else if (isTop1) {
    targetTitle = "Defesa da Liderança"
  }

  return (
    <div className="relative flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-3.5">

      <div>
        <span className="type-label flex items-center gap-1.5">
          <Crosshair className="h-4 w-4 text-primary" />
          {targetTitle}
        </span>

        {renderAboveTargetBanner(above, metric, userValue, isTop1, isOnlyParticipant)}
      </div>

      <div className="mt-auto">
        {renderBelowDefenseBanner(below, belowValue, userValue, metric, isOnlyParticipant)}
      </div>
    </div>
  )
}

function getPedestalBorderClass(rank: number): string {
  if (rank === 1) return "border-amber-400 shadow-amber-500/20"
  if (rank === 2) return "border-slate-300 shadow-slate-400/20"
  if (rank === 3) return "border-amber-600 shadow-amber-700/20"
  return "border-border shadow-sm"
}

function getPedestalOrderClass(visualOrder: 1 | 2 | 3): string {
  if (visualOrder === 1) return "order-1"
  if (visualOrder === 2) return "order-2"
  return "order-3"
}

function getRowRankBadge(rank: number) {
  if (rank === 1) {
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-amber-500/15 text-amber-600 font-semibold text-xs">
        1º
      </span>
    )
  }
  if (rank === 2) {
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-slate-400/20 text-slate-600 dark:text-slate-300 font-semibold text-xs">
        2º
      </span>
    )
  }
  if (rank === 3) {
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-amber-700/20 text-amber-700 dark:text-amber-400 font-semibold text-xs">
        3º
      </span>
    )
  }
  return <span className="text-xs font-semibold text-muted-foreground tabular-nums">#{rank}</span>
}

function getMetricValueClass(isYou: boolean, inMedal: boolean): string {
  if (isYou) return "bg-primary text-primary-foreground"
  if (inMedal) return "bg-muted/80 text-foreground font-semibold"
  return "text-muted-foreground font-bold"
}

/* ─────────────────────────────────────────────────────────────────────────────
   PÓDIO: PEDESTAL MODERNO (TOP 1, 2, 3)
──────────────────────────────────────────────────────────────────────────────*/
function PodiumPedestal({
  slot,
  metric,
  isYou,
  onSelect,
}: {
  slot: PodiumSlot<RankingStudent>
  metric: RankingMetric
  isYou: boolean
  onSelect?: (student: RankingStudent) => void
}) {
  const { rank, student } = slot
  const isFirst = slot.isChampion

  // Configurações visuais pela posição REAL do degrau.
  // Fase E: pedestais mais baixos e neutros (antes 176px de altura, em
  // dourado/prata/bronze preenchidos). A cor da medalha fica só no ícone.
  // 4º em diante: degrau mais baixo e neutro, sem medalha — ele está no
  // pódio dos ativos, mas não vira bronze por renumeração.
  const pedestalHeights: Record<number, string> = {
    1: "h-16 sm:h-20",
    2: "h-12 sm:h-14",
    3: "h-9 sm:h-10",
  }
  const pedestalHeight = pedestalHeights[rank] ?? "h-7 sm:h-8"

  // Degrau com o metal da posição real (tinta suave, legível nos dois
  // temas): ouro, prata e bronze combinando com as medalhas das
  // conquistas; fora do top 3 real, neutro.
  const pedestalGradients: Record<number, string> = {
    1: "bg-gradient-to-b from-amber-400/25 to-amber-500/10 border-amber-500/40 text-foreground",
    2: "bg-gradient-to-b from-slate-400/25 to-slate-400/10 border-slate-400/40 text-foreground",
    3: "bg-gradient-to-b from-amber-700/25 to-amber-800/10 border-amber-700/40 text-foreground",
  }
  const pedestalGradient =
    pedestalGradients[rank] ??
    "bg-gradient-to-b from-muted/60 to-muted/20 border-border text-foreground"

  const medal = slot.medalRank ? PODIUM_MEDALS[slot.medalRank] : null

  if (!student) {
    return (
      <div
        className={`flex min-w-0 flex-col items-center justify-end text-center ${getPedestalOrderClass(slot.visualOrder)}`}
      >
        <div className="w-12 h-12 rounded-full border border-dashed border-muted-foreground/30 flex items-center justify-center text-muted-foreground/40 mb-3">
          <span className="text-xs font-semibold">{rank}º</span>
        </div>
        <div
          className={`w-full rounded-t-md border-t border-x border-dashed border-border bg-muted/10 flex items-center justify-center ${pedestalHeight}`}
        >
          <span className="text-[11px] font-semibold text-muted-foreground/60">Vago</span>
        </div>
      </div>
    )
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Ver perfil de estudos de ${cleanStudentName(student.name)}, ${rank}º lugar`}
      onClick={() => onSelect?.(student)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onSelect?.(student)
        }
      }}
      className={`flex min-w-0 flex-col items-center justify-end text-center transition-transform duration-200 cursor-pointer group focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 rounded-lg ${getPedestalOrderClass(
        slot.visualOrder,
      )}`}
    >
      {/* Coroa só do 1º real, em slot de altura fixa: os avatares alinham
          pela base do slot, sem coroinha torta nem salto entre degraus. */}
      <div className="relative mb-2 flex flex-col items-center">
        <div className="flex h-6 items-end justify-center sm:h-8" aria-hidden>
          {isFirst && (
            <Crown className="h-6 w-6 text-amber-600 sm:h-8 sm:w-8 fill-amber-400 drop-shadow-[0_2px_3px_rgba(217,119,6,0.45)]" />
          )}
        </div>

        <div className="relative">
          <Avatar
            student={student}
            sizeClass={`${
              isFirst ? "h-16 w-16 sm:h-24 sm:w-24" : "h-14 w-14 sm:h-20 sm:w-20"
            } text-lg font-semibold border-[3px] shadow-lg ${getPedestalBorderClass(rank)}`}
            imgSize={isFirst ? 192 : 160}
          />
          {/* Medalha realista da posição real, sobreposta ao avatar.
              Fora do top 3 real não há medalha para mostrar. */}
          {medal && (
            <Image
              src={medal.src}
              alt={medal.alt}
              width={64}
              height={104}
              className={`absolute -bottom-1 -right-2 w-auto drop-shadow-md ${
                isFirst ? "h-11" : "h-9"
              }`}
            />
          )}
          {isYou && (
            <Badge variant="solid" className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 border-background px-2 py-0 text-[11px] shadow">
              Você
            </Badge>
          )}
        </div>
      </div>

      {/* Nome e Pontuação */}
      <div className="mb-2 w-full min-w-0 px-1 pt-1">
        <p
          className="truncate text-sm font-semibold text-foreground sm:text-base"
          title={cleanStudentName(student.name)}
        >
          {cleanStudentName(student.name)}
        </p>
        <span
          className={`inline-block max-w-full truncate font-semibold tabular-nums mt-0.5 rounded-full px-2.5 py-0.5 text-xs ${
            isFirst ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
          }`}
        >
          {metricValueFor(student, metric)}
        </span>
      </div>

      {/* Pedestal estilizado, com a posição real */}
      <div
        className={`w-full rounded-t-md border-t border-x flex items-start justify-center gap-1.5 pt-2 ${pedestalHeight} ${pedestalGradient}`}
      >
        <span className="text-lg font-semibold tabular-nums">{rank}º</span>
        {medal && (
          <span className="hidden text-[11px] font-medium sm:inline pt-1.5">{medal.label}</span>
        )}
      </div>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   LINHA DA TABELA DE RANKING
──────────────────────────────────────────────────────────────────────────────*/
function RankRankingRow({
  student,
  metric,
  isYou,
  onSelect,
}: {
  student: RankingStudent
  metric: RankingMetric
  isYou: boolean
  onSelect?: (student: RankingStudent) => void
}) {
  const inMedal = isMedalRank(student.rank)

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Ver perfil de estudos de ${cleanStudentName(student.name)}`}
      onClick={() => onSelect?.(student)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onSelect?.(student)
        }
      }}
      className={`flex items-center gap-2.5 sm:gap-4 px-3 py-2.5 transition-colors duration-150 cursor-pointer group select-none focus:outline-none focus:ring-2 focus:ring-primary focus:ring-inset ${
        isYou
          ? "bg-primary/[0.08] shadow-[inset_2px_0_0_hsl(var(--primary))] hover:bg-primary/[0.14]"
          : "hover:bg-muted/40"
      }`}
    >
      {/* Posição */}
      <div className="w-8 shrink-0 text-center">{getRowRankBadge(student.rank)}</div>

      {/* Avatar */}
      <Avatar
        student={student}
        sizeClass="h-9 w-9 text-xs font-bold shrink-0"
        imgSize={72}
      />

      {/* Nome + Identificação */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p
            className={`text-sm truncate ${
              isYou ? "font-semibold text-primary" : "font-semibold text-foreground"
            }`}
            title={cleanStudentName(student.name)}
          >
            {cleanStudentName(student.name)}
          </p>
          {isYou && (
            <Badge className="bg-primary text-primary-foreground text-[11px] font-semibold px-1.5 py-0 rounded-md">
              VOCÊ
            </Badge>
          )}
        </div>
        {/* Fase H: saiu a linha "targetContest" — o RPC sempre devolve a
            constante "Global" (e o fallback era "Concurseiro Focado"), o que
            parecia o concurso do aluno sem ser. */}
      </div>

      {/* Valor da Métrica */}
      <div className="text-right shrink-0">
        <span
          className={`text-xs sm:text-sm font-semibold tabular-nums px-2.5 py-1 rounded-lg ${getMetricValueClass(
            isYou,
            inMedal,
          )}`}
        >
          {metricValueFor(student, metric)}
        </span>
      </div>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   LINHA DE DISTÂNCIA
──────────────────────────────────────────────────────────────────────────────*/
function GapLine({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="mx-3 my-1.5 flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/20 bg-primary/[0.04] px-2.5 py-1.5 text-xs font-semibold text-primary">
      {icon}
      <span>{text}</span>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   WIDGET: META DA SEMANA
──────────────────────────────────────────────────────────────────────────────*/
function WeeklyGoalCard({
  personal,
  loading,
  failed,
}: {
  personal: RankingPersonalContext | null
  loading: boolean
  failed: boolean
}) {
  const goal = personal?.weeklyGoal
  // Fase H: sem meta definida nada de "20h" inventado. Carregando ou
  // falha sem dado nenhum também não viram meta 0%: "—" + aviso discreto.
  const unknown = !personal && (loading || failed)
  const hasGoal = !!goal && goal.targetMinutes !== null
  const achieved = goal ? formatGoalTime(goal.achievedMinutes) : "—"
  const target = hasGoal && goal.targetMinutes !== null ? formatGoalTime(goal.targetMinutes) : null
  const remaining =
    hasGoal && goal.remainingMinutes !== null ? formatGoalTime(goal.remainingMinutes) : "—"
  const percentage = hasGoal ? (goal.percentage ?? 0) : 0
  const done =
    hasGoal && goal.remainingMinutes !== null && goal.remainingMinutes <= 0 && goal.achievedMinutes > 0
  let goalStatusText = `Faltam ${remaining} para atingir a meta`
  if (unknown) {
    goalStatusText = loading
      ? "Carregando sua meta…"
      : "Não foi possível carregar sua meta agora."
  } else if (!hasGoal) goalStatusText = "Meta semanal não definida"
  else if (done) goalStatusText = "Meta semanal atingida!"

  return (
    <section className="rounded-lg border bg-card p-3.5 space-y-3">
      <div className="flex items-center justify-between">
        <span className="type-label flex items-center gap-1.5">
          <Target className="h-4 w-4 text-primary" /> Meta de Estudo
        </span>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
            done
              ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
              : "bg-primary/10 text-primary border border-primary/20"
          }`}
        >
          {hasGoal ? `${percentage.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : "—"}
        </span>
      </div>

      <div className="flex items-baseline justify-between">
        <div>
          <p className="text-2xl sm:text-3xl font-semibold text-foreground leading-none tabular-nums">
            {achieved}
            {target && (
              <span className="text-xs text-muted-foreground font-semibold ml-1">/ {target}</span>
            )}
          </p>
          <p className="text-xs text-muted-foreground font-medium mt-1">
            {goalStatusText}
          </p>
        </div>
      </div>

      {unknown ? (
        <div aria-hidden className="h-2 w-full rounded-full bg-muted" />
      ) : (
        <ProgressBar value={percentage} ariaLabel="Progresso da meta semanal de estudo" />
      )}
    </section>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   WIDGET: CONSTÂNCIA / DIAS SEGUIDOS
──────────────────────────────────────────────────────────────────────────────*/
function ConsistencyCard({
  personal,
  loading,
  failed,
}: {
  personal: RankingPersonalContext | null
  loading: boolean
  failed: boolean
}) {
  const streak = personal?.streak
  // Sem dado ainda (carregando/falha), sequência não é 0: é "—".
  const unknown = !personal && (loading || failed)
  const days = streak?.consecutiveDays ?? 0
  let consistencyText = days > 0 ? "Estudando consecutivamente" : "Estude hoje para começar"
  let consistencyTitle: string | undefined = consistencyText
  if (unknown) {
    consistencyText = loading ? "Carregando sua constância…" : "Não foi possível carregar agora"
    consistencyTitle = undefined
  }

  return (
    <section className="rounded-lg border bg-card p-3.5 space-y-3">
      <span className="type-label flex items-center gap-1.5">
        <Flame className="h-4 w-4 text-amber-500" /> Fogo da Constância
      </span>

      <div className="flex items-center gap-3.5">
        <div className="w-12 h-12 rounded-lg bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-500 shrink-0">
          <Flame aria-hidden className="h-6 w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-2xl sm:text-3xl font-semibold text-foreground leading-none tabular-nums">
            {unknown ? (
              "—"
            ) : (
              <>
                {days}{" "}
                <span className="text-sm font-semibold text-muted-foreground">
                  {days === 1 ? "dia" : "dias"}
                </span>
              </>
            )}
          </p>
          <p
            className="text-xs font-semibold text-muted-foreground mt-1 truncate"
            title={consistencyTitle}
          >
            {consistencyText}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between p-2.5 rounded-lg bg-muted/30 border text-xs font-semibold text-muted-foreground">
        <span>Melhor sequência:</span>
        <span className="text-foreground font-semibold tabular-nums">
          {unknown ? "—" : pluralize(streak?.longestDays ?? 0, "dia", "dias")}
        </span>
      </div>
    </section>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────
   WIDGET: VENCEDORES DAS SEMANAS ANTERIORES
──────────────────────────────────────────────────────────────────────────────*/
interface WeekData {
  offset: number
  rangeLabel: string
  podium: RankingStudent[]
  list: RankingStudent[]
}

function WeeklyWinnersCard({
  onSelectStudent,
}: {
  onSelectStudent?: (student: RankingStudent) => void
} = {}) {
  const [weeks, setWeeks] = useState<Record<number, WeekData>>({})
  const [navOffset, setNavOffset] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadWeek = async (offset: number) => {
    setLoading(true)
    setError(null)
    try {
      const res = await getGlobalRankingAction("this_week", -offset)
      if (res?.error) {
        setError(RANKING_WINNERS_ERROR_MESSAGE)
        return
      }
      const ranking = (res?.data as GlobalRankingData | undefined)?.rankingTempo ?? []
      setWeeks((prev) => ({
        ...prev,
        [offset]: {
          offset,
          rangeLabel: formatWeekRange(-offset),
          podium: ranking.slice(0, 3),
          list: ranking.slice(3, 7),
        },
      }))
    } catch {
      setError(RANKING_WINNERS_ERROR_MESSAGE)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function initWeek() {
      try {
        const res = await getGlobalRankingAction("this_week", -1)
        if (cancelled) return
        if (res?.error) {
          setError(RANKING_WINNERS_ERROR_MESSAGE)
          return
        }
        const ranking = (res?.data as GlobalRankingData | undefined)?.rankingTempo ?? []
        setWeeks({
          1: {
            offset: 1,
            rangeLabel: formatWeekRange(-1),
            podium: ranking.slice(0, 3),
            list: ranking.slice(3, 7),
          },
        })
      } catch {
        if (!cancelled) setError(RANKING_WINNERS_ERROR_MESSAGE)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    initWeek()

    return () => {
      cancelled = true
    }
  }, [])

  const current = weeks[navOffset]
  const showRight = navOffset > 1

  const goOlder = () => {
    const next = navOffset + 1
    setNavOffset(next)
    if (!weeks[next]) loadWeek(next)
  }

  const goNewer = () => {
    if (navOffset <= 1) return
    setNavOffset(navOffset - 1)
  }

  return (
    <section className="rounded-lg border bg-card p-3 space-y-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="type-label flex min-w-0 items-center gap-1.5">
          <Crown className="h-4 w-4 shrink-0 text-amber-500" /> Histórico de Campeões
        </span>

        {/* Navegação entre semanas */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={goOlder}
            disabled={loading}
            aria-label="Semana anterior"
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40 transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-[11px] font-semibold text-muted-foreground px-1">
            {current?.rangeLabel ?? "—"}
          </span>
          <button
            onClick={goNewer}
            disabled={!showRight || loading}
            aria-label="Semana mais recente"
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40 transition-colors"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {loading && !current && (
        <div className="space-y-2" aria-busy="true" role="status">
          <span className="sr-only">Carregando campeões das semanas anteriores…</span>
          <div className="skeleton h-[60px] rounded-lg" />
          <div className="skeleton h-10 rounded-lg" />
          <div className="skeleton h-10 rounded-lg" />
        </div>
      )}

      {!loading && error && !current && (
        <p className="text-xs text-muted-foreground italic py-2 text-center">{error}</p>
      )}

      {current && current.podium.length > 0 && (
        <div className="space-y-1.5">
          {/* Campeão da Semana passada */}
          {(() => {
            const champion = current.podium[0]
            if (!champion) return null
            const isChampion = champion.rank === 1
            return (
              <div
                role="button"
                tabIndex={0}
                aria-label={`Ver perfil de estudos de ${cleanStudentName(champion.name)}`}
                onClick={() => onSelectStudent?.(champion)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    onSelectStudent?.(champion)
                  }
                }}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border cursor-pointer group transition-all focus:outline-none focus:ring-2 ${
                  isChampion
                    ? "bg-amber-500/10 border-amber-500/25 hover:bg-amber-500/20 focus:ring-amber-500"
                    : "bg-muted/20 border-border hover:bg-muted/40 focus:ring-primary"
                }`}
              >
                <div className="relative shrink-0">
                  <Avatar
                    student={champion}
                    sizeClass={`h-10 w-10 text-xs border ${
                      isChampion ? "border-amber-400" : "border-border"
                    }`}
                    imgSize={80}
                  />
                  {isChampion && (
                    <Crown className="absolute -top-2 -right-1 h-3.5 w-3.5 text-amber-500 fill-amber-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <span
                    className={`block truncate text-[11px] font-bold uppercase leading-tight tracking-wide ${
                      isChampion
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-muted-foreground"
                    }`}
                  >
                    {isChampion ? "1º Lugar da Semana" : `${champion.rank}º Lugar da Semana`}
                  </span>
                  <p className="truncate text-sm font-semibold leading-tight text-foreground transition-colors group-hover:text-amber-600" title={cleanStudentName(champion.name)}>
                    {cleanStudentName(champion.name)}
                  </p>
                </div>
                <span
                  className={`shrink-0 whitespace-nowrap text-xs font-medium leading-tight tabular-nums ${
                    isChampion
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-muted-foreground"
                  }`}
                >
                  {formatRankingHoursLabel(champion.hours)}
                </span>
              </div>
            )
          })()}

          {/* 2º e 3º lugares */}
          {current.podium.slice(1, 3).map((student) => (
            <div
              key={student.id || student.rank}
              role="button"
              tabIndex={0}
              aria-label={`Ver perfil de estudos de ${cleanStudentName(student.name)}`}
              onClick={() => onSelectStudent?.(student)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onSelectStudent?.(student)
                }
              }}
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-muted/20 cursor-pointer group hover:bg-muted/40 transition-all focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="w-6 shrink-0 text-center text-[11px] font-bold uppercase leading-tight tracking-wide text-muted-foreground">{student.rank}º</span>
                <span className="min-w-0 truncate text-sm font-semibold leading-tight text-foreground transition-colors group-hover:text-primary" title={cleanStudentName(student.name)}>
                  {cleanStudentName(student.name)}
                </span>
              </div>
              <span className="shrink-0 whitespace-nowrap text-xs font-medium leading-tight text-muted-foreground tabular-nums">{formatRankingHoursLabel(student.hours)}</span>
            </div>
          ))}
          {/* Fase 3E: a lista (4º em diante) já era buscada e guardada,
              mas nunca renderizada — o card mostrava só o pódio. Agora
              todos os itens buscados da semana aparecem. */}
          {current.list.map((student) => (
            <div
              key={student.id || student.rank}
              role="button"
              tabIndex={0}
              aria-label={`Ver perfil de estudos de ${cleanStudentName(student.name)}`}
              onClick={() => onSelectStudent?.(student)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onSelectStudent?.(student)
                }
              }}
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-muted/20 cursor-pointer group hover:bg-muted/40 transition-all focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="w-6 shrink-0 text-center text-[11px] font-bold uppercase leading-tight tracking-wide text-muted-foreground">{student.rank}º</span>
                <span className="min-w-0 truncate text-sm font-semibold leading-tight text-foreground transition-colors group-hover:text-primary" title={cleanStudentName(student.name)}>
                  {cleanStudentName(student.name)}
                </span>
              </div>
              <span className="shrink-0 whitespace-nowrap text-xs font-medium leading-tight text-muted-foreground tabular-nums">{formatRankingHoursLabel(student.hours)}</span>
            </div>
          ))}
        </div>
      )}

      {current && current.podium.length === 0 && (
        <div className="py-4 text-center text-xs text-muted-foreground">
          Sem registros de campeões para {current.rangeLabel}.
        </div>
      )}
    </section>
  )
}

function ordinalLabelFor(rank: number): string {
  if (rank === 1) return "1º lugar (Líder)"
  if (rank === 2) return "2º lugar (Vice-líder)"
  return "3º lugar (Pódio)"
}

/* ─────────────────────────────────────────────────────────────────────────────
   SKELETON / ERRO
──────────────────────────────────────────────────────────────────────────────*/
function RankingSkeleton() {
  // Espelha o layout real: barra de filtros, faixa de métricas dividida,
  // duelo (2 cartões), pódio e lista + widgets.
  return (
    <div className="space-y-3.5" aria-busy="true" role="status">
      <span className="sr-only">Carregando ranking…</span>
      <div className="flex flex-col gap-2.5 border-b border-border pb-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="skeleton h-8 w-40 rounded-md" />
          <div className="skeleton h-4 w-44 rounded-md" />
        </div>
        <div className="skeleton h-8 w-72 max-w-full rounded-md" />
      </div>
      <div className="grid grid-cols-2 overflow-hidden rounded-lg border bg-card [&>*]:border-border max-lg:[&>*:nth-child(even)]:border-l max-lg:[&>*:nth-child(n+3)]:border-t lg:grid-cols-4 lg:divide-x lg:divide-border">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="space-y-1.5 px-4 py-3">
            <div className="skeleton h-3 w-24 rounded-md" />
            <div className="skeleton h-6 w-16 rounded-md" />
            <div className="skeleton h-3 w-28 rounded-md" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="skeleton h-44 rounded-lg" />
        <div className="skeleton h-44 rounded-lg" />
      </div>
      <div className="space-y-3">
        <div className="skeleton h-4 w-24 rounded-md" />
        <div className="skeleton h-56 rounded-lg" />
      </div>
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-12">
        <div className="skeleton h-96 rounded-lg lg:col-span-8" />
        <div className="space-y-3 lg:col-span-4">
          <div className="skeleton h-36 rounded-lg" />
          <div className="skeleton h-36 rounded-lg" />
          <div className="skeleton h-48 rounded-lg" />
        </div>
      </div>
    </div>
  )
}

function RankingErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-5 text-center space-y-3 animate-fade-in">
      <div className="w-16 h-16 rounded-lg bg-destructive/10 flex items-center justify-center text-destructive">
        <AlertCircle className="h-8 w-8" />
      </div>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold text-foreground">Não foi possível carregar o ranking</h2>
        <p className="text-xs text-muted-foreground max-w-sm mx-auto">{message}</p>
      </div>
      <button
        onClick={onRetry}
        className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors shadow-sm ${FOCUS_RING}`}
      >
        <RotateCw className="h-4 w-4" /> Tentar novamente
      </button>
    </div>
  )
}
