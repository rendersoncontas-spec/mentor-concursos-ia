// ============================================================================
// Regras puras da fila de revisões — sem I/O, determinísticas e testáveis.
//
// Ordem da fila (Fase I.1): 1) atrasadas  2) vencidas hoje  3) novas.
// Dentro do mesmo grupo: vencimento mais antigo primeiro e, em empate, o id
// (ordem estável, sem peso ou prioridade inventada).
// ============================================================================

import { getDayInSaoPaulo } from "@/lib/sao-paulo"
import {
  REVIEW_BUCKET_LABEL,
  type ReviewBucket,
  type ReviewCounts,
  type ReviewItemView,
  type ReviewRetention,
} from "@/domain/reviews/models"

/**
 * Onde o item cai, comparando DIAS no fuso de São Paulo (um item que vence
 * hoje às 23h já conta como "de hoje", como em qualquer sistema de repetição
 * espaçada, que trabalha em dias).
 */
export function reviewBucketOf(dueAt: string, reps: number, todayKey: string): ReviewBucket {
  const dueKey = getDayInSaoPaulo(dueAt)
  if (!dueKey) return "UPCOMING"
  if (dueKey < todayKey) return "OVERDUE"
  if (dueKey > todayKey) return "UPCOMING"
  return reps > 0 ? "TODAY" : "NEW"
}

const BUCKET_ORDER: Record<ReviewBucket, number> = { OVERDUE: 0, TODAY: 1, NEW: 2, UPCOMING: 3 }

/** Ordena a fila: grupo → vencimento mais antigo → id. Não muda a lista original. */
export function orderReviewQueue<T extends { id: string; dueAt: string; reps: number }>(
  items: T[],
  todayKey: string,
): T[] {
  return [...items].sort((a, b) => {
    const bucketDiff =
      BUCKET_ORDER[reviewBucketOf(a.dueAt, a.reps, todayKey)] -
      BUCKET_ORDER[reviewBucketOf(b.dueAt, b.reps, todayKey)]
    if (bucketDiff !== 0) return bucketDiff
    if (a.dueAt !== b.dueAt) return a.dueAt < b.dueAt ? -1 : 1
    return a.id < b.id ? -1 : 1
  })
}

/** Itens que o aluno pode revisar agora (vencem hoje ou antes). */
export function isDueNow(item: { dueAt: string; reps: number }, todayKey: string): boolean {
  return reviewBucketOf(item.dueAt, item.reps, todayKey) !== "UPCOMING"
}

/** Filtro de período da tela de revisões (G2.1 FASE 2 — client-side). */
export type ReviewPeriodFilter = "todas" | "atrasadas" | "hoje" | "proximos-7d"

export const REVIEW_PERIOD_FILTERS: Array<{ id: ReviewPeriodFilter; label: string }> = [
  { id: "todas", label: "Todas" },
  { id: "atrasadas", label: "Atrasadas" },
  { id: "hoje", label: "Hoje" },
  { id: "proximos-7d", label: "Próximos 7 dias" },
]

/**
 * Filtra uma lista já ordenada SEM reordenar (preserva a ordem canônica do
 * servidor). `horizonKey` (YYYY-MM-DD) limita "proximos-7d"; itens sem data
 * legível nunca passam num filtro com janela (não somem: ficam em "todas").
 */
export function filterReviewQueue<T extends { id: string; dueAt: string; reps: number }>(
  items: T[],
  filter: ReviewPeriodFilter,
  todayKey: string,
  horizonKey?: string,
): T[] {
  if (filter === "todas") return items
  if (filter === "atrasadas") {
    return items.filter((i) => reviewBucketOf(i.dueAt, i.reps, todayKey) === "OVERDUE")
  }
  if (filter === "hoje") {
    return items.filter((i) => {
      const b = reviewBucketOf(i.dueAt, i.reps, todayKey)
      return b === "TODAY" || b === "NEW"
    })
  }
  // proximos-7d: só futuro dentro do horizonte (vencidos/hoje ficam na fila).
  if (!horizonKey) return items
  return items.filter((i) => {
    const dueKey = getDayInSaoPaulo(i.dueAt)
    return dueKey !== "" && dueKey > todayKey && dueKey <= horizonKey
  })
}

/**
 * Texto do intervalo previsto, a partir da distância real entre agora e o
 * vencimento calculado pelo agendador (nunca de uma escada fixa).
 */
export function formatDueDistance(dueAt: string, nowIso: string): string {
  const minutes = Math.round((new Date(dueAt).getTime() - new Date(nowIso).getTime()) / 60000)
  if (minutes < 1) return "agora"
  if (minutes < 60) return `${minutes} min`
  if (minutes < 60 * 24) {
    const hours = Math.round(minutes / 60)
    return `${hours} h`
  }
  const days = Math.round(minutes / (60 * 24))
  if (days < 30) return `${days} ${days === 1 ? "dia" : "dias"}`
  if (days < 365) {
    const months = Math.round(days / 30)
    return `${months} ${months === 1 ? "mês" : "meses"}`
  }
  const years = Math.round(days / 365)
  return `${years} ${years === 1 ? "ano" : "anos"}`
}

/** Retenção medida: notas ≥ 2 ("lembrei") ÷ respostas. `null` sem respostas. */
export function retentionFromGrades(grades: number[]): ReviewRetention {
  if (grades.length === 0) return { rate: null, answered: 0 }
  const remembered = grades.filter((g) => g >= 2).length
  return { rate: Math.round((remembered / grades.length) * 100) / 100, answered: grades.length }
}

/** Rótulo do item numa lista: subtópico mostra o tópico pai. */
export function reviewItemLabel(item: Pick<ReviewItemView, "title" | "parentTitle">): string {
  return item.parentTitle ? `${item.parentTitle} › ${item.title}` : item.title
}

/**
 * Fase 3D — número do cartão "Novas" (nunca revisadas): inclui a nova
 * atrasada (`newDueNow`). Resposta antiga sem o campo cai em `newItems`
 * (só as que vencem hoje), nunca inventa contagem.
 */
export function newReviewCount(
  counts: Pick<ReviewCounts, "newItems" | "newDueNow">,
): number {
  return counts.newDueNow ?? counts.newItems
}

/**
 * Rótulo de vencimento da linha da fila: item vencido é "Atrasada" mesmo
 * quando o estado é "Novo" — a data manda no rótulo, não o estado.
 */
export function reviewDueBucketLabel(
  item: { dueAt: string; reps: number },
  todayKey: string,
): string {
  return REVIEW_BUCKET_LABEL[reviewBucketOf(item.dueAt, item.reps, todayKey)]
}

/**
 * Frase honesta do resumo da fila: vencida é atrasada, não "para hoje".
 * Só chama de "hoje" o que vence hoje; com atrasadas, diz "agora" e
 * quantas estão atrasadas.
 */
export function reviewQueueSummaryText(input: {
  dueTotal: number
  overdue: number
  nextDueLabel: string | null
}): string {
  const { dueTotal, overdue, nextDueLabel } = input
  if (dueTotal > 0) {
    const items = `${dueTotal} ${dueTotal === 1 ? "item" : "itens"}`
    if (overdue > 0) {
      return `${items} para revisar agora, ${overdue} ${overdue === 1 ? "atrasada" : "atrasadas"}.`
    }
    return `${items} para revisar hoje.`
  }
  if (nextDueLabel) return `Nada para hoje. Próxima revisão: ${nextDueLabel}.`
  return "Você não tem revisões agendadas."
}
