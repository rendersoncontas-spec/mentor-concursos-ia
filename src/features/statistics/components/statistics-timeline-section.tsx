"use client"

// Linha do tempo / Tempo de estudo / Tipo de estudo — gráficos por matéria
// no padrão que o Renderson mostrou do Aprovado, melhorados: legenda com
// horas e % clicável para filtrar, tooltip com valores exatos, total e
// médias rotulados pela conta que fazem, cor da matéria consistente entre
// barras e pizza (disciplineColorHex) e vazio honesto sem estudo.
// Desempenho já tem seções próprias nesta tela (Disciplinas/Questões) e
// não é duplicado aqui. Dados: as sessões já carregadas pela tela (janela
// inicial); período que alcança antes da janela pede o histórico completo
// sob demanda via ensureFullHistory, sem mudar nenhum número.

import { useMemo, useState } from "react"

import { ChevronLeft, ChevronRight } from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import {
  dateKeyOf,
  formatDurationRaw,
  type SessionRecord,
} from "@/application/study-analytics/engine/stats-engine"
import { disciplineColorHex } from "@/domain/disciplines/discipline-colors"
import {
  buildTimelineData,
  resolveTimelinePeriod,
  type TimelineDimension,
  type TimelineMode,
} from "@/features/statistics/lib/statistics-timeline"
import { pluralize } from "@/lib/plural"

import { EmptyState, SectionCard } from "./statistics-charts"

const TIMEZONE = "America/Sao_Paulo"

type TimelineTab = "timeline" | "pie" | "studyType"

const TABS: { id: TimelineTab; label: string }[] = [
  { id: "timeline", label: "Linha do tempo" },
  { id: "pie", label: "Tempo de estudo" },
  { id: "studyType", label: "Tipo de estudo" },
]

const MODES: { id: TimelineMode; label: string }[] = [
  { id: "week", label: "Semana" },
  { id: "month", label: "Mês" },
  { id: "year", label: "Ano" },
  { id: "total", label: "Total" },
  { id: "custom", label: "Customizar" },
]

interface TimelineSectionProps {
  /** Sessões com os filtros de disciplina/tipo da tela, sem o filtro de período. */
  sessions: SessionRecord[]
  disciplineNames: ReadonlyMap<string, string>
  weekStartDay: number
  now: Date
  /** Primeiro dia da janela inicial incompleta; null = histórico completo. */
  windowStartKey: string | null
  loadingFull: boolean
  ensureFullHistory: () => Promise<boolean>
}

function seriesColor(seriesId: string): string {
  if (seriesId === "__outros") return "#94a3b8"
  if (seriesId.startsWith("__sem")) return "#64748b"
  return disciplineColorHex(seriesId, null)
}

function formatShare(pct: number): string {
  return `${pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
}

interface TooltipEntry {
  name?: string
  value?: number | string
  color?: string
  payload?: { label?: string }
}

function TimelineTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean
  payload?: TooltipEntry[]
  label?: string
}) {
  if (!active || !payload || payload.length === 0) return null
  const entries = payload.filter((entry) => Number(entry.value) > 0)
  if (entries.length === 0) return null
  const total = entries.reduce((acc, entry) => acc + Number(entry.value), 0)
  return (
    <div className="rounded-md border border-border bg-card px-2.5 py-2 text-xs shadow-md">
      <p className="mb-1 font-semibold text-foreground">
        {label ?? entries[0]?.payload?.label ?? ""}
      </p>
      <ul className="space-y-0.5">
        {entries.map((entry) => (
          <li key={entry.name} className="flex items-center gap-1.5 tabular-nums">
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            <span className="text-muted-foreground">{entry.name}</span>
            <span className="ml-auto pl-3 font-semibold text-foreground">
              {formatDurationRaw(Number(entry.value))}
            </span>
          </li>
        ))}
      </ul>
      {entries.length > 1 && (
        <p className="mt-1 border-t border-border pt-1 text-right font-semibold tabular-nums text-foreground">
          Total {formatDurationRaw(total)}
        </p>
      )}
    </div>
  )
}

export function StatisticsTimelineSection({
  sessions,
  disciplineNames,
  weekStartDay,
  now,
  windowStartKey,
  loadingFull,
  ensureFullHistory,
}: TimelineSectionProps) {
  const [tab, setTab] = useState<TimelineTab>("timeline")
  const [mode, setMode] = useState<TimelineMode>("month")
  const [offset, setOffset] = useState(0)
  const [dimension, setDimension] = useState<Exclude<TimelineDimension, "studyType">>("discipline")
  const [topicDisciplineId, setTopicDisciplineId] = useState<string>("")
  const [customStart, setCustomStart] = useState("")
  const [customEnd, setCustomEnd] = useState("")
  const [hiddenSeries, setHiddenSeries] = useState<ReadonlySet<string>>(new Set())

  const sessionKeys = useMemo(() => {
    const keys: string[] = []
    for (const session of sessions) {
      const key = dateKeyOf(session.startedAt, TIMEZONE)
      if (key) keys.push(key)
    }
    return keys
  }, [sessions])

  const period = useMemo(
    () => resolveTimelinePeriod(mode, offset, now, weekStartDay, customStart, customEnd, sessionKeys),
    [mode, offset, now, weekStartDay, customStart, customEnd, sessionKeys],
  )

  const disciplineOptions = useMemo(() => {
    const byId = new Map<string, string>()
    for (const session of sessions) {
      if (session.disciplineId && !byId.has(session.disciplineId)) {
        byId.set(
          session.disciplineId,
          disciplineNames.get(session.disciplineId) ?? session.disciplineName ?? session.disciplineId,
        )
      }
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [sessions, disciplineNames])

  const effectiveTopicDisciplineId =
    topicDisciplineId || disciplineOptions[0]?.id || null

  const effectiveDimension: TimelineDimension = tab === "studyType" ? "studyType" : dimension

  const data = useMemo(
    () =>
      buildTimelineData(
        sessions,
        period,
        effectiveDimension,
        weekStartDay,
        disciplineNames,
        effectiveDimension === "topic" ? effectiveTopicDisciplineId : null,
      ),
    [sessions, period, effectiveDimension, weekStartDay, disciplineNames, effectiveTopicDisciplineId],
  )

  const visibleSeries = data.series.filter((series) => !hiddenSeries.has(series.id))
  const visibleTotal = visibleSeries.reduce((acc, series) => acc + series.minutes, 0)
  const filtered = hiddenSeries.size > 0 && visibleSeries.length < data.series.length
  const avgPerPeriodDay = period.periodDays > 0 ? visibleTotal / period.periodDays : 0
  const avgPerStudiedDay = data.studiedDays > 0 ? visibleTotal / data.studiedDays : 0

  const chartData = useMemo(
    () =>
      data.buckets.map((bucket) => {
        const row: Record<string, string | number> = { label: bucket.label }
        data.series.forEach((series, index) => {
          row[`s${index}`] = hiddenSeries.has(series.id) ? 0 : (bucket.values[series.id] ?? 0)
        })
        return row
      }),
    [data, hiddenSeries],
  )

  const pieData = visibleSeries.map((series) => ({
    name: series.name,
    value: series.minutes,
    fill: seriesColor(series.id),
  }))

  // Período que alcança antes da janela inicial precisa do histórico
  // completo antes de ser aplicado — senão o gráfico mostraria parcial.
  const applyPeriod = async (nextMode: TimelineMode, nextOffset: number, start: string, end: string) => {
    const nextPeriod = resolveTimelinePeriod(
      nextMode,
      nextOffset,
      now,
      weekStartDay,
      start,
      end,
      sessionKeys,
    )
    if (windowStartKey && nextPeriod.startKey < windowStartKey) {
      const ok = await ensureFullHistory()
      if (!ok) return
    }
    setMode(nextMode)
    setOffset(nextOffset)
    setCustomStart(start)
    setCustomEnd(end)
  }

  const toggleSeries = (seriesId: string) => {
    setHiddenSeries((previous) => {
      const next = new Set(previous)
      if (next.has(seriesId)) next.delete(seriesId)
      else next.add(seriesId)
      return next
    })
  }

  const dimensionLabels: Record<TimelineDimension, string> = {
    discipline: "matéria",
    topic: "conteúdo",
    studyType: "tipo de estudo",
  }
  const dimensionLabel = dimensionLabels[effectiveDimension]

  return (
    <SectionCard
      title="Gráficos por matéria"
      subtitle="Linha do tempo, tempo de estudo e tipo de estudo no período escolhido"
    >
      {/* Abas */}
      <div role="tablist" aria-label="Tipo de gráfico" className="flex flex-wrap gap-1">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium max-md:min-h-10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              tab === item.id
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Período + navegação */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <div
          role="group"
          aria-label="Período do gráfico"
          className="flex max-w-full items-center overflow-x-auto rounded-md bg-muted p-0.5"
        >
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={mode === item.id}
              disabled={loadingFull}
              onClick={() => void applyPeriod(item.id, 0, customStart, customEnd)}
              className={`whitespace-nowrap rounded-[5px] px-2.5 py-1 text-xs font-medium max-md:min-h-10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                mode === item.id
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {(mode === "week" || mode === "month" || mode === "year") && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Período anterior"
              disabled={loadingFull}
              onClick={() => void applyPeriod(mode, offset - 1, customStart, customEnd)}
              className="grid place-items-center rounded-md border border-input bg-card p-1 text-muted-foreground max-md:h-10 max-md:w-10 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft aria-hidden className="h-4 w-4" />
            </button>
            <span className="min-w-28 text-center text-xs font-semibold capitalize text-foreground">
              {period.label}
            </span>
            <button
              type="button"
              aria-label="Próximo período"
              disabled={loadingFull || offset >= 0}
              onClick={() => void applyPeriod(mode, offset + 1, customStart, customEnd)}
              className="grid place-items-center rounded-md border border-input bg-card p-1 text-muted-foreground max-md:h-10 max-md:w-10 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            >
              <ChevronRight aria-hidden className="h-4 w-4" />
            </button>
          </div>
        )}

        {(mode === "total" || mode === "custom") && (
          <span className="text-xs font-semibold capitalize text-foreground">{period.label}</span>
        )}

        {mode === "custom" && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={customStart}
              max={customEnd || undefined}
              aria-label="Data inicial do gráfico"
              onChange={(event) => void applyPeriod("custom", 0, event.target.value, customEnd)}
              className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground max-md:min-h-10"
            />
            <input
              type="date"
              value={customEnd}
              min={customStart || undefined}
              aria-label="Data final do gráfico"
              onChange={(event) => void applyPeriod("custom", 0, customStart, event.target.value)}
              className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground max-md:min-h-10"
            />
          </div>
        )}

        {tab !== "studyType" && (
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <div
              role="group"
              aria-label="Agrupar por"
              className="flex items-center rounded-md bg-muted p-0.5"
            >
              {(
                [
                  { id: "discipline", label: "Matérias" },
                  { id: "topic", label: "Conteúdos" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={dimension === item.id}
                  onClick={() => setDimension(item.id)}
                  className={`whitespace-nowrap rounded-[5px] px-2.5 py-1 text-xs font-medium max-md:min-h-10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    dimension === item.id
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {dimension === "topic" && disciplineOptions.length > 0 && (
              <select
                value={effectiveTopicDisciplineId ?? ""}
                onChange={(event) => setTopicDisciplineId(event.target.value)}
                aria-label="Matéria dos conteúdos"
                className="h-8 max-w-44 rounded-md border border-input bg-card px-2 text-xs text-foreground max-md:min-h-10"
              >
                {disciplineOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {loadingFull && (
        <p role="status" className="text-xs text-muted-foreground">
          Carregando histórico completo…
        </p>
      )}

      {data.totalMinutes === 0 ? (
        <EmptyState
          title="Sem estudo no período"
          message={`Nenhum tempo registrado em ${period.label}. Troque o período ou registre uma sessão.`}
        />
      ) : (
        <>
          <div
            role="img"
            aria-label={`Gráfico de ${tab === "timeline" ? "barras empilhadas" : "pizza"} por ${dimensionLabel}, ${period.label}: total ${formatDurationRaw(visibleTotal)}${filtered ? " (filtrado pela legenda)" : ""}`}
            className="h-52 w-full sm:h-72"
          >
            <ResponsiveContainer width="100%" height="100%">
              {tab === "timeline" ? (
                <BarChart data={chartData} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickLine={false}
                    axisLine={false}
                    interval="preserveStartEnd"
                    minTickGap={24}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    tickFormatter={(value: number) => formatDurationRaw(value)}
                  />
                  <Tooltip content={<TimelineTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  {data.series.map((series, index) => (
                    <Bar
                      key={series.id}
                      dataKey={`s${index}`}
                      name={series.name}
                      stackId="tempo"
                      fill={seriesColor(series.id)}
                      radius={index === data.series.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                    />
                  ))}
                </BarChart>
              ) : (
                <PieChart>
                  <Tooltip content={<TimelineTooltip />} />
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="45%"
                    outerRadius="80%"
                    paddingAngle={1}
                    stroke="hsl(var(--card))"
                  >
                    {pieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.fill} />
                    ))}
                  </Pie>
                </PieChart>
              )}
            </ResponsiveContainer>
          </div>

          {/* Legenda clicável: horas e % por série; clicar filtra o gráfico. */}
          <ul className="grid grid-cols-1 gap-1 min-[480px]:grid-cols-2 lg:grid-cols-3">
            {data.series.map((series) => {
              const hidden = hiddenSeries.has(series.id)
              return (
                <li key={series.id}>
                  <button
                    type="button"
                    aria-pressed={!hidden}
                    onClick={() => toggleSeries(series.id)}
                    title={hidden ? `Mostrar ${series.name}` : `Ocultar ${series.name}`}
                    className={`flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs max-md:min-h-10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${hidden ? "opacity-40" : "hover:bg-muted/60"}`}
                  >
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: seriesColor(series.id) }}
                    />
                    <span className="min-w-0 flex-1 truncate text-foreground">{series.name}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-foreground">
                      {formatDurationRaw(series.minutes)}
                    </span>
                    <span className="w-12 shrink-0 text-right tabular-nums text-muted-foreground">
                      {formatShare(series.sharePct)}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>

          <p className="border-t border-border pt-1.5 text-center leading-snug text-xs text-muted-foreground tabular-nums">
            Total do período{" "}
            <strong className="text-foreground">{formatDurationRaw(visibleTotal)}</strong>
            {filtered ? " (filtrado pela legenda)" : ""} · Média{" "}
            <strong className="text-foreground">{formatDurationRaw(avgPerPeriodDay)}/dia</strong>{" "}
            do período ({pluralize(period.periodDays, "dia", "dias")}) ·{" "}
            <strong className="text-foreground">{formatDurationRaw(avgPerStudiedDay)}/dia</strong>{" "}
            estudado ({pluralize(data.studiedDays, "dia", "dias")})
          </p>
        </>
      )}
    </SectionCard>
  )
}
