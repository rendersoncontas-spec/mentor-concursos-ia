"use client"

import type { ReactNode } from "react"
import { useState } from "react"

import { Inbox, Minus, TrendingDown, TrendingUp } from "lucide-react"

import {
  formatBRDate,
  formatSmartDate,
  weekdayOfKey,
} from "@/application/study-analytics/engine/stats-engine"
import {
  comparisonDeltaLabel,
  comparisonDeltaShortLabel,
  type ComparisonUnit,
} from "@/features/statistics/lib/statistics-trend-labels"
import { pluralize } from "@/lib/plural"

// ─── Card de seção ──────────────────────────────────────────────────────────

export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className = "",
}: {
  title: string
  subtitle?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`rounded-lg border border-border bg-card px-4 py-3 space-y-2.5 ${className}`}>
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold leading-5 tracking-[-0.01em] text-foreground">{title}</h3>
          {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

// ─── Estado vazio honesto ───────────────────────────────────────────────────

export function EmptyState({
  message,
  title,
  action,
}: {
  message: string
  title?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center border border-dashed border-border rounded-lg px-3 py-4 gap-1">
      <Inbox aria-hidden className="h-5 w-5 text-muted-foreground/70" />
      {title && <p className="text-sm font-medium text-foreground">{title}</p>}
      <p className="text-xs text-muted-foreground">{message}</p>
      {action}
    </div>
  )
}

// ─── Chips de classificação ─────────────────────────────────────────────────

export function ClassificationChip({ classification }: { classification: string }) {
  // V2.5: texto + marcador pequeno, em vez de "pílulas" coloridas com borda
  // (verde/âmbar/laranja/vermelho) em toda linha da tabela. A cor só aparece no
  // marcador e diz o mesmo que o texto: marca = dominado, terracota = atenção,
  // vermelho = crítico, neutro = em desenvolvimento.
  // Badge curto (30/12/2026): "Desenvolvendo" em vez de "Em
  // desenvolvimento", que esticava a coluna Situação; nome completo no title.
  const map: Record<string, { label: string; title?: string; dot: string }> = {
    DOMINADO: { label: "Dominado", dot: "bg-primary" },
    EM_DESENVOLVIMENTO: {
      label: "Desenvolvendo",
      title: "Em desenvolvimento",
      dot: "bg-muted-foreground/50",
    },
    ATENCAO: { label: "Atenção", dot: "bg-accent" },
    CRITICO: { label: "Crítico", dot: "bg-destructive" },
  }
  const c = map[classification] ?? { label: classification, dot: "bg-muted-foreground/40" }
  return (
    <span
      title={c.title}
      className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-foreground"
    >
      <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.dot}`} />
      {c.label}
    </span>
  )
}

// ─── Delta (subiu / caiu / igual) ───────────────────────────────────────────

export function DeltaBadge({
  delta,
  previous = null,
  unit,
  invert = false,
  suffix = "",
}: {
  delta: number | null
  /** Valor anterior: 0/null = sem base (o texto avisa, sem % inventado). */
  previous?: number | null
  /** Unidade da variação (Fase A1): sem ela, "+1825" não dizia nada. */
  unit?: ComparisonUnit
  invert?: boolean
  suffix?: string
}) {
  // Eu × Eu compacto (30/12/2026): na célula vai só seta + valor curto
  // numa linha; o rótulo completo, com unidade e "sem base no período
  // anterior", fica no title e no aria-label.
  // Fase H: `null` = sem dado para comparar (antes aparecia como "igual").
  if (delta === null) {
    return (
      <span
        className="inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] font-semibold tabular-nums text-muted-foreground"
        title="sem comparação"
        aria-label="sem comparação"
      >
        <Minus className="h-3 w-3 shrink-0" /> —
      </span>
    )
  }
  if (delta === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] font-semibold tabular-nums text-muted-foreground">
        <Minus className="h-3 w-3 shrink-0" /> igual
      </span>
    )
  }
  const semBase = unit !== undefined && (previous === null || previous === 0) && delta > 0
  const up = invert ? delta < 0 : delta > 0
  // Fase A1: com unidade, o rótulo honesto manda ("+30h 25min", "+12
  // questões", "+4,3 p.p."); o caminho antigo com suffix fica só para
  // chamadores legados sem unidade conhecida. Visível vai o curto
  // ("+12", "sem base"); o completo vai no title/aria-label.
  const fullLabel = unit
    ? comparisonDeltaLabel({ delta, previous, unit })
    : `${delta > 0 ? "+" : "-"}${Math.round(Math.abs(delta))}${suffix}`
  const label = unit ? comparisonDeltaShortLabel({ delta, previous, unit }) : fullLabel
  let cls = "text-destructive"
  if (semBase) cls = "text-muted-foreground"
  else if (up) cls = "text-success"
  let Icon = TrendingDown
  if (semBase) Icon = Minus
  else if (up) Icon = TrendingUp
  return (
    <span
      className={`inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] font-medium tabular-nums ${cls}`}
      title={fullLabel}
      aria-label={fullLabel}
    >
      <Icon className="h-3 w-3 shrink-0" />
      {label}
    </span>
  )
}

// ─── Barra de progresso simples ─────────────────────────────────────────────

export function ProgressBar({
  pct,
  barClass = "bg-primary",
  height = "h-2",
}: {
  pct: number
  barClass?: string
  height?: string
}) {
  return (
    <div className={`w-full ${height} bg-muted/40 rounded-full overflow-hidden`}>
      <div
        className={`${height} ${barClass} rounded-full transition-all`}
        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
      />
    </div>
  )
}

// ─── Mini métrica ───────────────────────────────────────────────────────────

export function Metric({
  label,
  value,
  sub,
  accent: _accent = false,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  accent?: boolean
}) {
  // Sem borda/card próprios: várias Metric já vivem dentro de um SectionCard
  // (que fornece a contenção real). Um "card dentro de card" repetido em
  // grades de 4-6 itens era exatamente a grade de cards iguais que a Fase 9
  // pede para evitar — aqui a informação respira em uma superfície aberta,
  // separada só por espaçamento e hierarquia tipográfica.
  return (
    <div className="min-w-0 py-1">
      <p className="text-xs text-muted-foreground">
        {label}
      </p>
      {/* V2.5: número em serifada, sempre na cor do texto — `accent` deixou de
          pintar o valor de verde (a hierarquia vem da forma, não da cor). */}
      <p className="mt-0.5 metric-value text-lg tabular-nums text-foreground">
        {value}
      </p>
      {sub && <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  )
}

// ─── Heatmap estilo GitHub ──────────────────────────────────────────────────

const HEAT_LEVELS: Record<number, string> = {
  0: "bg-muted/30",
  1: "bg-primary/20 dark:bg-primary/30",
  2: "bg-primary/40 dark:bg-primary/50",
  3: "bg-primary/65 dark:bg-primary/75",
  4: "bg-primary",
}

const MONTH_NAMES = [
  "",
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
]

export function HeatmapCalendar({
  cells,
  now,
  timezone,
}: {
  cells: { date: string; minutes: number; level: 0 | 1 | 2 | 3 | 4 }[]
  now: Date
  timezone: string
}) {
  const [hover, setHover] = useState<{ date: string; minutes: number } | null>(null)
  // Fase A4 (toque): o detalhe do dia não pode depender de hover/title —
  // tocar (ou focar pelo teclado) fixa o dia na linha de detalhe acima da
  // grade. `focusedDate` é o único ponto de tabulação da grade (roving);
  // as setas movem entre dias/semanas sem 365 paradas de Tab.
  const [selected, setSelected] = useState<{ date: string; minutes: number } | null>(null)
  const [focusedDate, setFocusedDate] = useState<string | null>(null)
  const byDate = new Map(cells.map((c) => [c.date, c]))
  const detail = hover ?? selected

  const firstCell = cells.length > 0 ? cells[0] : undefined
  const firstWeekday = firstCell ? (weekdayOfKey(firstCell.date) ?? 0) : 0
  const grid: (string | null)[][] = []
  let week: (string | null)[] = new Array(firstWeekday).fill(null)
  cells.forEach((c) => {
    week.push(c.date)
    if (week.length === 7) {
      grid.push(week)
      week = []
    }
  })
  if (week.length > 0) {
    while (week.length < 7) week.push(null)
    grid.push(week)
  }

  let prevMonth = ""
  const colLabels = grid.map((col) => {
    const firstKey = col.find((k) => k !== null)
    const m = firstKey ? firstKey.slice(0, 7) : null
    if (m && m !== prevMonth) {
      prevMonth = m
      return m
    }
    return ""
  })

  const lastDate = cells[cells.length - 1]?.date ?? ""
  // Fase H: dias COM estudo (antes contava todos os dias do intervalo).
  const activeDays = cells.filter((c) => c.minutes > 0).length

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {detail
            ? `${formatBRDate(detail.date)} — ${detail.minutes > 0 ? `${Math.round(detail.minutes)}min de estudo` : "sem sessões"}`
            : `${activeDays} de ${pluralize(cells.length, "dia", "dias")} com estudo`}
        </span>
        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
          Menos
          {[0, 1, 2, 3, 4].map((l) => (
            <span key={l} className={`w-3 h-3 rounded-sm ${HEAT_LEVELS[l]}`} />
          ))}
          Mais
        </div>
      </div>

      <div role="region" aria-label="Calendário de atividade (rolagem horizontal)" tabIndex={0} className="overflow-x-auto pb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        <div className="min-w-max">
          <div className="flex gap-[3px]">
            <div className="flex flex-col gap-[3px] pr-0.5" aria-hidden>
              {/* Espaçador da linha dos meses: sem ele os rótulos dos dias da
                  semana ficavam deslocados uma linha para cima. Altura igual
                  à da célula tocável (22px no celular, 15px no desktop). */}
              <span className="h-[22px] sm:h-[15px]" />
              {["Dom", "Seg", "", "Qua", "", "Sex", ""].map((label, r) => (
                <span key={r} className="h-[22px] text-[11px] leading-[22px] text-muted-foreground sm:h-[15px] sm:leading-[15px]">
                  {label}
                </span>
              ))}
            </div>
            {grid.map((col, wi) => (
              <div key={wi} className="flex flex-col gap-[3px]">
                <span className="h-[22px] text-[11px] leading-[22px] text-muted-foreground sm:h-[15px] sm:leading-[15px]" aria-hidden>
                  {colLabels[wi] ? (MONTH_NAMES[Number(colLabels[wi].slice(5, 7))] ?? "") : ""}
                </span>
                {[0, 1, 2, 3, 4, 5, 6].map((di) => {
                  const d = col[di]
                  if (!d) return <span key={di} className="h-[22px] w-[22px] sm:h-[15px] sm:w-[15px]" aria-hidden />
                  const cell = byDate.get(d)
                  const minutes = cell?.minutes ?? 0
                  const level = cell?.level ?? 0
                  const label = `${formatBRDate(d)} — ${minutes > 0 ? `${Math.round(minutes)}min de estudo` : "sem estudo"}`
                  const isSelected = selected?.date === d
                  return (
                    <button
                      key={d}
                      type="button"
                      data-heatmap-date={d}
                      aria-label={label}
                      aria-pressed={isSelected}
                      title={label}
                      tabIndex={(focusedDate ?? lastDate) === d ? 0 : -1}
                      className="flex h-[22px] w-[22px] items-center justify-center rounded-[3px] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary sm:h-[15px] sm:w-[15px]"
                      onMouseEnter={() => setHover({ date: d, minutes })}
                      onMouseLeave={() => setHover(null)}
                      onClick={() => {
                        setSelected({ date: d, minutes })
                        setFocusedDate(d)
                      }}
                      onFocus={() => {
                        setSelected({ date: d, minutes })
                        setFocusedDate(d)
                      }}
                      onKeyDown={(e) => {
                        const deltaByKey: Record<string, number> = {
                          ArrowDown: 1,
                          ArrowUp: -1,
                          ArrowRight: 7,
                          ArrowLeft: -7,
                        }
                        const delta = deltaByKey[e.key] ?? 0
                        if (delta === 0) return
                        e.preventDefault()
                        const idx = cells.findIndex((c) => c.date === d)
                        const target = cells[idx + delta]
                        if (!target) return
                        document
                          .querySelector<HTMLButtonElement>(`[data-heatmap-date="${target.date}"]`)
                          ?.focus()
                      }}
                    >
                      <span
                        aria-hidden
                        className={`h-[13px] w-[13px] rounded-[3px] ${HEAT_LEVELS[level]} ${isSelected ? "ring-2 ring-primary ring-offset-1 ring-offset-card" : ""}`}
                      />
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <p className="type-caption">
        {lastDate && `Período até ${formatSmartDate(lastDate, now, timezone)}`}
      </p>
    </div>
  )
}

export { MONTH_NAMES }
