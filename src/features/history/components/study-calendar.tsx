"use client"

import { useMemo, useState } from "react"

import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  RotateCcw,
  SquarePen,
  Timer,
  Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { disciplineColorHex } from "@/domain/disciplines/discipline-colors"
import type { StudyHistory } from "@/domain/study-history/study-history.types"
import { originDisplayName } from "@/features/importacao/lib/origin"
import { getDayInSaoPaulo } from "@/lib/sao-paulo"
import { formatDuration, formatDurationMinutes } from "@/lib/format-duration"
import { pluralize, pluralWord } from "@/lib/plural"

type HistorySession = StudyHistory & {
  disciplines?: { id?: string; name?: string; color_hex?: string | null } | null
}

interface StudyCalendarProps {
  sessions: HistorySession[]
  currentYear: number
  currentMonth: number
  onNavigate: (year: number, month: number) => void
  onEditSession: (session: HistorySession) => void
  onDeleteSession: (sessionId: string) => void
  isLoading?: boolean
  /**
   * G2.24 — a leitura do mês FALHOU. Diferente de "mês sem estudos": no lugar da
   * grade aparece um aviso com "Tentar novamente"; a navegação entre meses segue
   * disponível e o mês escolhido é mantido.
   */
  hasError?: boolean
  onRetry?: () => void
  /** Há filtros ativos: a mensagem de vazio diz isso em vez de "nenhum estudo no mês". */
  filtered?: boolean
}

/** Duração real da sessão em SEGUNDOS (unidade real do banco). */
function sessionRealSeconds(s: HistorySession): number {
  const imported = Number(s.metadata?.["imported_seconds"] || 0)
  if (imported > 0) return imported
  return (Number(s.duration_minutes) || 0) * 60
}

function getIntensityClass(minutes: number) {
  if (minutes === 0) return "bg-card hover:bg-muted/40"
  if (minutes <= 60)
    return "bg-[#dcfce7]/70 hover:bg-[#dcfce7] text-emerald-950 dark:bg-emerald-950/40 dark:hover:bg-emerald-950/60 dark:text-emerald-100"
  if (minutes <= 180)
    return "bg-[#bbf7d0]/80 hover:bg-[#bbf7d0] text-emerald-950 dark:bg-emerald-900/50 dark:hover:bg-emerald-900/70 dark:text-emerald-100"
  if (minutes <= 300)
    return "bg-[#86efac]/80 hover:bg-[#86efac] text-emerald-950 dark:bg-emerald-800/60 dark:hover:bg-emerald-800/80 dark:text-emerald-50"
  return "bg-[#4ade80]/80 hover:bg-[#4ade80] text-emerald-950 dark:bg-emerald-700/70 dark:hover:bg-emerald-700/90 dark:text-white"
}

const MONTH_NAMES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
]

const WEEK_DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]

export function StudyCalendar({
  sessions,
  currentYear,
  currentMonth,
  onNavigate,
  onEditSession,
  onDeleteSession,
  isLoading,
  hasError = false,
  onRetry,
  filtered = false,
}: StudyCalendarProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  // Calcular dias do mês
  const { days, blanksBefore } = useMemo(() => {
    const firstDay = new Date(currentYear, currentMonth - 1, 1).getDay()
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate()

    return {
      days: Array.from({ length: daysInMonth }, (_, i) => i + 1),
      blanksBefore: Array.from({ length: firstDay }, (_, i) => i),
    }
  }, [currentYear, currentMonth])

  // Agrupar sessões por dia
  const sessionsByDay = useMemo(() => {
    const map = new Map<string, HistorySession[]>()
    sessions.forEach((session) => {
      const dayStr = getDayInSaoPaulo(session.started_at)
      if (!dayStr) return
      const list = map.get(dayStr) ?? []
      list.push(session)
      map.set(dayStr, list)
    })
    return map
  }, [sessions])

  const handlePrev = () => {
    if (currentMonth === 1) onNavigate(currentYear - 1, 12)
    else onNavigate(currentYear, currentMonth - 1)
  }

  const handleNext = () => {
    if (currentMonth === 12) onNavigate(currentYear + 1, 1)
    else onNavigate(currentYear, currentMonth + 1)
  }

  const handleToday = () => {
    const today = new Date()
    onNavigate(today.getFullYear(), today.getMonth() + 1)
  }

  const todayStr = getDayInSaoPaulo(new Date().toISOString())

  const selectedDaySessions = selectedDate ? sessionsByDay.get(selectedDate) || [] : []

  // Metrics for selected day
  const dayTotalMinutes = selectedDaySessions.reduce((acc, s) => acc + (s.duration_minutes || 0), 0)
  const dayTotalQuestions = selectedDaySessions.reduce(
    (acc, s) => acc + Number(s.metadata?.["questions_answered"] || 0),
    0,
  )
  const dayTotalCorrect = selectedDaySessions.reduce(
    (acc, s) => acc + Number(s.metadata?.["questions_correct"] || 0),
    0,
  )

  return (
    <div className="space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2.5">
        <Button
          variant="outline"
          size="sm"
          onClick={handlePrev}
          aria-label="Mês anterior"
          className="gap-1 h-9 font-semibold text-xs shadow-xs max-md:min-h-10"
          disabled={isLoading}
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden sm:inline">Anterior</span>
        </Button>

        <div className="text-center">
          <h2 className="text-base font-semibold text-foreground sm:text-xl">
            {MONTH_NAMES[currentMonth - 1]} de {currentYear}
          </h2>
          {isLoading && (
            <span className="text-[11px] text-muted-foreground" role="status">
              Carregando…
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleToday}
            className="h-9 font-semibold text-xs shadow-xs max-md:min-h-10"
            disabled={isLoading}
          >
            Hoje
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleNext}
            aria-label="Próximo mês"
            className="gap-1 h-9 font-semibold text-xs shadow-xs max-md:min-h-10"
            disabled={isLoading}
          >
            <span className="hidden sm:inline">Próximo</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {hasError && (
        // G2.24: role="alert" → anunciado pelo leitor de tela assim que aparece.
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-destructive/40 bg-card px-4 py-6 text-center"
        >
          <AlertTriangle aria-hidden className="h-5 w-5 text-destructive" />
          <h3 className="text-sm font-semibold text-foreground">
            Não foi possível carregar {MONTH_NAMES[currentMonth - 1]} de {currentYear}
          </h3>
          <p className="max-w-md text-[13px] text-muted-foreground">
            A leitura dos seus registros falhou. Isso não significa que você não estudou neste mês: nada foi
            perdido. Tente novamente ou escolha outro mês.
          </p>
          {onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry} disabled={isLoading} className="mt-1 gap-1.5">
              <RotateCcw aria-hidden className="h-3.5 w-3.5" />
              Tentar novamente
            </Button>
          )}
        </div>
      )}

      {!hasError && !isLoading && sessions.length === 0 && (
        <p role="status" className="rounded-lg border bg-card px-4 py-3 text-center text-[13px] text-muted-foreground">
          {filtered
            ? `Nenhum estudo de ${MONTH_NAMES[currentMonth - 1]} de ${currentYear} com os filtros selecionados.`
            : `Nenhum estudo registrado em ${MONTH_NAMES[currentMonth - 1]} de ${currentYear}.`}
        </p>
      )}

      {/* Grid */}
      {!hasError && (
      <div className="overflow-hidden rounded-lg border bg-card">
        {/* Days of week */}
        <div className="grid grid-cols-7 border-b bg-muted/30">
          {WEEK_DAYS.map((day) => (
            <div key={day} className="py-1.5 text-center text-xs font-semibold text-muted-foreground">
              {day}
            </div>
          ))}
        </div>

        {/* Calendar cells */}
        <div className="grid grid-cols-7 auto-rows-fr">
          {blanksBefore.map((b) => (
            <div
              key={`blank-${b}`}
              className="min-h-14 border-r border-b bg-muted/5 p-1.5 last:border-r-0 sm:min-h-[104px] sm:p-2"
            />
          ))}

          {days.map((day) => {
            const paddedDay = String(day).padStart(2, "0")
            const paddedMonth = String(currentMonth).padStart(2, "0")
            const dayStr = `${currentYear}-${paddedMonth}-${paddedDay}`
            const daySessions = sessionsByDay.get(dayStr) || []
            const isToday = dayStr === todayStr

            const totalMinutes = daySessions.reduce((acc, s) => acc + (s.duration_minutes || 0), 0)
            const totalQuestions = daySessions.reduce(
              (acc, s) => acc + Number(s.metadata?.["questions_answered"] || 0),
              0,
            )
            const totalCorrect = daySessions.reduce(
              (acc, s) => acc + Number(s.metadata?.["questions_correct"] || 0),
              0,
            )

            // Fase 3D: carregando, nenhum dia afirma "nenhum estudo" nem
            // mostra dado (a lista pode ser do mês anterior em memória).
            const hasData = !isLoading && daySessions.length > 0
            const intensityClass = getIntensityClass(hasData ? totalMinutes : 0)
            const dayColors = Array.from(
              new Set(
                daySessions.map((s) =>
                  disciplineColorHex(s.discipline_id || "", s.disciplines?.color_hex ?? null),
                ),
              ),
            ).slice(0, 4)
            let dayStatus = "Nenhum estudo."
            if (isLoading) dayStatus = "Carregando…"
            else if (hasData)
              dayStatus = `${formatDurationMinutes(totalMinutes)} ${pluralWord(Math.round(totalMinutes), "estudado", "estudados")} em ${pluralize(daySessions.length, "sessão", "sessões")}.`

            return (
              <button
                key={dayStr}
                onClick={() => hasData && setSelectedDate(dayStr)}
                disabled={!hasData}
                className={`
                  min-h-14 sm:min-h-[104px] flex flex-col items-start justify-start p-1.5 sm:p-2.5 border-r border-b last:border-r-0 
                  transition-all relative text-left w-full focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary
                  ${intensityClass}
                  ${isToday ? "ring-2 ring-inset ring-primary z-10" : ""}
                  ${!hasData ? "cursor-default opacity-85" : "cursor-pointer"}
                `}
                aria-label={`${day} de ${MONTH_NAMES[currentMonth - 1]} de ${currentYear}. ${dayStatus}`}
              >
                <div className="flex items-center justify-between w-full mb-1">
                  <span
                    className={`text-xs sm:text-sm font-semibold tabular-nums ${isToday ? "text-primary" : "text-foreground/80"}`}
                  >
                    {day}
                  </span>
                </div>

                {hasData && (
                  <div className="mt-auto w-full space-y-1">
                    <div className="flex flex-wrap items-center gap-1">
                      {dayColors.map((c) => (
                        <span
                          key={c}
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                    <div className="hidden text-[11px] font-semibold text-foreground sm:flex sm:items-center sm:gap-1 sm:truncate">
                      <BookOpen className="h-3 w-3 shrink-0" /> {daySessions.length} Ativ.
                    </div>
                    <div className="flex items-center gap-1 truncate text-[11px] font-semibold tabular-nums text-foreground">
                      <Timer className="hidden h-3 w-3 shrink-0 sm:block" /> {formatDurationMinutes(totalMinutes)}
                    </div>
                    {totalQuestions > 0 && (
                      <div className="hidden text-[11px] font-semibold text-foreground/80 sm:flex sm:items-center sm:gap-1 sm:truncate">
                        <FileText className="h-3 w-3 shrink-0" /> {totalQuestions} qst{" "}
                        {totalCorrect > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400">
                            ({totalCorrect} <Check className="h-2.5 w-2.5" />)
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </div>
      )}

      {/* Modal de Detalhes do Dia */}
      <Dialog open={!!selectedDate} onOpenChange={(open) => !open && setSelectedDate(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">
              Estudos do dia {selectedDate ? selectedDate.split("-").reverse().join("/") : ""}
            </DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 shrink-0">
            <div className="bg-muted/30 rounded-lg p-3 text-center border">
              <div className="type-label">
                Tempo Total
              </div>
              <div className="text-lg font-semibold">{formatDurationMinutes(dayTotalMinutes)}</div>
            </div>
            <div className="bg-muted/30 rounded-lg p-3 text-center border">
              <div className="type-label">Sessões</div>
              <div className="text-lg font-semibold">{selectedDaySessions.length}</div>
            </div>
            <div className="bg-muted/30 rounded-lg p-3 text-center border">
              <div className="type-label">Questões</div>
              <div className="text-lg font-semibold">{dayTotalQuestions}</div>
            </div>
            <div className="bg-muted/30 rounded-lg p-3 text-center border">
              <div className="type-label">Acertos</div>
              {/* Sem questões no dia, acertos não tem base: "—", não 0. */}
              <div className="text-lg font-semibold text-emerald-700 dark:text-emerald-400">
                {dayTotalQuestions > 0 ? dayTotalCorrect : "—"}
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 pr-2 custom-scrollbar">
            {selectedDaySessions.map((session) => {
              const color = disciplineColorHex(
                session.discipline_id || "",
                session.disciplines?.color_hex ?? null,
              )
              return (
                <div
                  key={session.id}
                  className="flex rounded-lg border bg-card p-4 flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className="w-1.5 h-10 rounded-full shrink-0 mt-0.5"
                      style={{ backgroundColor: color }}
                    />
                    <div className="space-y-0.5 min-w-0">
                      <h4
                        className="font-semibold text-xs text-foreground truncate"
                        title={session.disciplines?.name || "Estudo Livre"}
                      >
                        {session.disciplines?.name || "Estudo Livre"}
                      </h4>
                      {session.origin_source && (
                        <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                          Importado ·{" "}
                          {originDisplayName(session.origin_source, session.origin_source_name)}
                        </span>
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        {session.study_type || "Geral"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                    <span className="text-xs tabular-nums font-semibold">
                      {formatDuration(sessionRealSeconds(session))}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                        aria-label="Editar sessão"
                        onClick={() => {
                          setSelectedDate(null)
                          onEditSession(session)
                        }}
                      >
                        <SquarePen className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-rose-500"
                        aria-label="Excluir sessão"
                        onClick={() => {
                          onDeleteSession(session.id)
                          if (selectedDaySessions.length === 1) {
                            setSelectedDate(null)
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
