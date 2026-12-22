/**
 * A1 (números honestos) — FONTE ÚNICA das contas de métricas.
 *
 * Dashboard, Disciplinas, Histórico, Estatísticas e Mentor calculam tempo,
 * questões e percentual AQUI, nunca com fórmula própria na tela/serviço.
 * O escopo de cada número (usuário × concurso ativo) continua em
 * `data-scope.ts` (P0); este módulo é a aritmética dentro desse escopo.
 *
 * Definições únicas:
 * - Contagem (questões, acertos, páginas, minutos): inteiro >= 0.
 *   Valor ausente, não numérico, NaN/Infinity ou negativo vira 0;
 *   fracionário arredonda (Math.round) — a mesma regra do motor de
 *   Estatísticas (`safeInt`), agora para todas as telas.
 * - Tempo de estudo de uma sessão: `duration_minutes` (inteiro >= 0),
 *   concluída ou não. `active_minutes`/`imported_seconds` NÃO substituem
 *   a duração: são detalhe da sessão, não outra definição de tempo.
 * - Questões: `question_attempts` (1 linha = 1 questão) MAIS o metadata
 *   `questions_answered`/`questions_correct` das sessões, somados da
 *   mesma forma em todo lugar, com acertos limitados às respondidas em
 *   CADA sessão (erros nunca negativos, acurácia nunca acima de 100%).
 * - Percentual exibido: inteiro (Math.round). Sem base (denominador 0)
 *   o percentual é `null` e a tela mostra "—", nunca "0%". Com base,
 *   0% continua 0% (ex.: 0 acertos em 10 questões).
 * - Disciplina: alias e canônica são a MESMA disciplina
 *   (`discipline-identity.ts`); agrupar sempre pela identidade canônica.
 *   Cartões de disciplina mantêm o histórico global por disciplina;
 *   progresso de tópicos é do concurso ativo (decisão do Renderson, P0).
 */

import {
  canonicalIdOf,
  type DisciplineIdentitySnapshot,
} from "@/domain/disciplines/discipline-identity"

/** Contagem honesta: inteiro >= 0; lixo/NaN/negativo vira 0. */
export function clampCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.round(n))
}

/** Tempo de estudo de uma sessão, em minutos: só `duration_minutes`. */
export function sessionMinutes(durationMinutes: unknown): number {
  return clampCount(durationMinutes)
}

/** Soma de tempo de sessões pela definição única. */
export function sumSessionMinutes(
  sessions: readonly { duration_minutes?: unknown; durationMinutes?: unknown }[],
): number {
  return sessions.reduce(
    (acc, s) => acc + sessionMinutes(s.duration_minutes ?? s.durationMinutes),
    0,
  )
}

export interface QuestionTotals {
  answered: number
  correct: number
  wrong: number
  /** Inteiro 0–100, ou null sem base (nenhuma questão) → tela mostra "—". */
  accuracyPercentage: number | null
}

/** Percentual inteiro com clamp; null quando não há base. */
export function percentOf(part: unknown, total: unknown): number | null {
  const denominator = clampCount(total)
  if (denominator === 0) return null
  const numerator = Math.min(denominator, clampCount(part))
  return Math.round((numerator / denominator) * 100)
}

/** Acurácia exibida: mesma conta de `percentOf`, nomeada para as telas. */
export function accuracyPercentage(correct: unknown, answered: unknown): number | null {
  return percentOf(correct, answered)
}

function totalsOf(answered: number, correct: number): QuestionTotals {
  const safeAnswered = clampCount(answered)
  const safeCorrect = Math.min(safeAnswered, clampCount(correct))
  return {
    answered: safeAnswered,
    correct: safeCorrect,
    wrong: safeAnswered - safeCorrect,
    accuracyPercentage: accuracyPercentage(safeCorrect, safeAnswered),
  }
}

/** Questões de UMA sessão (metadata), com acertos limitados às respondidas. */
export function sessionQuestionTotals(
  metadata: Record<string, unknown> | null | undefined,
): QuestionTotals {
  return totalsOf(
    clampCount(metadata?.["questions_answered"]),
    clampCount(metadata?.["questions_correct"]),
  )
}

/**
 * A soma única de questões: tentativas da plataforma + metadata das sessões.
 * É esta função que Dashboard, Disciplinas, Estatísticas e Mentor usam
 * para o mesmo total; o Histórico soma só o metadata das sessões filtradas
 * (attempts vazia), pela mesma conta.
 */
export function combineQuestionTotals(
  attempts: readonly { correct?: unknown }[],
  sessionMetadatas: readonly (Record<string, unknown> | null | undefined)[],
): QuestionTotals {
  let answered = attempts.length
  let correct = attempts.filter(
    (a) => a.correct === true || a.correct === 1 || a.correct === "true",
  ).length
  for (const metadata of sessionMetadatas) {
    const session = sessionQuestionTotals(metadata)
    answered += session.answered
    correct += session.correct
  }
  return totalsOf(answered, correct)
}

/**
 * Agrupa questões/minutos por disciplina na identidade canônica: linhas do
 * alias e da canônica caem no MESMO grupo (nunca contam como duas).
 */
export function groupByCanonicalDiscipline<
  T extends { disciplineId: string | null | undefined },
>(rows: readonly T[], identity: DisciplineIdentitySnapshot | null | undefined): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    if (!row.disciplineId) continue
    const root = canonicalIdOf(identity, row.disciplineId)
    const list = groups.get(root)
    if (list) list.push(row)
    else groups.set(root, [row])
  }
  return groups
}

/**
 * Texto do percentual: "—" sem base; com base, pt-BR (decimal com vírgula,
 * no máximo 1 casa; inteiro sem casa). Valor não finito também é "—".
 */
export function formatPercentOrDash(
  value: number | null | undefined,
  hasBase = true,
): string {
  if (!hasBase || value === null || value === undefined || !Number.isFinite(value)) return "—"
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
}
