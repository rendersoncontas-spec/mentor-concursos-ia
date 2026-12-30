"use client"

// Fase 4D (qualidade): subcomponentes extraídos de statistics-center-view.tsx
// sem mudar comportamento nem visual. Helpers puros ficam em
// statistics-center-format.ts; o componente principal importa as seções daqui.

import { useMemo, useState, type ElementType, type ReactNode } from "react"

import {
  AlertTriangle,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  Clock,
  Clock3,
  Info,
  RefreshCw,
  XCircle,
} from "lucide-react"
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import {
  formatDurationRaw,
  type computeRevisionStatistics,
  type ComparisonRow,
  type DisciplineStat,
  type HourBucket,
  type Insight,
  type PriorityItem,
  type TimeOfDayAnalysis,
  type TopicStat,
} from "@/application/study-analytics/engine/stats-engine"
import { formatPercentOrDash, percentOf } from "@/application/study-analytics/metrics"
import { Metric, MetricStrip } from "@/components/ui/metric"
import type { SimuladoSubjectAnalysis } from "@/domain/simulados/types"
import {
  disciplineTrendLabel,
  disciplineTrendShortLabel,
  reportDeltaLabel,
} from "@/features/statistics/lib/statistics-trend-labels"
import { pluralize } from "@/lib/plural"

import {
  ClassificationChip,
  DeltaBadge,
  EmptyState,
  ProgressBar,
  SectionCard,
} from "./statistics-charts"
import {
  CMP_COLUMNS,
  CMP_UNITS,
  EVO_METRICS,
  formatDecimal,
  formatEvolutionValue,
  metricCmpValue,
  type EvolutionDataPoint,
} from "./statistics-center-format"

export const INSIGHT_STYLES: Record<Insight["severity"], { icon: typeof Info; cls: string }> = {
  positive: { icon: CheckCircle2, cls: "border-emerald-500/30 bg-emerald-500/5" },
  info: { icon: Info, cls: "border-border bg-muted/40" },
  warning: { icon: AlertTriangle, cls: "border-amber-500/30 bg-amber-500/5" },
  danger: { icon: XCircle, cls: "border-rose-500/30 bg-rose-500/5" },
}

export function statusLabel(status: string): ReactNode {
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

export function Donut({ value, size }: { value: number | null; size: number }) {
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

export function HeatmapLegendNote({ weekStartUnknown = false }: { weekStartUnknown?: boolean }) {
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

export function EvolutionChart({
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
              className={`px-2.5 py-1 rounded-md text-xs font-semibold max-md:min-h-10 transition-all ${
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
        <div className="h-44 sm:h-60">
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

export function QTooltip({ active, payload, label }: ChartTooltipProps) {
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

export function PlanTooltip({ active, payload, label }: ChartTooltipProps) {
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

export function PrioritiesList({ priorities }: { priorities: PriorityItem[] }) {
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

export function DisciplinasSection({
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
      subtitle="Acurácia = acertos ÷ questões · Tendência = tempo da 2ª metade vs 1ª metade do período · Situação pelas regras do painel"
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
          {/* Cabeçalho da lista (desktop; mobile usa linha compacta).
              Grade compacta (30/12/2026): disciplina com teto e colunas
              numéricas apertadas, sobra distribuída entre as colunas
              (justify-between) em vez de virar metade vazia na disciplina;
              tendência só seta + valor, explicação aqui no title. */}
          <div
            aria-hidden="true"
            className="hidden md:grid grid-cols-[minmax(0,20rem)_4.5rem_3.5rem_4rem_3rem_6.5rem_8.5rem] items-center justify-between gap-2 px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
          >
            <span>Disciplina</span>
            <span className="text-right">Tempo</span>
            <span className="text-right">Quest.</span>
            <span className="text-right">Acurác.</span>
            <span className="text-right">Erros</span>
            <span
              className="text-right"
              title="Tendência de tempo: 2ª metade do período em relação à 1ª metade"
            >
              Tendência
            </span>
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
                    className="w-full text-left px-3 py-1.5 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
                  >
                    <span className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,20rem)_4.5rem_3.5rem_4rem_3rem_6.5rem_8.5rem] items-center justify-between gap-x-2 gap-y-0.5">
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold truncate" title={d.name}>{d.name}</span>
                        <span
                          className="block text-[11px] text-muted-foreground truncate"
                          title={`${d.area ?? "Geral"} · ${pluralize(d.sessions, "sessão", "sessões")} · ${shareLabel} do tempo${lastStudy !== null ? ` · último estudo ${lastStudy === "hoje" ? "hoje" : `há ${pluralize(d.daysSinceLastStudy ?? 0, "dia", "dias")}`}` : ""}`}
                        >
                          {d.area ?? "Geral"} · {pluralize(d.sessions, "sessão", "sessões")} · {shareLabel} do tempo
                          {lastStudy !== null ? ` · último estudo ${lastStudy === "hoje" ? "hoje" : `há ${pluralize(d.daysSinceLastStudy ?? 0, "dia", "dias")}`}` : ""}
                        </span>
                        {/* Linha compacta mobile: métricas + tendência numa
                            linha só, tabular e sem quebrar (30/12/2026) */}
                        <span className="block truncate text-[11px] tabular-nums text-muted-foreground md:hidden">
                          {formatDurationRaw(d.minutes)} · {d.questions} quest. ·{" "}
                          {d.accuracy === null ? "—" : `${Math.round(d.accuracy)}%`} acurác. ·{" "}
                          {d.wrong} erros ·{" "}
                          <TendenciaChip trend={d.trendDirection} delta={d.accuracyTrend} firstHalfMinutes={d.firstHalfMinutes} secondHalfMinutes={d.secondHalfMinutes} />
                        </span>
                      </span>
                      <span className="md:hidden justify-self-end flex items-center gap-1">
                        <ClassificationChip classification={d.classification} />
                        <span
                          aria-hidden="true"
                          className={`text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`}
                        >
                          <ChevronDown className="h-3.5 w-3.5" />
                        </span>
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
                        <div><dt className="text-muted-foreground">Tempo total</dt><dd className="font-semibold tabular-nums">{formatDurationRaw(d.minutes)}</dd></div>
                        <div><dt className="text-muted-foreground">Sessões</dt><dd className="font-semibold tabular-nums">{d.sessions}</dd></div>
                        <div><dt className="text-muted-foreground">Questões</dt><dd className="font-semibold tabular-nums">{d.questions}</dd></div>
                        <div><dt className="text-muted-foreground">Acurácia</dt><dd className="font-semibold tabular-nums">{d.accuracy === null ? "—" : `${Math.round(d.accuracy)}%`}</dd></div>
                        <div><dt className="text-muted-foreground">Erros</dt><dd className="font-semibold tabular-nums text-rose-700 dark:text-rose-400">{d.wrong}</dd></div>
                        <div><dt className="text-muted-foreground">Foco</dt><dd className="font-semibold tabular-nums">{d.focusAvg === null ? "—" : `${Math.round(d.focusAvg)}%`}</dd></div>
                        <div><dt className="text-muted-foreground">Tendência</dt><dd className="font-semibold tabular-nums"><TendenciaChip trend={d.trendDirection} delta={d.accuracyTrend} firstHalfMinutes={d.firstHalfMinutes} secondHalfMinutes={d.secondHalfMinutes} /></dd></div>
                        <div><dt className="text-muted-foreground">Atenção</dt><dd className="font-semibold tabular-nums">{formatDecimal(d.attentionScore)}/100</dd></div>
                        <div><dt className="text-muted-foreground">Páginas</dt><dd className="font-semibold tabular-nums">{d.pages}</dd></div>
                        <div><dt className="text-muted-foreground">Flashcards</dt><dd className="font-semibold tabular-nums">{d.flashcards}</dd></div>
                        <div><dt className="text-muted-foreground">Último estudo</dt><dd className="font-semibold tabular-nums">{lastStudyDetail}</dd></div>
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
      <div><dt className="text-muted-foreground">Simulados</dt><dd className="font-semibold tabular-nums">{analysis.simuladosCount}</dd></div>
      <div><dt className="text-muted-foreground">Média nos simulados</dt><dd className="font-semibold tabular-nums">{analysis.accuracy === null ? "—" : `${Math.round(analysis.accuracy)}%`}</dd></div>
      <div><dt className="text-muted-foreground">Evolução</dt><dd className="font-semibold tabular-nums">{evolutionLabel}</dd></div>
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
  // absoluto e sem base o texto diz isso (nada de "+2792%"). Na tabela vai
  // só seta + valor numa linha (30/12/2026); o rótulo completo, com a
  // explicação, fica no title e no aria-label.
  const input = {
    trendDirection: trend,
    deltaPct: delta,
    firstHalfMinutes,
    secondHalfMinutes,
  }
  const label = disciplineTrendShortLabel(input)
  const fullLabel = disciplineTrendLabel(input)
  let cls = "text-rose-700 dark:text-rose-400"
  if (delta === null || trend === "STABLE") cls = "text-muted-foreground"
  else if (trend === "UP") cls = "text-emerald-700 dark:text-emerald-400"
  return (
    <span
      className={`${cls} whitespace-nowrap text-xs font-semibold tabular-nums`}
      title={`Tendência de tempo: ${fullLabel}`}
      aria-label={`Tendência de tempo: ${fullLabel}`}
    >
      {label}
    </span>
  )
}

// ─── Mapa de erros ──────────────────────────────────────────────────────────

export function ErrorMap({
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
    <div className="space-y-3">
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

export function RevisionSection({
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
                    <th className="py-1.5 px-2.5 text-left font-semibold">Disciplina</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold">Atrasadas</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold">Próximas</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {revision.byDiscipline.map((d) => (
                    <tr key={d.disciplineId} className="border-t border-border/40 hover:bg-muted/20 transition-colors">
                      <td className="py-1.5 px-2.5 font-semibold">{d.name}</td>
                      <td
                        className={`font-semibold tabular-nums py-1.5 px-2.5 text-right ${d.overdue > 0 ? "text-rose-700 dark:text-rose-400" : ""}`}
                      >
                        {d.overdue}
                      </td>
                      <td className="py-1.5 px-2.5 text-right tabular-nums">{d.dueSoon}</td>
                      <td className="py-1.5 px-2.5 text-right tabular-nums">{d.total}</td>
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

// Subinfo curta de cada comparação (30/12/2026): a explicação longa do
// motor (r.detail) quebrava em várias linhas e esticava a linha; ela fica
// inteira no title, e na tela vai só "vs …" numa linha.
const CMP_SHORT_DETAIL: Record<string, string> = {
  today_vs_avg: "vs média/dia estudado",
  week_vs_prev: "vs 7 dias anteriores",
  month_vs_prev: "vs mês anterior",
  last30_vs_prev: "vs 30 dias anteriores",
}

const CMP_GRID =
  "lg:grid-cols-[minmax(0,1.5fr)_repeat(7,minmax(0,1fr))]"

export function ComparisonsTable({ rows }: { rows: ComparisonRow[] }) {
  // Grade responsiva sem largura mínima nem rolagem horizontal: no
  // desktop cada comparação é uma linha densa (rótulo + 7 métricas);
  // abaixo de lg vira bloco compacto com as métricas em grade de 4,
  // cada uma com o nome inteiro (Tempo, Sessões, Dias, Questões,
  // Acurácia, Foco, Páginas) — nada cortado à direita.
  return (
    <div className="text-xs">
      <div
        aria-hidden
        className={`type-label hidden border-b px-2 py-1 lg:grid lg:items-end lg:gap-x-2 ${CMP_GRID}`}
      >
        <span className="whitespace-nowrap font-semibold">Comparação</span>
        {CMP_COLUMNS.map((c) => (
          <span key={c.key} className="whitespace-nowrap text-right font-semibold">
            {c.label}
          </span>
        ))}
      </div>
      {rows.map((r) => (
        <div
          key={r.id}
          className={`border-t border-border/40 px-2 py-1.5 transition-colors hover:bg-muted/20 lg:grid lg:items-start lg:gap-x-2 ${CMP_GRID}`}
        >
          <div className="min-w-0 leading-tight" title={r.detail}>
            <p className="whitespace-nowrap font-semibold">{r.label}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {CMP_SHORT_DETAIL[r.id] ?? r.detail}
            </p>
          </div>
          <div className="mt-1 grid grid-cols-4 gap-x-2 gap-y-1 lg:contents">
            {CMP_COLUMNS.map((c) => {
              const m = r.metrics[c.key]
              return (
                <div key={c.key} className="min-w-0 leading-tight tabular-nums lg:text-right">
                  <p className="whitespace-nowrap text-[11px] text-muted-foreground lg:hidden">
                    {c.label}
                  </p>
                  <p className="whitespace-nowrap font-semibold">{metricCmpValue(m, c.key)}</p>
                  <p className="whitespace-nowrap">
                    <DeltaBadge delta={m?.delta ?? null} previous={m?.previous ?? null} unit={CMP_UNITS[c.key]} />
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── Horários ───────────────────────────────────────────────────────────────

export function BestTimeOfDaySection({ analysis }: { analysis: TimeOfDayAnalysis }) {
  if (!analysis.hasEnoughData || !analysis.overallBest) {
    return (
      <div className="rounded-lg border border-border/60 bg-muted/5 p-3">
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
    <div className="space-y-3">
      {/* === DESTAQUE: MELHOR HORÁRIO === */}
      <div className="rounded-lg border border-primary/40 bg-primary/5 p-3">
        <div className="flex items-center gap-2 mb-3">
          <Clock3 aria-hidden className="h-4 w-4 text-primary" />
          <p className="text-xs font-semibold text-foreground">Melhor horário para você</p>
        </div>

        <div className="flex flex-wrap items-baseline gap-2 mb-3">
          <p className="metric-value text-lg text-foreground">{ob.label}</p>
          <span className="text-sm tabular-nums text-muted-foreground">{ob.range}</span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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
                <th className="py-1.5 px-2.5 text-left font-semibold">Horário</th>
                <th className="py-1.5 px-2.5 text-left font-semibold">Período</th>
                <th className="py-1.5 px-2.5 text-right font-semibold">Foco</th>
                <th className="py-1.5 px-2.5 text-right font-semibold">Acerto</th>
                <th className="py-1.5 px-2.5 text-right font-semibold">Tempo</th>
                <th className="py-1.5 px-2.5 text-right font-semibold">Sessões</th>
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
                    <td className="whitespace-nowrap px-2.5 py-1.5 font-semibold tabular-nums">{b.range}</td>
                    <td className="py-1.5 px-2.5">
                      <span className="font-semibold">{b.label}</span>
                      {isBest && (
                        <span className="ml-2 inline-flex items-center text-[11px] font-medium text-primary bg-primary/10 px-1.5 py-0.5 rounded-sm">
                          Melhor
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">
                      <span
                        className={`font-semibold ${b.focusAvg !== null ? "text-foreground" : "text-muted-foreground"}`}
                      >
                        {b.focusAvg !== null ? `${Math.round(b.focusAvg)}%` : "—"}
                      </span>
                    </td>
                    <td className="py-1.5 px-2.5 text-right tabular-nums">
                      <span
                        className={`font-semibold ${b.accuracy !== null ? "text-foreground" : "text-muted-foreground"}`}
                      >
                        {b.accuracy !== null ? `${Math.round(b.accuracy)}%` : "—"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-semibold tabular-nums">
                      {formatDurationRaw(b.totalMinutes)}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-semibold tabular-nums">{b.sessions}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* DETALHAMENTO COMPLETO POR FAIXA */}
        <div className="px-2.5 py-1.5 border-t border-border/40 space-y-1.5">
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

export function HoursSection({ hours, empty }: { hours: HourBucket[]; empty: boolean }) {
  if (empty || hours.every((h) => h.minutes === 0 && h.questions === 0)) {
    return <EmptyState title="Sem sessões" message="Sem sessões no período — os períodos do dia aparecem aqui." />
  }
  const maxMinutes = Math.max(...hours.map((h) => h.minutes), 1)
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {hours.map((h) => (
        <div
          key={h.period}
          className={`rounded-lg border p-3 ${h.best ? "border-emerald-500/40 bg-emerald-500/5" : "border-border/60"}`}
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

export function ReportTable({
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
            <th className="py-1.5 px-2.5 text-left font-semibold">Métrica</th>
            <th className="py-1.5 px-2.5 text-right font-semibold">Atual</th>
            <th className="py-1.5 px-2.5 text-right font-semibold">Anterior</th>
            <th className="py-1.5 px-2.5 text-right font-semibold">Δ</th>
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
              <td className="py-1.5 px-2.5 font-semibold">{r.label}</td>
              <td className="py-1.5 px-2.5 text-right font-semibold tabular-nums">{r.current}</td>
              <td className="py-1.5 px-2.5 text-right tabular-nums text-muted-foreground">{r.previous}</td>
              <td
                className={`py-1.5 px-2.5 text-right font-semibold ${deltaCls}`}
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
