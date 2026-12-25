/**
 * Fase 3C (números honestos 2) — questões, sessões e último estudo REAIS
 * do Edital verticalizado, por disciplina (e por tópico quando a sessão
 * nomeia o tópico).
 *
 * Antes, a tela somava os campos `correct/wrong/questions/lastStudy/
 * studyCount` gravados no JSON dos tópicos — campos que nascem zerados
 * (tópico novo, assunto importado do edital) e que nenhum registro de
 * estudo atualiza. Resultado ao vivo: Edital zerado contra Disciplinas
 * mostrando 10 questões (8 acertos / 2 erros) na mesma disciplina.
 *
 * Escopo (P0, decisão preservada): o histórico é GLOBAL por disciplina
 * (alias e canônica são a mesma disciplina, como nos cartões de
 * Disciplinas); os tópicos continuam sendo os do concurso ativo. Nas
 * linhas, só entram sessões atribuíveis ao tópico (metadata
 * `topic_name` casando com o título, ou `topic_id`); o cabeçalho da
 * disciplina soma TODAS as sessões/tentativas dela — por isso o total
 * do cabeçalho pode ser maior que a soma das linhas, e a tela diz isso.
 *
 * A aritmética de questões é a conta única de `metrics.ts`
 * (`combineQuestionTotals`: tentativas da plataforma + metadata das
 * sessões), a mesma dos cartões de Disciplinas — os dois números têm
 * que bater para a mesma disciplina.
 */

import {
  combineQuestionTotals,
  sessionQuestionTotals,
} from "../study-analytics/metrics"

export interface EditalTopicStudyStats {
  correct: number
  wrong: number
  questions: number
  /** Inteiro 0–100, ou null sem questões (tela mostra "—", nunca 0%). */
  accuracy: number | null
  /** dd/mm/aaaa (America/Sao_Paulo) da última sessão do tópico, ou null. */
  lastStudy: string | null
  studyCount: number
}

export interface EditalDisciplineStudyStats {
  correct: number
  wrong: number
  questions: number
  accuracy: number | null
  /** Sessões registradas na disciplina (histórico global). */
  sessions: number
  /** dd/mm/aaaa (America/Sao_Paulo) do último estudo, ou null. */
  lastStudy: string | null
  /** Por id do tópico do edital (só sessões atribuíveis ao tópico). */
  topics: Record<string, EditalTopicStudyStats>
}

export interface EditalStudyStatsDisciplineInput {
  disciplineId: string
  topics: readonly { id: string; title: string }[]
}

export interface EditalStudyStatsAttemptInput {
  disciplineId: string | null | undefined
  correct?: unknown
  answeredAt?: string | null
}

export interface EditalStudyStatsSessionInput {
  disciplineId: string | null | undefined
  startedAt?: string | null
  metadata?: Record<string, unknown> | null
}

/**
 * Chave de casamento tópico da sessão × tópico do edital: sem acento,
 * sem caixa, pontuação vira espaço. "Controle de Constitucionalidade"
 * casa com "controle  de constitucionalidade!", mas não com outro
 * tópico que só compartilha palavras.
 */
export function normalizeEditalTopicKey(value: unknown): string {
  if (typeof value !== "string") return ""
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

const lastStudyFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "America/Sao_Paulo",
})

/** ISO → dd/mm/aaaa em São Paulo; inválido/ausente → null (nunca "Invalid Date"). */
export function formatEditalLastStudy(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return lastStudyFormatter.format(date)
}

function laterIso(a: string | null, b: string | null | undefined): string | null {
  if (!b || Number.isNaN(new Date(b).getTime())) return a
  if (!a) return b
  return new Date(b).getTime() > new Date(a).getTime() ? b : a
}

/**
 * Agrega o histórico real nas disciplinas do edital.
 *
 * `canonicalize` resolve alias → canônica (identidade de disciplinas);
 * sem ele, cada id é a própria identidade. O resultado é chaveado pelo
 * `disciplineId` de entrada: se alias e canônica aparecem como duas
 * linhas do edital, as duas mostram o mesmo histórico da identidade —
 * nunca metade em cada uma.
 */
export function aggregateEditalStudyStats(input: {
  disciplines: readonly EditalStudyStatsDisciplineInput[]
  attempts: readonly EditalStudyStatsAttemptInput[]
  sessions: readonly EditalStudyStatsSessionInput[]
  canonicalize?: (disciplineId: string) => string
}): Record<string, EditalDisciplineStudyStats> {
  const canonicalize = input.canonicalize ?? ((id: string) => id)

  const attemptsByRoot = new Map<string, EditalStudyStatsAttemptInput[]>()
  for (const attempt of input.attempts) {
    if (!attempt.disciplineId) continue
    const root = canonicalize(attempt.disciplineId)
    const list = attemptsByRoot.get(root)
    if (list) list.push(attempt)
    else attemptsByRoot.set(root, [attempt])
  }

  const sessionsByRoot = new Map<string, EditalStudyStatsSessionInput[]>()
  for (const session of input.sessions) {
    if (!session.disciplineId) continue
    const root = canonicalize(session.disciplineId)
    const list = sessionsByRoot.get(root)
    if (list) list.push(session)
    else sessionsByRoot.set(root, [session])
  }

  const out: Record<string, EditalDisciplineStudyStats> = {}
  for (const discipline of input.disciplines) {
    const root = canonicalize(discipline.disciplineId)
    const attempts = attemptsByRoot.get(root) ?? []
    const sessions = sessionsByRoot.get(root) ?? []

    // Mesma conta do cartão de Disciplinas: tentativas + metadata.
    const totals = combineQuestionTotals(
      attempts,
      sessions.map((s) => s.metadata),
    )

    let lastStudyIso: string | null = null
    for (const session of sessions) lastStudyIso = laterIso(lastStudyIso, session.startedAt)
    for (const attempt of attempts) lastStudyIso = laterIso(lastStudyIso, attempt.answeredAt)

    const topics: Record<string, EditalTopicStudyStats> = {}
    for (const topic of discipline.topics) {
      const topicKey = normalizeEditalTopicKey(topic.title)
      const topicSessions = sessions.filter((session) => {
        const metadata = session.metadata ?? {}
        const topicId = metadata["topic_id"] ?? metadata["edital_topic_id"]
        if (typeof topicId === "string" && topicId.trim() !== "") {
          return topicId.trim() === topic.id
        }
        return topicKey !== "" && normalizeEditalTopicKey(metadata["topic_name"]) === topicKey
      })
      // Linha do tópico: só o metadata das sessões atribuíveis a ele
      // (tentativa da plataforma não carrega o tópico do edital).
      let answered = 0
      let correct = 0
      let topicLastIso: string | null = null
      for (const session of topicSessions) {
        const sessionTotals = sessionQuestionTotals(session.metadata)
        answered += sessionTotals.answered
        correct += sessionTotals.correct
        topicLastIso = laterIso(topicLastIso, session.startedAt)
      }
      topics[topic.id] = {
        correct,
        wrong: answered - correct,
        questions: answered,
        accuracy: answered > 0 ? Math.round((correct / answered) * 100) : null,
        lastStudy: formatEditalLastStudy(topicLastIso),
        studyCount: topicSessions.length,
      }
    }

    out[discipline.disciplineId] = {
      correct: totals.correct,
      wrong: totals.wrong,
      questions: totals.answered,
      accuracy: totals.accuracyPercentage,
      sessions: sessions.length,
      lastStudy: formatEditalLastStudy(lastStudyIso),
      topics,
    }
  }
  return out
}
