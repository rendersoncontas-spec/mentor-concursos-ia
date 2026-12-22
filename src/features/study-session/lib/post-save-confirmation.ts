/**
 * Item 11 da P2 — confirmação pós-salvamento da sessão (auditoria
 * 21/12/2026: tela em branco, sem confirmação nem navegação clara).
 *
 * Resumo puro do que FOI registrado, montado a partir do snapshot que o
 * StudyProvider salvou (online ou enfileirado offline) — nunca relido da
 * sessão ativa, que já foi limpa quando a confirmação aparece. Modal
 * (cronômetro livre/Pomodoro/manual) e ActiveSessionRunner (cronograma)
 * consomem o mesmo resumo, então os dois caminhos confirmam igual.
 */
import { pluralize } from "@/lib/plural"
export interface SavedSessionSummary {
  disciplineName: string
  /** Tempo ativo registrado, em segundos (descanso/pausa fora). */
  durationSeconds: number
  questionsAnswered: number
  questionsCorrect: number
  /** true quando ficou enfileirado offline aguardando sincronização. */
  pending: boolean
}

function nonNegativeInt(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** Normaliza o resumo: nunca negativo/NaN, acertos nunca acima das questões. */
export function buildSavedSessionSummary(input: {
  disciplineName: string
  durationSeconds: number
  questionsAnswered?: unknown
  questionsCorrect?: unknown
  pending?: boolean
}): SavedSessionSummary {
  const questionsAnswered = nonNegativeInt(input.questionsAnswered)
  return {
    disciplineName: input.disciplineName.trim() || "Estudo",
    durationSeconds: nonNegativeInt(input.durationSeconds),
    questionsAnswered,
    questionsCorrect: Math.min(nonNegativeInt(input.questionsCorrect), questionsAnswered),
    pending: input.pending === true,
  }
}

/** "59m19s", "1h02m", "42s" — mesmo formato curto do runner. */
export function formatSavedDuration(totalSeconds: number): string {
  const safe = nonNegativeInt(totalSeconds)
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0) return `${h}h${String(m).padStart(2, "0")}m`
  if (m > 0) return `${m}m${String(s).padStart(2, "0")}s`
  return `${s}s`
}

/**
 * Linha de confirmação: disciplina, tempo e questões/acertos quando
 * houver. Offline deixa explícito que está enfileirado, não perdido.
 */
export function describeSavedSession(summary: SavedSessionSummary): string {
  const parts = [summary.disciplineName, formatSavedDuration(summary.durationSeconds)]
  if (summary.questionsAnswered > 0) {
    parts.push(
      `${pluralize(summary.questionsAnswered, "questão", "questões")} · ${pluralize(summary.questionsCorrect, "acerto", "acertos")}`
    )
  }
  const base = parts.join(" · ")
  return summary.pending
    ? `${base} — salvo offline, será sincronizado quando a conexão voltar.`
    : `${base} — registrado no Histórico.`
}
