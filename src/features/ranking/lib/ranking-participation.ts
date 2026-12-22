/**
 * Honestidade do ranking com poucos participantes (P3 item 17).
 *
 * Com um participante só, qualquer comparação derivada da média é
 * circular (a média é o próprio usuário) e produzia textos absurdos do
 * tipo "450x a média", além de "líder absoluto" sem ninguém para liderar.
 * Aqui ficam as regras puras usadas pela tela:
 *
 * - 1 participante ativo: aviso explícito de participante único, sem
 *   multiplicador nem linguagem de liderança/defesa.
 * - 2 participantes ativos: a distância real entre os dois continua
 *   visível, mas sem multiplicador sobre a média (que inclui o próprio
 *   usuário e infla a comparação); aviso de comparação limitada.
 * - 3+ participantes ativos: multiplicador sobre a média dos ativos é
 *   permitido, com teto de exibição para não virar número absurdo.
 */

export type RankingParticipationPeriod =
  | "today"
  | "this_week"
  | "last_week"
  | "this_month"
  | "general"

const PERIOD_PHRASE: Record<RankingParticipationPeriod, string> = {
  today: "de hoje",
  this_week: "desta semana",
  last_week: "da semana passada",
  this_month: "deste mês",
  general: "do ranking geral",
}

export interface ParticipationNoticeInput {
  /** Total de participantes do período (inclui quem não pontuou). */
  totalParticipants: number
  /** Participantes com atividade no período (os que aparecem na lista). */
  activeParticipants: number
  period: RankingParticipationPeriod
  /** O usuário atual está entre os ativos. */
  isCurrentUserActive: boolean
}

/**
 * Aviso honesto para 1–2 participantes ativos; `null` quando há base
 * suficiente para comparar (3+) ou o usuário nem pontuou no período.
 */
export function participationNotice(input: ParticipationNoticeInput): string | null {
  const { totalParticipants, activeParticipants, period, isCurrentUserActive } = input
  if (!isCurrentUserActive) return null
  if (activeParticipants === 1) {
    if (totalParticipants <= 1) {
      return `Você é o único participante ${PERIOD_PHRASE[period]}. Quando outros estudantes entrarem, a comparação aparece aqui.`
    }
    return "Você é o único com atividade neste período. Quando outros estudantes pontuarem, a comparação aparece aqui."
  }
  if (activeParticipants === 2) {
    return "Só dois participantes com atividade neste período — a comparação ainda é limitada."
  }
  return null
}

export interface AverageMultiplierInput {
  userValue: number
  /** Média da métrica entre os participantes ativos (inclui o usuário). */
  averageValue: number
  activeParticipants: number
}

/**
 * Rótulo "Nx a média dos participantes", ou `null` quando a base é o
 * próprio usuário (1–2 ativos) ou a média não é utilizável. Nunca
 * devolve multiplicador absurdo: acima de 10x, exibe o teto.
 */
export function averageMultiplierLabel(input: AverageMultiplierInput): string | null {
  const { userValue, averageValue, activeParticipants } = input
  if (activeParticipants <= 2) return null
  if (!Number.isFinite(userValue) || !Number.isFinite(averageValue)) return null
  if (userValue <= 0 || averageValue <= 0) return null
  const ratio = userValue / averageValue
  if (ratio > 10) return "mais de 10x a média dos participantes"
  return `${ratio.toFixed(1).replace(".", ",")}x a média dos participantes`
}
