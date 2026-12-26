"use client"

// Fase 4D (qualidade): widget de calendário (e o wrapper do ciclo) extraídos
// de dashboard-widget-catalog.tsx sem mudar comportamento nem visual. O
// catálogo re-exporta estes widgets e mantém o registro master.

import * as React from "react"

import { ChevronLeft, ChevronRight } from "lucide-react"

import { formatDurationMinutes } from "@/lib/format-duration"
import { pluralWord } from "@/lib/plural"
import { formatPercentPtBr } from "@/features/dashboard/lib/widget-display"
import { ManualStudyTimeModal } from "@/features/dashboard/components/manual-study-time-modal"
import { DayDetailModal } from "@/features/dashboard/components/day-detail-modal"
import { goalPercentUncapped } from "@/features/planejamento/lib/fase3a-numeros-honestos"
import { useCachedServerAction } from "@/hooks/use-cached-server-action"
import { IntelligentCycleWidget } from "@/features/study-cycle/components/intelligent-cycle-widget"

import {
  INTENSITY_LEVELS,
  MONTH_NAMES,
  calendarDayTextClass,
  getIntensityClass,
  intensityTextClass,
  type DashboardWidgetProps,
} from "./dashboard-widget-shared"

// ─────────────────────────────────────────────────────────────────────────────
// 16. WIDGET: Calendário
// ─────────────────────────────────────────────────────────────────────────────

export function WidgetCalendario({ snapshot, colSpan }: DashboardWidgetProps) {
  const [currentDate, setCurrentDate] = React.useState(new Date())
  const [detailOpen, setDetailOpen] = React.useState(false)
  const [selectedDate, setSelectedDate] = React.useState("")
  const [manualModalOpen, setManualModalOpen] = React.useState(false)
  const [manualDate, setManualDate] = React.useState("")

  const daysInMonth = new Date(
    currentDate.getFullYear(),
    currentDate.getMonth() + 1,
    0,
  ).getDate()
  const firstDayOfMonth = new Date(
    currentDate.getFullYear(),
    currentDate.getMonth(),
    1,
  ).getDay()

  const year = currentDate.getFullYear()
  const month = currentDate.getMonth() + 1
  const paddedMonth = String(month).padStart(2, "0")
  const today = new Date()
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
  const isCurrentMonth =
    today.getFullYear() === year && today.getMonth() + 1 === month

  const dailyTargetMinutes = snapshot?.user?.weekly_study_hours
    ? Math.round((snapshot.user.weekly_study_hours * 60) / 7)
    : null

  const fetchCalendarData = React.useCallback(async () => {
    const { getMonthlyDailyTotalsAction, getMonthlyStatsAction } = await import(
      "@/application/study-history/study-history.actions"
    )
    const [totalsRes, statsRes] = await Promise.all([
      getMonthlyDailyTotalsAction(year, month),
      getMonthlyStatsAction(year, month),
    ])
    return {
      dailyTotals: totalsRes.data ?? [],
      monthlyStats: statsRes.data ?? null,
    }
  }, [year, month])

  const { data: calendarData, refresh: refreshCalendar } = useCachedServerAction(
    `monthlyCalendar:${year}:${month}`,
    fetchCalendarData,
    5 * 60 * 1000,
  )

  const dailyTotals = calendarData?.dailyTotals ?? []
  const monthlyStats = calendarData?.monthlyStats ?? null

  const changeMonth = (delta: number) => {
    setCurrentDate(new Date(year, currentDate.getMonth() + delta, 1))
  }

  const getMinutesForDay = (day: number) => {
    const dateKey = `${year}-${paddedMonth}-${String(day).padStart(2, "0")}`
    return dailyTotals.find((d) => d.date === dateKey)?.minutes ?? 0
  }

  const handleDayClick = (day: number) => {
    const dateKey = `${year}-${paddedMonth}-${String(day).padStart(2, "0")}`
    const mins = getMinutesForDay(day)
    if (mins > 0) {
      setSelectedDate(dateKey)
      setDetailOpen(true)
    } else {
      setManualDate(dateKey)
      setManualModalOpen(true)
    }
  }

  const monthName = MONTH_NAMES[currentDate.getMonth()] ?? ""
  const weekDays = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"]
  // Home compacta: célula era h-12 (48px) porque dia + tempo + % empilhavam
  // com respiro. Agora o conteúdo é enxuto (leading-none, p-0.5): no cartão
  // largo (M/G) tempo e % dividem a mesma linha a partir de sm e a célula
  // cai para 36px só a partir de md; abaixo de md (toque) fica em 40px,
  // que é o piso de toque — nenhum alvo abaixo de 40px no mobile.
  const isWideCalendar = colSpan >= 2
  const cellHeightClass = isWideCalendar ? "h-10 md:h-9" : "h-10"

  return (
    <div className="p-2.5 flex flex-col h-auto">
      {/* Cabeçalho — mesmo padrão dos demais widgets do dashboard */}
      <div className="flex min-h-6 items-center justify-between border-b pb-1 mb-1">
        <span className="text-[13px] font-semibold text-foreground">
          {monthName.charAt(0).toUpperCase() + monthName.slice(1)} {year}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => changeMonth(-1)}
            className="inline-flex h-6 w-6 items-center justify-center hover:bg-muted rounded-md cursor-pointer transition-colors max-md:h-10 max-md:w-10"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-3 h-3 text-muted-foreground" />
          </button>
          <button
            onClick={() => changeMonth(1)}
            className="inline-flex h-6 w-6 items-center justify-center hover:bg-muted rounded-md cursor-pointer transition-colors max-md:h-10 max-md:w-10"
            aria-label="Próximo mês"
          >
            <ChevronRight className="w-3 h-3 text-muted-foreground" />
          </button>
        </div>
      </div>

      {/* Stats do mês — linha única compacta */}
      {monthlyStats && monthlyStats.totalMinutes > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 mb-1.5 text-xs text-muted-foreground font-semibold">
          <span>
            Total <strong className="text-foreground tabular-nums font-semibold">{formatDurationMinutes(monthlyStats.totalMinutes)}</strong>
          </span>
          <span className="text-muted-foreground/40">•</span>
          <span>
            Média <strong className="text-foreground tabular-nums font-semibold">{formatDurationMinutes(monthlyStats.averageMinutes)}</strong>/dia
          </span>
          <span className="text-muted-foreground/40">•</span>
          <span>
            <strong className="text-foreground tabular-nums font-semibold">{monthlyStats.daysStudied}</strong> {pluralWord(monthlyStats.daysStudied, "dia", "dias")}
          </span>
        </div>
      )}

      {/* Grid do calendário */}
      <div className="grid grid-cols-7 gap-x-0.5 gap-y-px text-center">
        {/* Cabeçalho dos dias da semana */}
        {weekDays.map((d, i) => (
          <div key={i} className="text-[11px] leading-none font-medium text-muted-foreground">
            {d}
          </div>
        ))}

        {/* Dias vazios */}
        {Array.from({ length: firstDayOfMonth }).map((_, i) => (
          <div key={`empty-${i}`} className={cellHeightClass} aria-hidden />
        ))}

        {/* Dias do mês */}
        {Array.from({ length: daysInMonth }).map((_, i) => {
          const day = i + 1
          const dateKey = `${year}-${paddedMonth}-${String(day).padStart(2, "0")}`
          const isToday = isCurrentMonth && dateKey === todayStr
          const mins = getMinutesForDay(day)
          const intensityClass = getIntensityClass(mins)
          // Fase 3a item 2: percentual da meta diária sem teto, igual
          // aos demais widgets da home.
          const goalPct =
            mins > 0 ? goalPercentUncapped(mins, dailyTargetMinutes) : null

          return (
            <button
              key={i}
              onClick={() => handleDayClick(day)}
              aria-label={`${day} de ${monthName} de ${year}${isToday ? ", hoje" : ""}${mins > 0 ? `, tempo estudado: ${formatDurationMinutes(mins)}` : ", sem estudo registrado. Toque para registrar estudo"}`}
              className={`relative rounded-md font-medium flex flex-col items-center justify-center gap-0
                ${cellHeightClass} p-0.5
                cursor-pointer transition-all duration-150
                hover:brightness-105
                focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary
                ${intensityClass}
                ${isToday ? "ring-2 ring-primary ring-offset-1 ring-offset-card" : ""}
              `}
              title={`${day}/${paddedMonth}/${year}${mins > 0 ? ` — tempo estudado: ${formatDurationMinutes(mins)}` : " — Clique para registrar estudo"}`}
            >
              {/* Dia */}
              <span
                // G2.22: "hoje" com estudo usa a cor do dia estudado (text-primary
                // sobre o verde do calor ficava em 2,5:1 no tema escuro); o
                // anel continua marcando o dia de hoje.
                className={`font-semibold text-xs leading-none ${calendarDayTextClass(mins, isToday)}`}
              >
                {day}
              </span>

              {/* Tempo + percentual da meta: mesma linha no cartão largo
                  (sm+), empilhados no estreito/celular. */}
              {mins > 0 && (
                <span
                  className={`flex flex-col items-center text-[11px] leading-none tabular-nums ${isWideCalendar ? "sm:flex-row sm:gap-1" : ""} ${intensityTextClass(mins)}`}
                >
                  <span className="font-medium">{formatDurationMinutes(mins)}</span>
                  {goalPct !== null && (
                    <span className="font-semibold">
                      {isWideCalendar && <span aria-hidden className="max-sm:hidden">· </span>}
                      {formatPercentPtBr(goalPct)}
                    </span>
                  )}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Legenda do heatmap */}
      <div className="flex items-center justify-center gap-1 mt-1 pt-1 border-t border-border/50">
        <span className="text-[11px] text-muted-foreground mr-0.5">Menos</span>
        {INTENSITY_LEVELS.map((cls, i) => (
          <div
            key={i}
            className={`w-2.5 h-2.5 rounded-xs ${cls}`}
          />
        ))}
        <span className="text-[11px] text-muted-foreground ml-0.5">Mais</span>
      </div>

      {/* Modal de detalhes do dia */}
      <DayDetailModal
        open={detailOpen}
        onOpenChange={setDetailOpen}
        date={selectedDate}
      />

      {/* Modal de registro manual (para dias sem estudo) */}
      <ManualStudyTimeModal
        open={manualModalOpen}
        onOpenChange={setManualModalOpen}
        dateStr={manualDate}
        onSaved={refreshCalendar}
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 18. WIDGET: Ciclo de Estudo
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetCicloEstudoWrapper(_props: DashboardWidgetProps) {
  return <IntelligentCycleWidget embedded={true} />
}
