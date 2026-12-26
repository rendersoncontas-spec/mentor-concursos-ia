// Fase 4D (qualidade): tipo de props e helpers puros compartilhados pelos
// widgets do dashboard, extraídos de dashboard-widget-catalog.tsx sem mudar
// comportamento. Os testes de comportamento vivem em
// dashboard-widget-shared.test.ts.

import { formatPercentPtBr } from "@/features/dashboard/lib/widget-display"
import type { DashboardSnapshot } from "@/domain/dashboard/dashboard.types"
import type { StudyCycleBlock } from "@/features/planejamento/components/planning-view"

export interface DashboardWidgetProps {
  snapshot: DashboardSnapshot
  colSpan: 1 | 2 | 3
  cycleBlocks: StudyCycleBlock[]
  onOpenGoalsModal?: () => void
  onOpenExamModal?: () => void
}

/**
 * Cor da barra de acerto. V2.5: uma cor só (a da marca) para a quantidade; a
 * terracota marca apenas o que pede atenção (< 50%). Antes eram verde/âmbar/
 * vermelho em todas as linhas — o "semáforo" que deixava o painel com cara de
 * gerado e competia com o resto da tela. O número continua escrito ao lado.
 */
export function accuracyBarColor(accuracy: number | null): string {
  if (accuracy === null) return "bg-muted-foreground/30"
  if (accuracy >= 50) return "bg-primary"
  return "bg-accent"
}

// V2.5: intensidade em tons da cor da marca (antes: verde-menta, o "heatmap
// padrão" de painel gerado). Os 4 primeiros níveis levam texto grafite/claro
// (≥ 5:1); o mais forte, texto na cor de contraste do primário (≥ 6:1).
export const INTENSITY_LEVELS = [
  "bg-primary/10 dark:bg-primary/15",
  "bg-primary/25 dark:bg-primary/30",
  "bg-primary/40 dark:bg-primary/45",
  "bg-primary/60 dark:bg-primary/55",
  "bg-primary",
] as const

export function intensityLevel(mins: number): number {
  if (mins <= 0) return -1
  if (mins < 60) return 0
  if (mins < 180) return 1
  if (mins < 300) return 2
  if (mins < 480) return 3
  return 4
}

export function getIntensityClass(mins: number): string {
  const level = intensityLevel(mins)
  return level < 0 ? "bg-transparent hover:bg-muted/50" : INTENSITY_LEVELS[level] ?? "bg-primary"
}

/** Texto sobre a célula do dia: grafite nos tons claros, contraste do primário no mais forte. */
export function intensityTextClass(mins: number): string {
  return intensityLevel(mins) === 4 ? "text-primary-foreground" : "text-foreground"
}

export const MONTH_NAMES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
]

/**
 * Texto da meta de questões (Fase I.9): meta indisponível não vira "sem meta"
 * nem zero — o texto distingue falha de leitura de ausência real de meta.
 */
export function targetDisplayText(
  metaUnavailable: boolean,
  target: number | null,
): number | "indisponível" | "—" {
  if (metaUnavailable) return "indisponível"
  if (target !== null) return target
  return "—"
}

/** Percentual de meta com indisponibilidade explícita (Fase I.9/3a). */
export function unavailablePctText(unavailable: boolean, pct: number | null): string {
  if (unavailable) return "indisponível"
  if (pct === null) return "—"
  return formatPercentPtBr(pct)
}

/** Rótulo da diferença para a meta semanal de questões (Fase I.9). */
export function questoesDiffLabel(
  questoesUnavailable: boolean,
  metaUnavailable: boolean,
  diff: number | null,
): string {
  if (questoesUnavailable) return "Indisponível"
  if (metaUnavailable) return "Meta indisponível"
  if (diff === null) return "Sem meta"
  if (diff >= 0) return `+${diff} acima`
  return `${diff} para meta`
}

/** Classe do número do dia no calendário (G2.22: hoje com estudo usa a cor do dia estudado). */
export function calendarDayTextClass(mins: number, isToday: boolean): string {
  if (mins > 0) return intensityTextClass(mins)
  if (isToday) return "text-primary"
  return "text-muted-foreground"
}
