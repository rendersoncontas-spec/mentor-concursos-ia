"use client"

// Meta do dia inteligente (Foco de hoje) — cartão compacto e GENÉRICO:
// vale para qualquer usuário e qualquer concurso. Escopo, matérias, ciclo,
// plano, revisões e tempo vêm dos dados do próprio aluno; nenhum texto ou
// padrão aqui assume um concurso ou uma banca específica.
//
// Fontes: snapshot do dashboard (ciclo/plano de hoje/escopo/estudado hoje),
// revisões vencidas (getReviewsOverviewAction) e preferências de
// planejamento (descanso/plantão). Tempo disponível configurável persiste em
// profiles.preferences via saveDailyGoalAvailableMinutesAction (sem
// migração). Carregando/erro nunca viram zero: mostram "—"/indisponível.

import * as React from "react"

import Link from "next/link"
import { useRouter } from "next/navigation"

import { Coffee, RotateCcw, Target } from "lucide-react"
import { toast } from "sonner"

import { saveDailyGoalAvailableMinutesAction } from "@/application/dashboard/goals.action"
import { alignHistoryToBlocks } from "@/application/dashboard/dashboard-identity"
import { getReviewsOverviewAction } from "@/application/review-engine/review.actions"
import {
  getRecentStudyHistoryAction,
  type RecentHistoryEntry,
} from "@/application/study-analytics/study-analytics.actions"
import {
  buildDailyGoalSuggestion,
  deriveDailyGoalAvailableMinutes,
  shouldShowDailyGoalCard,
  type DailyGoalBlockInput,
} from "@/domain/dashboard/daily-goal"
import type { DashboardSnapshot } from "@/domain/dashboard/dashboard.types"
import {
  LEGACY_PLAN_LABEL,
  saoPauloTodayKey,
} from "@/features/planejamento/lib/fase3a-numeros-honestos"
import {
  isShiftDayForDate,
  isShiftDayForScale,
} from "@/features/planejamento/lib/planning-form"
import { syncPlanningPreferencesFromServer } from "@/features/planejamento/lib/planning-prefs-sync"
import { STUDY_SESSION_SAVED_EVENT } from "@/features/study-session/lib/study-session-events"
import { useCachedServerAction } from "@/hooks/use-cached-server-action"
import { formatPlanMinutes } from "@/lib/format-duration"
import { pluralize } from "@/lib/plural"
import { cn } from "@/lib/utils"

const AVAILABLE_OPTIONS = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360]
const EMPTY_TODAY_PLAN: DashboardSnapshot["todayPlanItems"] = []
const EMPTY_CYCLE_BLOCKS: NonNullable<DashboardSnapshot["cycleBlocks"]> = []

const SOURCE_LABEL: Record<string, string> = {
  configurado: "tempo configurado por você",
  "meta-semanal": "sugerido pela sua meta semanal — ajuste quando quiser",
  "plano-hoje": "sugerido pelo seu plano de hoje — ajuste quando quiser",
  sugerido: "valor sugerido — ajuste quando quiser",
}

interface DailyGoalCardProps {
  snapshot: DashboardSnapshot
}

function saoPauloDateKey(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso))
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

export function DailyGoalCard({ snapshot }: DailyGoalCardProps) {
  const router = useRouter()
  const [configuredMinutes, setConfiguredMinutes] = React.useState<number | null>(
    snapshot?.user?.daily_goal_available_minutes ?? null,
  )
  const [seenConfigured, setSeenConfigured] = React.useState(
    snapshot?.user?.daily_goal_available_minutes ?? null,
  )
  if (seenConfigured !== (snapshot?.user?.daily_goal_available_minutes ?? null)) {
    setSeenConfigured(snapshot?.user?.daily_goal_available_minutes ?? null)
    setConfiguredMinutes(snapshot?.user?.daily_goal_available_minutes ?? null)
  }
  const [saving, setSaving] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [overdueReviews, setOverdueReviews] = React.useState<number | null>(null)
  const [restKind, setRestKind] = React.useState<"descanso" | "plantao" | null>(null)
  const [restUnknown, setRestUnknown] = React.useState(false)

  const { data: history } = useCachedServerAction<RecentHistoryEntry[]>(
    "recentStudyHistory:14",
    () => getRecentStudyHistoryAction(14).then((res) => res.data ?? []),
    5 * 60 * 1000,
  )

  const load = React.useCallback(async () => {
    const [reviewsResult, prefsResult] = await Promise.allSettled([
      getReviewsOverviewAction(),
      syncPlanningPreferencesFromServer(),
    ])

    if (
      reviewsResult.status === "fulfilled" &&
      !reviewsResult.value.error &&
      reviewsResult.value.data?.counts
    ) {
      setOverdueReviews(reviewsResult.value.data.counts.overdue)
    } else {
      // Erro/contagem indisponível ≠ zero revisões.
      setOverdueReviews(null)
    }

    if (prefsResult.status === "fulfilled" && prefsResult.value) {
      const prefs = prefsResult.value
      setRestUnknown(false)
      // Preferência só sugerida (nunca configurada) não afirma descanso.
      if (prefs.source === "suggested") {
        setRestKind(null)
      } else {
        const todayKey = saoPauloTodayKey()
        const weekdayKeys = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"]
        const weekday = weekdayKeys[new Date(`${todayKey}T12:00:00Z`).getUTCDay()] ?? "seg"
        const dayNum = Number(todayKey.slice(8, 10))
        const isDuty =
          prefs.workScale !== "normal" &&
          (prefs.shiftAnchorDate
            ? isShiftDayForDate(todayKey, prefs.shiftAnchorDate, prefs.workScale)
            : isShiftDayForScale(dayNum, prefs.firstShiftDay, prefs.workScale))
        if (isDuty) setRestKind("plantao")
        else if (!prefs.studyDays.includes(weekday as (typeof prefs.studyDays)[number])) {
          setRestKind("descanso")
        } else setRestKind(null)
      }
    } else {
      setRestKind(null)
      setRestUnknown(true)
    }
    setLoading(false)
  }, [])

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  React.useEffect(() => {
    const handler = () => {
      void load()
      router.refresh()
    }
    window.addEventListener(STUDY_SESSION_SAVED_EVENT, handler)
    return () => window.removeEventListener(STUDY_SESSION_SAVED_EVENT, handler)
  }, [load, router])

  const todayPlanItems = snapshot?.todayPlanItems ?? EMPTY_TODAY_PLAN
  const cycleBlocks = snapshot?.cycleBlocks ?? EMPTY_CYCLE_BLOCKS
  const scheduledTodayMinutes = todayPlanItems.reduce(
    (acc, item) => acc + Math.max(0, item.duration_minutes || 0),
    0,
  )

  const available = deriveDailyGoalAvailableMinutes({
    configuredMinutes,
    weeklyStudyHours: snapshot?.user?.weekly_study_hours,
    weeklyStudyDaysGoal: snapshot?.user?.weekly_study_days_goal,
    plannedTodayMinutes: scheduledTodayMinutes,
  })

  const blocks = React.useMemo<DailyGoalBlockInput[]>(() => {
    const todayKey = saoPauloTodayKey()
    const allIds = [
      ...todayPlanItems.map((item) => item.discipline_id),
      ...cycleBlocks.map((block) => block.disciplineId),
    ]
    const aligned = alignHistoryToBlocks(history ?? [], allIds, snapshot?.disciplineIdentity)
    const studiedTodayByDiscipline = new Map<string, number>()
    for (const entry of aligned) {
      if (saoPauloDateKey(entry.date) !== todayKey) continue
      studiedTodayByDiscipline.set(
        entry.disciplineId,
        (studiedTodayByDiscipline.get(entry.disciplineId) ?? 0) + entry.minutes,
      )
    }

    const result: DailyGoalBlockInput[] = []
    const todayDisciplineIds = new Set<string>()
    const sortedToday = [...todayPlanItems].sort(
      (a, b) => (a.execution_order ?? 0) - (b.execution_order ?? 0),
    )
    sortedToday.forEach((item, index) => {
      todayDisciplineIds.add(item.discipline_id)
      if (item.block_status === "CONCLUIDO") return
      const studied = studiedTodayByDiscipline.get(item.discipline_id) ?? 0
      result.push({
        disciplineName: item.discipline?.name ?? "Matéria do plano",
        remainingMinutes: Math.max(0, (item.duration_minutes || 0) - studied),
        order: index,
        source: "plano",
      })
    })

    // Ciclo na ordem vigente: começa no bloco em andamento (ou no primeiro
    // pendente) e segue a sequência, sem repetir matéria já no plano de hoje.
    const sortedCycle = [...cycleBlocks].sort((a, b) => a.executionOrder - b.executionOrder)
    const startIndex = Math.max(
      0,
      sortedCycle.findIndex(
        (block) =>
          block.status === "EM_ANDAMENTO" ||
          (block.status !== "CONCLUIDO" &&
            block.durationMinutes - (block.studiedMinutes ?? 0) > 0),
      ),
    )
    const rotated = [...sortedCycle.slice(startIndex), ...sortedCycle.slice(0, startIndex)]
    rotated.forEach((block, index) => {
      if (block.status === "CONCLUIDO") return
      if (todayDisciplineIds.has(block.disciplineId)) return
      result.push({
        disciplineName: block.disciplineName,
        remainingMinutes: Math.max(0, block.durationMinutes - (block.studiedMinutes ?? 0)),
        order: 100 + index,
        source: "ciclo",
      })
    })
    return result
  }, [cycleBlocks, history, snapshot?.disciplineIdentity, todayPlanItems])

  const dataIssues = snapshot?.dataIssues
  const dataUnavailable = Boolean(
    dataIssues?.cycle || dataIssues?.todayPlan || dataIssues?.history || dataIssues?.profile,
  )
  const scopeLabel =
    snapshot?.planScope?.isLegacyPlan === true
      ? LEGACY_PLAN_LABEL
      : snapshot?.activeTarget?.exam_name ||
        snapshot?.activeTarget?.target_exam ||
        "seu plano atual"

  const hasPlan =
    cycleBlocks.length > 0 ||
    todayPlanItems.length > 0 ||
    (snapshot?.planScope !== null && snapshot?.planScope !== undefined)

  const suggestion = buildDailyGoalSuggestion({
    scopeLabel,
    availableMinutes: available.minutes,
    availableSource: available.source,
    studiedTodayMinutes: dataIssues?.history ? null : (snapshot?.stats?.dailyMinutes ?? 0),
    overdueReviews,
    blocks,
    hasPlan,
    scheduledTodayMinutes,
    restKind,
    dataUnavailable,
  })

  const handleAvailableChange = async (value: string) => {
    const minutes = Number(value)
    if (!Number.isInteger(minutes) || minutes <= 0) return
    const previous = configuredMinutes
    setConfiguredMinutes(minutes)
    setSaving(true)
    try {
      const result = await saveDailyGoalAvailableMinutesAction(minutes)
      if (!result.success) {
        setConfiguredMinutes(previous)
        toast.error(result.error || "Não foi possível salvar seu tempo de hoje.")
      }
    } catch {
      setConfiguredMinutes(previous)
      toast.error("Não foi possível salvar seu tempo de hoje.")
    } finally {
      setSaving(false)
    }
  }

  // Sem ciclo ou plano vigente o cartão nem aparece na home (sem cartão
  // vazio de 0 min). Se a leitura do ciclo/plano falhou, fica o estado
  // indisponível honesto em vez de sumir como se não houvesse plano.
  if (
    !shouldShowDailyGoalCard({
      hasPlan,
      planDataUnavailable: Boolean(dataIssues?.cycle || dataIssues?.todayPlan),
    })
  ) {
    return null
  }

  const options = AVAILABLE_OPTIONS.includes(available.minutes)
    ? AVAILABLE_OPTIONS
    : [...AVAILABLE_OPTIONS, available.minutes].sort((a, b) => a - b)
  const studied = suggestion.studiedTodayMinutes
  const progressPercent =
    studied !== null && suggestion.availableMinutes > 0
      ? Math.min(100, Math.round((studied / suggestion.availableMinutes) * 100))
      : 0
  const hasReviewAllocation = suggestion.allocations.some((item) => item.kind === "revisao")
  const isRest = suggestion.status === "descanso" || suggestion.status === "plantao"
  let summaryTitle = `Sugestão: ${formatPlanMinutes(suggestion.totalSuggestedMinutes)}`
  if (suggestion.status === "indisponivel") summaryTitle = "Sugestão indisponível"
  else if (suggestion.status === "plantao") summaryTitle = "Dia de plantão"
  else if (suggestion.status === "descanso") summaryTitle = "Dia de descanso"
  else if (suggestion.status === "cumprida") summaryTitle = "Meta cumprida"

  return (
    <div
      aria-label="Meta do dia"
      className="rounded-lg border border-border bg-card p-2.5 space-y-1.5 min-w-0"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        {isRest ? (
          <Coffee aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
        ) : (
          <Target aria-hidden className="w-4 h-4 shrink-0 text-primary" />
        )}
        <h3 className="text-sm font-semibold leading-4 text-foreground">Meta do dia</h3>
        <span className="text-xs tabular-nums text-muted-foreground break-words min-w-0">{scopeLabel}</span>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
          Tempo hoje
          <select
            aria-label="Tempo disponível hoje"
            className="h-10 md:h-8 rounded-md border border-border bg-background px-2 text-[13px] text-foreground max-md:min-h-10"
            value={available.minutes}
            disabled={saving}
            onChange={(event) => void handleAvailableChange(event.target.value)}
          >
            {options.map((minutes) => (
              <option key={minutes} value={minutes}>
                {formatPlanMinutes(minutes)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <div role="status" className="space-y-1.5">
          <p className="text-[13px] text-muted-foreground">Carregando sua meta de hoje…</p>
          <div className="h-1 rounded-full bg-muted animate-pulse" aria-hidden />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px] min-w-0">
            <span className="font-semibold tabular-nums text-foreground">{summaryTitle}</span>
            <span className="text-muted-foreground tabular-nums">
              {studied === null
                ? "estudado hoje: —"
                : `${formatPlanMinutes(studied)} de ${formatPlanMinutes(suggestion.availableMinutes)} estudados hoje`}
              {suggestion.remainingMinutes !== null &&
                suggestion.status === "sugerida" &&
                ` • faltam ${formatPlanMinutes(suggestion.remainingMinutes)}`}
            </span>
          </div>

          <div
            className="h-1 rounded-full bg-muted overflow-hidden"
            role="progressbar"
            aria-label="Progresso da meta do dia"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={studied === null ? undefined : progressPercent}
          >
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {suggestion.allocations.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 min-w-0">
              {suggestion.allocations.map((item, index) => (
                <li
                  key={`${item.kind}-${item.label}-${index}`}
                  className="flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-[13px] tabular-nums text-foreground break-words min-w-0"
                >
                  {item.kind === "revisao" && (
                    <RotateCcw aria-hidden className="w-3.5 h-3.5 shrink-0 text-primary" />
                  )}
                  <span className="break-words">
                    {item.label} · {formatPlanMinutes(item.minutes)}
                  </span>
                  {item.source && (
                    <span className="text-xs text-muted-foreground shrink-0">
                      {item.source === "plano" ? "plano de hoje" : "ciclo"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          <p className="text-[13px] leading-tight text-muted-foreground break-words">
            {suggestion.reason}
          </p>

          {(suggestion.warnings.length > 0 || restUnknown) && (
            <p className="text-xs leading-tight text-amber-700 dark:text-amber-400 break-words">
              {[
                ...suggestion.warnings,
                ...(restUnknown
                  ? ["Não foi possível confirmar descanso ou plantão agora."]
                  : []),
              ].join(" ")}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{SOURCE_LABEL[available.source]}</span>
            {overdueReviews !== null && overdueReviews > 0 && !isRest && (
              <span>
                {pluralize(overdueReviews, "revisão vencida", "revisões vencidas")} no total
              </span>
            )}
            {hasReviewAllocation && (
              <Link
                href="/dashboard/reviews"
                className={cn(
                  "font-semibold text-primary hover:underline",
                  "inline-flex items-center max-md:min-h-10",
                )}
              >
                Abrir revisões
              </Link>
            )}
            {suggestion.status === "sem-plano" && (
              <Link
                href="/planejamento"
                className="font-semibold text-primary hover:underline inline-flex items-center max-md:min-h-10"
              >
                Montar planejamento
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  )
}
