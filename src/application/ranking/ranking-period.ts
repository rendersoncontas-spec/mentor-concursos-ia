import {
  daysAgoKeyInSaoPaulo,
  endOfDayInSaoPauloMs,
  getDayInSaoPaulo,
  startOfDayInSaoPauloMs,
  todayKeyInSaoPaulo,
} from "@/lib/sao-paulo"
import { getSaoPauloWeekRange } from "@/lib/study-time-calculator"

export type RankingPeriodKey =
  | "today"
  | "this_week"
  | "last_week"
  | "this_month"
  | "general"

export interface RankingPeriodRange {
  /** Início inclusive (ISO UTC); null = sem limite inferior ("general"). */
  startIso: string | null
  /** Fim inclusive (ISO UTC), nunca depois de `now`: sessão futura não conta. */
  endIso: string
}

/**
 * A1 frente ranking — janela de período do ranking global.
 *
 * Regras (placar global, iguais para todo mundo):
 * - Fuso America/Sao_Paulo: "hoje", "esta semana" e "este mês" são dias de
 *   calendário em SP, não no fuso do runtime (UTC em produção) nem no do
 *   aparelho. Sessão de domingo 23h30 em SP (segunda 02h30 UTC) ainda é da
 *   semana que termina naquele domingo; sessão de segunda 00h30 em SP já é
 *   da semana nova.
 * - Semana FIXA segunda–domingo, sem a preferência pessoal de primeiro dia
 *   da semana (essa vale para meta pessoal/Dashboard, não para o placar
 *   compartilhado — antes o fallback direto usava a preferência e podia
 *   divergir da RPC, que usa date_trunc('week') = segunda fixa).
 * - Sessão futura nunca conta: `endIso` é sempre no máximo `now`, em todos
 *   os períodos (antes "hoje"/"esta semana"/"este mês"/"geral" não tinham
 *   limite superior e uma sessão agendada para amanhã já pontuava).
 */
export function rankingPeriodRange(
  period: RankingPeriodKey,
  weekOffset: number = 0,
  now: Date = new Date(),
): RankingPeriodRange {
  const nowMs = now.getTime()
  const endIso = (periodEndMs: number): string =>
    new Date(Math.min(periodEndMs, nowMs)).toISOString()
  const todayKey = getDayInSaoPaulo(now) || todayKeyInSaoPaulo()

  if (period === "today") {
    return {
      startIso: new Date(startOfDayInSaoPauloMs(todayKey)).toISOString(),
      endIso: endIso(endOfDayInSaoPauloMs(todayKey)),
    }
  }

  if (period === "this_week" || period === "last_week") {
    // Segunda fixa (1), nunca a preferência pessoal do aluno.
    const { mondayKey } = getSaoPauloWeekRange(todayKey, 1)
    const offsetWeeks = period === "last_week" ? -1 : weekOffset
    const startMondayKey = daysAgoKeyInSaoPaulo(-offsetWeeks * 7, mondayKey)
    const endSundayKey = daysAgoKeyInSaoPaulo(-6, startMondayKey)
    return {
      startIso: new Date(startOfDayInSaoPauloMs(startMondayKey)).toISOString(),
      endIso: endIso(endOfDayInSaoPauloMs(endSundayKey)),
    }
  }

  if (period === "this_month") {
    const monthStartKey = `${todayKey.slice(0, 7)}-01`
    return {
      startIso: new Date(startOfDayInSaoPauloMs(monthStartKey)).toISOString(),
      endIso: new Date(nowMs).toISOString(),
    }
  }

  return { startIso: null, endIso: new Date(nowMs).toISOString() }
}

/**
 * Sessão com início no futuro (relógio adiantado, lançamento manual com data
 * errada, importação) não conta no ranking: nem tempo, nem questões, nem
 * sequência. Data inválida não é "futura" aqui — quem chama já trata o
 * campo inválido pelo cast seguro/ignora o dia.
 */
export function isFutureSession(
  startedAt: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!startedAt) return false
  const startedMs = new Date(startedAt).getTime()
  return Number.isFinite(startedMs) && startedMs > now.getTime()
}
