"use client"

// Fase 4D (qualidade): widgets de tempo/desempenho extraídos de
// dashboard-widget-catalog.tsx sem mudar comportamento nem visual. O catálogo
// re-exporta estes widgets e mantém o registro master.

import * as React from "react"

import { useRouter } from "next/navigation"

import { cn } from "@/lib/utils"
import { formatDurationMinutes } from "@/lib/format-duration"
import { pluralize, pluralWord } from "@/lib/plural"
import {
  dailyBars,
  formatPercentPtBr,
  lastSevenDaysActivity,
  percentOrDash,
} from "@/features/dashboard/lib/widget-display"
import type { PerformancePeriod } from "@/domain/dashboard/dashboard.types"
import { DayDetailModal } from "@/features/dashboard/components/day-detail-modal"
import {
  goalBarWidthPercent,
  goalPercentUncapped,
} from "@/features/planejamento/lib/fase3a-numeros-honestos"

import type { DashboardWidgetProps } from "./dashboard-widget-shared"

// Home compacta (22/12/2026, pedido do Renderson: "passar o olho e ver
// tudo"; 2ª passada 24/12/2026): SÓ na home o cartão usa p-2.5 (10px;
// token geral p-4/16px), cabeçalho de widget min-h-6 + pb-1 (28px),
// métrica de destaque text-[17px] leading-5, respiros space-y-1, células
// de métrica py-1.5 e barras h-1. Pisos: conteúdo >=12px, metadado
// >=11px, alvo de toque >=40px abaixo de md (botões de cabeçalho
// encolhem só no desktop; max-md mantém 40px).
// ─────────────────────────────────────────────────────────────────────────────
// 1. WIDGET: Tempo de Estudo
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetTempoEstudo({ snapshot, colSpan }: DashboardWidgetProps) {
  // Fase I.8: o histórico de estudo alimenta dailyMinutes/weeklyMinutes. Se a
  // leitura falhou, `dataIssues.history` distingue isso de "0 minutos hoje" —
  // sem essa flag, uma falha de leitura mostrava um "0min" indistinguível de
  // um dia real sem estudo.
  const historyUnavailable = snapshot?.dataIssues?.history === true
  const weeklyMins =
    snapshot?.analytics?.stats?.weeklyMinutes ?? snapshot?.stats?.weeklyMinutes ?? 0
  const dailyMins = snapshot?.analytics?.stats?.dailyMinutes ?? snapshot?.stats?.dailyMinutes ?? 0
  const dailyDisplay = historyUnavailable ? "—" : formatDurationMinutes(dailyMins)
  const weeklyDisplay = historyUnavailable ? "—" : formatDurationMinutes(weeklyMins)
  const weeklyHours = snapshot?.user?.weekly_study_hours
  const targetMins = weeklyHours ? weeklyHours * 60 : null

  // Fase 3a item 2: regra única da home — percentual da meta sem teto
  // (igual Questões/Metas); só a barra satura em 100%.
  const pct = historyUnavailable ? null : goalPercentUncapped(weeklyMins, targetMins)

  if (colSpan === 1) {
    return (
      <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
        <div className="flex min-h-6 items-center justify-between border-b pb-1">
          <span className="text-[13px] font-semibold text-foreground">
            Tempo de estudo
          </span>
          <span className="text-[11px] font-medium text-muted-foreground tabular-nums" title="Percentual da meta semanal, sem teto (a barra para em 100%)">
            {pct === null ? "—" : `${formatPercentPtBr(pct)} da meta`}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 my-auto">
          <div>
            <span className="type-label block mb-0.5">Hoje</span>
            <span className="metric-value text-sm text-foreground">
              {dailyDisplay}
            </span>
          </div>
          <div className="text-right">
            <span className="type-label block mb-0.5">
              Semana
            </span>
            <span className="metric-value text-sm text-foreground">
              {weeklyDisplay}
            </span>
          </div>
        </div>
        <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
          <div
            className="bg-primary h-full rounded-full transition-all duration-500"
            style={{ width: `${goalBarWidthPercent(pct)}%` }}
          />
        </div>
      </div>
    )
  }

  if (colSpan === 2) {
    return (
      <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
        <div className="flex min-h-6 items-center justify-between border-b pb-1">
          <span className="text-[13px] font-semibold text-foreground">
            Tempo de estudo semanal
          </span>
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {pct === null ? "—" : `${formatPercentPtBr(pct)} da meta (sem teto)`}
          </span>
        </div>
        <div className="grid grid-cols-2 divide-x divide-border border-y border-border my-auto">
          <div className="px-2 py-1.5">
            <span className="type-label block">
              Hoje
            </span>
            <span className="metric-value text-[15px] leading-5 text-foreground">
              {dailyDisplay}
            </span>
          </div>
          <div className="px-2 py-1.5">
            <span className="type-label block">
              Esta Semana
            </span>
            <span className="metric-value text-[15px] leading-5 text-foreground">
              {weeklyDisplay}
            </span>
          </div>
        </div>
        <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
          <div
            className="bg-primary h-full rounded-full transition-all duration-500"
            style={{ width: `${goalBarWidthPercent(pct)}%` }}
          />
        </div>
      </div>
    )
  }

  // Large (colSpan === 3)
  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Painel geral de tempo de estudo
        </span>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          Meta Semanal: {targetMins === null ? "Não definida" : formatDurationMinutes(targetMins)}
        </span>
      </div>
      <div className="grid grid-cols-1 divide-y divide-border border-y border-border">
        <div className="px-2.5 py-1.5">
          <span className="type-label block">
            Hoje
          </span>
          <span className="metric-value text-[17px] leading-5 text-foreground">
            {dailyDisplay}
          </span>
        </div>
        <div className="px-2.5 py-1.5">
          <span className="type-label block">
            Esta Semana
          </span>
          <span className="metric-value text-[17px] leading-5 text-foreground">
            {weeklyDisplay}
          </span>
        </div>
        <div className="px-2.5 py-1.5">
          <span className="type-label block">
            Progresso da meta semanal (sem teto)
          </span>
          <span className="metric-value text-[17px] leading-5 text-foreground">{percentOrDash(pct)}</span>
        </div>
      </div>

      <div className="mt-2 pt-2 border-t">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            Distribuição diária
          </span>
          <div className="flex gap-1.5">
            {/* Fase H: rótulo = dia real de cada ponto (últimos 7 dias corridos). */}
            {dailyBars(snapshot?.analytics?.evolution).map((bar) => (
              <div key={bar.key} className="flex flex-col items-center gap-1">
                <div
                  className="w-2 bg-muted rounded-full h-8 relative flex items-end"
                  title={`${bar.key}: ${formatDurationMinutes(bar.minutes)}`}
                >
                  <div
                    className="bg-primary w-full rounded-full transition-all"
                    style={{ height: `${bar.heightPct}%` }}
                  />
                </div>
                <span className="text-[11px] font-semibold text-muted-foreground">{bar.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. WIDGET: Desempenho Geral com Seletor de Período
// ─────────────────────────────────────────────────────────────────────────────

const PERFORMANCE_PERIOD_OPTIONS: { key: PerformancePeriod; label: string }[] = [
  { key: "HOJE", label: "Hoje" },
  { key: "SEMANA", label: "Semana" },
  { key: "MES", label: "Mês" },
  { key: "ANO", label: "Ano" },
  { key: "TOTAL", label: "Total" },
]

function PerformancePeriodSelector({
  value,
  onChange,
  className,
}: {
  value: PerformancePeriod
  onChange: (period: PerformancePeriod) => void
  className?: string
}) {
  return (
    // G2.21: o período escolhido só era indicado pela cor; agora o leitor de
    // tela ouve "pressionado" (mesmo padrão do seletor de período de Simulados).
    <div
      role="group"
      aria-label="Período do desempenho"
      className={cn(
        "inline-flex items-center p-0.5 bg-muted rounded-md text-xs font-medium",
        className,
      )}
    >
      {PERFORMANCE_PERIOD_OPTIONS.map((opt) => {
        const isActive = value === opt.key
        return (
          <button
            key={opt.key}
            type="button"
            aria-pressed={isActive}
            onClick={(e) => {
              e.stopPropagation()
              onChange(opt.key)
            }}
            className={cn(
              "px-1.5 py-0.5 max-md:min-h-10 rounded-[5px] transition-colors duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isActive
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function WidgetDesempenho({ snapshot, colSpan }: DashboardWidgetProps) {
  const [selectedPeriod, setSelectedPeriod] = React.useState<PerformancePeriod>("SEMANA")

  // Fase I.9: totalQuestions/correctQuestions/wrongQuestions/accuracyPercentage
  // (em qualquer período) vêm de rawHistory + question_attempts combinados. Se
  // qualquer uma das duas leituras falhou, esses números são um "0" fabricado,
  // não um desempenho real — inclusive o ranking de matérias por tempo (que
  // vem só de rawHistory).
  const desempenhoUnavailable =
    snapshot?.dataIssues?.history === true || snapshot?.dataIssues?.attempts === true

  // Obter dados do período selecionado
  const defaultPeriodData = {
    totalQuestions: snapshot?.stats?.totalQuestions ?? 0,
    correctQuestions: snapshot?.stats?.correctQuestions ?? 0,
    wrongQuestions: snapshot?.stats?.wrongQuestions ?? 0,
    accuracyPercentage: snapshot?.stats?.accuracyPercentage ?? null,
  }

  const periodStats =
    snapshot?.stats?.performanceByPeriod?.[selectedPeriod] ?? defaultPeriodData

  const accuracy = periodStats.accuracyPercentage
  const total = periodStats.totalQuestions
  const correct = periodStats.correctQuestions
  const wrong = periodStats.wrongQuestions
  // Fase H: sem questões no período não existe acurácia — "—", não "0%".
  // Fase I.9: leitura indisponível também é "—", nunca um número calculado.
  const accuracyText = desempenhoUnavailable ? "—" : percentOrDash(accuracy, total > 0)
  const totalDisplay = desempenhoUnavailable ? "—" : total
  const correctDisplay = desempenhoUnavailable ? "—" : correct
  const wrongDisplay = desempenhoUnavailable ? "—" : wrong
  const disciplineRanking = desempenhoUnavailable ? [] : snapshot?.analytics?.rankings?.disciplines || []
  const periodLabel =
    PERFORMANCE_PERIOD_OPTIONS.find((o) => o.key === selectedPeriod)?.label || "Semana"

  if (colSpan === 1) {
    return (
      <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
        <div className="flex min-h-6 items-center justify-between border-b pb-1">
          <span className="text-[13px] font-semibold text-foreground">
            Desempenho
          </span>
          <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
            {accuracyText}
          </span>
        </div>

        {/* Seletor de Período Compacto */}
        <div className="flex justify-center w-full">
          <PerformancePeriodSelector
            value={selectedPeriod}
            onChange={setSelectedPeriod}
            className="w-full justify-between"
          />
        </div>

        <div className="flex items-center justify-between gap-2 my-auto">
          <div className="metric-value text-[17px] leading-5 text-foreground">
            {accuracyText}
          </div>
          <div className="text-right text-xs text-muted-foreground font-medium leading-tight">
            <div>
              <strong className="text-emerald-700 dark:text-emerald-400 font-semibold tabular-nums">{correctDisplay}</strong> {pluralWord(typeof correctDisplay === "number" ? correctDisplay : 0, "acerto", "acertos")}
            </div>
            <div>
              <strong className="text-rose-600 dark:text-rose-400 font-semibold tabular-nums">{wrongDisplay}</strong> {pluralWord(typeof wrongDisplay === "number" ? wrongDisplay : 0, "erro", "erros")}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs font-semibold text-muted-foreground border-t pt-1">
          <span>Total ({periodLabel})</span>
          <span className="tabular-nums text-foreground font-semibold">{totalDisplay} {pluralWord(typeof totalDisplay === "number" ? totalDisplay : 0, "questão", "questões")}</span>
        </div>
      </div>
    )
  }

  if (colSpan === 2) {
    return (
      <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
        <div className="flex min-h-6 flex-wrap items-center justify-between gap-1 border-b pb-1">
          <span className="text-[13px] font-semibold text-foreground">
            Desempenho geral
          </span>
          {/* G2.22: em 320 px o seletor + "75% Acurácia" não cabiam na mesma linha e a
              palavra estourava o card. Agora o par quebra para a linha de baixo,
              inteiro (sem cortar o valor nem o rótulo). */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <PerformancePeriodSelector
              value={selectedPeriod}
              onChange={setSelectedPeriod}
            />
            <span
              data-testid="desempenho-acuracia"
              className="whitespace-nowrap text-xs font-medium text-muted-foreground tabular-nums"
            >
              {accuracyText} Acurácia
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 my-auto">
          <div className="flex items-center gap-2">
            <span className="metric-value text-[17px] leading-5 text-foreground">{accuracyText}</span>
            <div className="text-xs text-muted-foreground font-medium">
              <div>
                <strong className="text-emerald-700 dark:text-emerald-400">{correctDisplay}</strong> {pluralWord(typeof correctDisplay === "number" ? correctDisplay : 0, "acerto", "acertos")}
              </div>
              <div>
                <strong className="text-rose-600 dark:text-rose-400">{wrongDisplay}</strong> {pluralWord(typeof wrongDisplay === "number" ? wrongDisplay : 0, "erro", "erros")}
              </div>
            </div>
          </div>
          <div className="text-right text-xs font-semibold text-muted-foreground">
            Total ({periodLabel}):{" "}
            <span className="tabular-nums text-foreground font-semibold">{totalDisplay}</span>
          </div>
        </div>
        <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
          <div
            className="bg-primary h-full rounded-full transition-all duration-500"
            style={{ width: `${desempenhoUnavailable ? 0 : (accuracy ?? 0)}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-1 border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Desempenho & taxa de acerto
        </span>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <PerformancePeriodSelector
            value={selectedPeriod}
            onChange={setSelectedPeriod}
          />
          <span className="whitespace-nowrap text-xs font-medium text-muted-foreground tabular-nums">
            Aproveitamento: {accuracyText}
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 border-y border-border [&>*]:border-border [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t">
        <div className="px-2.5 py-1.5 text-center">
          <span className="type-label block">
            Total ({periodLabel})
          </span>
          <span className="metric-value text-base leading-5 tabular-nums text-foreground">{totalDisplay}</span>
        </div>
        <div className="px-2.5 py-1.5 text-center">
          <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold block">Acertos</span>
          <span className="text-base leading-5 font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">{correctDisplay}</span>
        </div>
        <div className="px-2.5 py-1.5 text-center">
          <span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold block">Erros</span>
          <span className="text-base leading-5 font-semibold text-rose-600 dark:text-rose-400 tabular-nums">{wrongDisplay}</span>
        </div>
        <div className="px-2.5 py-1.5 text-center">
          <span className="type-label block">Precisão</span>
          <span className="metric-value text-base leading-5 tabular-nums text-foreground">{accuracyText}</span>
        </div>
      </div>

      {/* Fase H: a lista antiga dizia "Melhores desempenhos por matéria" e
          mostrava sempre "0%" (lia campos que o ranking não tem). O ranking é
          por TEMPO de estudo no histórico, então é isso que ela mostra. */}
      {disciplineRanking.length > 0 && (
        <div className="mt-2 space-y-1">
          <span className="text-xs font-medium text-muted-foreground">
            Matérias mais estudadas (tempo total)
          </span>
          <div className="grid grid-cols-1 gap-1">
            {disciplineRanking.slice(0, 4).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between px-2 py-1 rounded-lg bg-muted/20 text-xs font-semibold"
              >
                <span className="truncate pr-2" title={item.name}>{item.name}</span>
                <span className="text-foreground tabular-nums">
                  {formatDurationMinutes(item.value)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. WIDGET: Progresso no Edital
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetProgressoEdital({ snapshot, colSpan }: DashboardWidgetProps) {
  const router = useRouter()
  // Fase I.8: cobertura do edital vem de `getUserDisciplines` — se a leitura
  // falhou, "0%"/"0 matérias" pareceria um edital vazio, quando na verdade
  // não sabemos o real progresso.
  const disciplinesUnavailable = snapshot?.dataIssues?.disciplines === true
  const completed = snapshot?.stats?.completedTopics ?? 0
  // O percentual é cobertura de TÓPICOS do concurso ativo; o denominador
  // tem de ser o total de tópicos, não o de disciplinas (antes exibia
  // "0 / 1 matéria" ao lado de 50%, misturando as duas contagens).
  const total = completed + (snapshot?.stats?.pendingTopics ?? 0)
  // A1: sem tópicos cadastrados não há base — "—", nunca 0%.
  const progress = total > 0 ? (snapshot?.stats?.editalProgress ?? null) : null
  const progressBadge =
    disciplinesUnavailable || progress === null ? "—" : formatPercentPtBr(progress)
  const progressBadgeLong =
    disciplinesUnavailable || progress === null
      ? "—"
      : `${formatPercentPtBr(progress)} Concluído`
  const completedLabel = disciplinesUnavailable ? "—" : String(completed)
  const totalLabel = disciplinesUnavailable ? "—" : String(total)
  const progressBarPct = disciplinesUnavailable ? 0 : (progress ?? 0)

  if (colSpan === 1) {
    return (
      <div
        className="p-2.5 flex flex-col justify-between h-full space-y-1 cursor-pointer hover:bg-muted/10 transition-colors"
        onClick={() => router.push("/edital")}
      >
        <div className="flex min-h-6 items-center justify-between border-b pb-1">
          <span className="text-[13px] font-semibold text-foreground">
            Progresso no edital
          </span>
          <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
            {progressBadge}
          </span>
        </div>
        <div className="my-auto flex items-baseline justify-between">
          <span className="metric-value text-[17px] leading-5 text-foreground">
            {completedLabel} <span className="text-xs text-muted-foreground font-semibold">/ {totalLabel}</span>
          </span>
          <span className="text-[11px] text-muted-foreground font-semibold">{pluralWord(total, "tópico", "tópicos")}</span>
        </div>
        <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
          <div
            className="bg-primary h-full rounded-full transition-all duration-500"
            style={{ width: `${progressBarPct}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <div
      className="p-2.5 flex flex-col justify-between h-full space-y-1 cursor-pointer hover:bg-muted/10 transition-colors"
      onClick={() => router.push("/edital")}
    >
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Progresso no edital
        </span>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {progressBadgeLong}
        </span>
      </div>
      <div className="space-y-1 my-auto">
        <div className="flex justify-between text-xs font-semibold text-muted-foreground">
          <span>Cobertura do conteúdo</span>
          <span className="text-foreground tabular-nums font-semibold">
            {completedLabel} / {totalLabel} {pluralWord(total, "tópico", "tópicos")}
          </span>
        </div>
        <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
          <div
            className="bg-primary h-full rounded-full transition-all duration-500"
            style={{ width: `${progressBarPct}%` }}
          />
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. WIDGET: Constância nos Estudos
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetConstancia({ snapshot, colSpan }: DashboardWidgetProps) {
  // Fase A4 (toque): tocar num dia do registro diário abre o detalhe do dia
  // (antes o valor só existia no title/hover dos quadradinhos).
  const [detailDate, setDetailDate] = React.useState("")
  const [detailOpen, setDetailOpen] = React.useState(false)
  const openDay = (date?: string) => {
    if (!date) return
    setDetailDate(date)
    setDetailOpen(true)
  }
  // Fase I.8: streak/heatmap vêm do histórico de estudo — se a leitura
  // falhou, mostrar "—" em vez de "0 dias seguidos" (uma sequência quebrada
  // que nunca aconteceu).
  const historyUnavailable = snapshot?.dataIssues?.history === true
  const streak =
    snapshot?.analytics?.stats?.consecutiveStreak ?? snapshot?.stats?.consecutiveStreak ?? 0
  const longest =
    snapshot?.analytics?.stats?.longestStreak ?? snapshot?.stats?.longestStreak ?? streak
  const heatmap = historyUnavailable ? [] : snapshot?.analytics?.heatmap || []
  const streakBadge = historyUnavailable ? "—" : `${streak}d`
  const streakBig = historyUnavailable ? "—" : String(streak)
  const recordeBadge = historyUnavailable ? "—" : `${longest}d`
  const streakConsecutiveLabel = historyUnavailable
    ? "—"
    : `${pluralize(streak, "dia", "dias")} ${pluralWord(streak, "consecutivo", "consecutivos")}`
  const longestLabel = historyUnavailable ? "—" : pluralize(longest, "dia", "dias")

  if (colSpan === 1) {
    return (
      <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
        <div className="flex min-h-6 items-center justify-between border-b pb-1">
          <span className="text-[13px] font-semibold text-foreground">
            Constância
          </span>
          <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
            {streakBadge}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 my-auto">
          <div>
            <span className="metric-value text-[17px] leading-5 text-foreground">
              {streakBig}
            </span>{" "}
            <span className="text-xs text-muted-foreground font-semibold">{pluralWord(streak, "dia seguido", "dias seguidos")}</span>
          </div>
          <div className="text-right text-[11px] text-muted-foreground font-semibold leading-tight">
            Recorde: <span className="text-foreground font-semibold tabular-nums">{recordeBadge}</span>
          </div>
        </div>
        <div className="flex items-center justify-between gap-1 pt-1 border-t border-border/50">
          <span className="text-xs font-medium text-muted-foreground">
            Registro diário
          </span>
          <div className="flex items-center gap-1">
            {/* Fase H: verde só nos dias com estudo (antes `idx < streak`
                pintava os dias mais antigos da fileira). */}
            {lastSevenDaysActivity(heatmap).map((day, idx) => {
              const studied = day.studied
              const label = day?.date
                ? `${day.date.split("-").reverse().join("/")}: ${studied ? `${day.minutes} min de estudo` : "sem estudo"}`
                : "Dia sem registro"
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => openDay(day?.date)}
                  aria-label={label}
                  title={label}
                  className="flex h-7 w-5 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:h-5"
                >
                  <span
                    aria-hidden
                    className={`w-2.5 h-2.5 rounded-xs transition-all ${
                      studied ? "bg-primary" : "bg-muted-foreground/20"
                    }`}
                  />
                </button>
              )
            })}
          </div>
        </div>
        <DayDetailModal open={detailOpen} onOpenChange={setDetailOpen} date={detailDate} />
      </div>
    )
  }

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Constância e sequência ativa
        </span>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {streakConsecutiveLabel}
        </span>
      </div>
      <div className="flex items-center justify-between my-auto">
        <div>
          <span className="metric-value text-[17px] leading-5 text-foreground">{streakBig}</span>{" "}
          <span className="text-xs text-muted-foreground font-semibold">{pluralWord(streak, "dia seguido", "dias seguidos")}</span>
        </div>
        <div className="text-right text-xs text-muted-foreground font-semibold">
          Maior sequência: <span className="text-foreground font-semibold tabular-nums">{longestLabel}</span>
        </div>
      </div>

      {heatmap.length > 0 && (
        <div className="pt-1 border-t">
          <div className="text-xs font-medium text-muted-foreground mb-1">
            Registro diário
          </div>
          <div className="flex flex-wrap gap-0.5">
            {heatmap
              .slice(-14)
              .map((day: { date?: string; minutes?: number; count?: number }, idx: number) => {
                const studied = (day.minutes ?? 0) > 0 || (day.count ?? 0) > 0
                const label = day.date
                  ? `${day.date.split("-").reverse().join("/")}: ${studied ? `${day.minutes ?? 0} min de estudo` : "sem estudo"}`
                  : "Dia sem registro"
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => openDay(day.date)}
                    aria-label={label}
                    title={label}
                    className="flex h-8 w-8 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:h-6 sm:w-6"
                  >
                    <span
                      aria-hidden
                      className={`w-3.5 h-3.5 rounded-md transition-all ${
                        studied ? "bg-primary" : "bg-muted-foreground/20"
                      }`}
                    />
                  </button>
                )
              })}
          </div>
        </div>
      )}
      <DayDetailModal open={detailOpen} onOpenChange={setDetailOpen} date={detailDate} />
    </div>
  )
}
