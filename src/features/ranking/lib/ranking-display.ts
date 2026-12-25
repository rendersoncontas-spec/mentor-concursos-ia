/**
 * Exibição padronizada do Ranking (pódio e lista).
 *
 * Causa do print de 22/12/2026: cada nome vinha cru do cadastro
 * ("Contas", "renderson", "Lays") — capitalização e fonte diferentes
 * para cada pessoa, parecendo bagunça. Aqui todo nome passa pelo mesmo
 * critério visual, sem inventar nome de ninguém: só normaliza os espaços
 * e capitalização do que já está no perfil.
 */

import { formatDisplayName } from "../../../lib/display-name"
import { initialsForName } from "../../../lib/initials"

export { initialsForName }

/**
 * Nome de exibição padronizado — a regra mora em `@/lib/display-name`
 * (fonte única de header/perfil/conta/ranking, fase 3E); aqui só o
 * nome antigo para quem já importava daqui não quebrar.
 * "renderson" -> "Renderson"; "MARIA DA SILVA" -> "Maria da Silva";
 * vazio/nulo -> "Estudante" (rótulo honesto, sem inventar nome).
 */
export function formatRankingDisplayName(raw: string | null | undefined): string {
  return formatDisplayName(raw)
}

/**
 * Rótulo de horas vindo do servidor com separador de milhar pt-BR
 * (fase 3E): "1699h47min" -> "1.699h47min"; "1699h47" -> "1.699h47".
 * Rótulo já formatado ou fora do padrão passa intacto.
 */
export function formatRankingHoursLabel(raw: string | null | undefined): string {
  const label = (raw ?? "").trim()
  const match = /^(\d{4,})(h.*)$/.exec(label)
  if (!match) return label
  const hours = Number(match[1])
  return `${hours.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}${match[2]}`
}

/**
 * Iniciais do avatar no ranking. A regra mora em `@/lib/initials`
 * (fonte única do site); aqui só reexportamos com o nome antigo para
 * quem já importava daqui não quebrar.
 */
export function rankingInitials(displayName: string): string {
  return initialsForName(displayName)
}

/**
 * Medalha realista de cada degrau do pódio — as mesmas imagens das
 * conquistas (public/conquistas/), para o site falar uma língua só:
 * 1º ouro (épica), 2º prata (rara), 3º bronze (comum).
 */
export const PODIUM_MEDALS: Record<1 | 2 | 3, { src: string; alt: string; label: string }> = {
  1: { src: "/conquistas/medalha-epica.webp", alt: "Medalha de ouro", label: "Ouro" },
  2: { src: "/conquistas/medalha-rara.webp", alt: "Medalha de prata", label: "Prata" },
  3: { src: "/conquistas/medalha-comum.webp", alt: "Medalha de bronze", label: "Bronze" },
}

/**
 * Mensagens de erro fixas e genéricas em português. Erro cru do servidor
 * ou da rede (`res.error`, `err.message`) nunca vai para a tela: pode
 * expor interno do provedor e não ajuda o aluno. A tela mostra só isto.
 */
export const RANKING_LOAD_ERROR_MESSAGE =
  "Não foi possível carregar o ranking agora. Tente novamente em instantes."
export const RANKING_WINNERS_ERROR_MESSAGE =
  "Não foi possível carregar os campeões das semanas anteriores agora."
export const PROFILE_LOAD_ERROR_MESSAGE =
  "Não foi possível carregar o perfil do estudante agora. Tente novamente em instantes."

/** Um degrau do pódio, sempre na posição real (`student.rank`). */
export interface PodiumSlot<T> {
  /** Posição real exibida no degrau ("2º", "3º", "4º"…). */
  rank: number
  /** Aluno do degrau, ou null no degrau vago. */
  student: T | null
  /** Medalha só para 1º/2º/3º reais; 4º em diante não ganha medalha. */
  medalRank: 1 | 2 | 3 | null
  /** Coroa e destaque de campeão só para o 1º real. */
  isChampion: boolean
  /** Coluna visual (1 = esquerda, 2 = centro, 3 = direita). */
  visualOrder: 1 | 2 | 3
}

/**
 * Monta os degraus do pódio a partir dos alunos ativos já ordenados,
 * SEM renumerar: degrau, medalha, coroa e rótulo seguem a posição real
 * de cada um. Causa do achado: o pódio filtrava os inativos e chamava
 * os três primeiros ativos de 1º/2º/3º fixos — em Questões/Páginas, se o
 * 1º real estava inativo na métrica, o 2º ganhava ouro e coroa.
 *
 * - Com o 1º real presente: visual clássico 2-1-3 (campeão no centro,
 *   segundo melhor à esquerda, terceiro à direita), mesmo que as
 *   posições sejam 1º/3º/4º.
 * - Sem o 1º real (ex.: 2º/3º/4º): ninguém ganha ouro nem coroa e a
 *   ordem visual é a ordem real, da esquerda para a direita — sem
 *   inventar um campeão no centro.
 * - Menos de três ativos: completa com degraus vagos nas posições
 *   seguintes à última exibida, para manter os três degraus.
 */
export function buildPodiumSlots<T extends { rank: number }>(
  students: readonly T[],
): PodiumSlot<T>[] {
  const top = students.slice(0, 3)
  if (top.length === 0) return []

  const ranks: { rank: number; student: T | null }[] = top.map((student) => ({
    rank: student.rank,
    student,
  }))
  let nextRank = (ranks[ranks.length - 1]?.rank ?? 0) + 1
  while (ranks.length < 3) {
    ranks.push({ rank: nextRank, student: null })
    nextRank += 1
  }

  const hasChampion = ranks.some((slot) => slot.rank === 1 && slot.student !== null)
  return ranks.map((slot, index) => {
    let visualOrder: 1 | 2 | 3
    if (!hasChampion) {
      visualOrder = (index + 1) as 1 | 2 | 3
    } else if (slot.rank === 1) {
      visualOrder = 2
    } else if (index === 1 || (index === 0 && ranks[1]?.rank === 1)) {
      // Segundo melhor à esquerda do campeão. (O campeão é sempre o
      // primeiro da lista ordenada, mas a regra não depende disso.)
      visualOrder = 1
    } else {
      visualOrder = 3
    }
    return {
      rank: slot.rank,
      student: slot.student,
      medalRank:
        slot.student !== null && slot.rank >= 1 && slot.rank <= 3
          ? (slot.rank as 1 | 2 | 3)
          : null,
      isChampion: slot.student !== null && slot.rank === 1,
      visualOrder,
    }
  })
}
