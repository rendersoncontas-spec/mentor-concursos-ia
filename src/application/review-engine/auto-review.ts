// ============================================================================
// P1 item 6 — geração AUTOMÁTICA de revisões a partir de estudo e de erros.
//
// Contexto: a antiga decisão D2 dizia "estudo não cria revisão; a criação é
// manual". A auditoria de 21/12/2026 mostrou o efeito prático: sessões com
// erros e simulado registrado, e a fila de Revisões vazia — com a própria
// tela admitindo "Nada é agendado automaticamente". O item 6 da P1 manda
// gerar automaticamente; este módulo é o único ponto que faz isso, e os
// testes que travavam a D2 foram corrigidos documentando a troca.
//
// Regra (a mesma que a tela de Revisões passa a anunciar):
//   • sessão de estudo salva → o conteúdo estudado entra na revisão,
//     vencendo em 24h;
//   • erros (sessão com questões erradas ou matéria de simulado com
//     wrongCount > 0) → o item é criado vencendo em 24h ou, se já existir e
//     estiver ativo com vencimento mais longe, é ANTECIPADO para 24h;
//   • matéria de simulado sem erro não cria nada (simulado mede, não estuda);
//   • depois da primeira revisão, quem agenda é o FSRS, pela resposta do
//     aluno — esta regra só decide a entrada e a antecipação por erro novo.
//
// Unidade do item: se o nome do tópico casa EXATAMENTE (sem acento/caixa) com
// um único tópico do customEdital do concurso ativo (A2: tópico criado/
// importado pelo aluno, ex.: sessão pelo plano) ou com um único
// tópico/subtópico do catálogo global daquela disciplina, o item é desse
// conteúdo. Sem casamento único — tópico livre digitado, simulado manual que
// só conhece a matéria — o item é da DISCIPLINA (source_type DISCIPLINE, um
// por disciplina e usuário): nunca some em silêncio e nunca se inventa um
// tópico. Se o item do tópico do aluno não puder ser gravado (ex.: migration
// do CUSTOM_TOPIC ainda não aplicada), cai para o item da disciplina.
//
// Garantias:
//   • sem duplicar: a unicidade (user_id, source_type, source_id) de
//     review_items é a trava; corrida vira "já existia";
//   • usuário/concurso: tudo filtra por user_id e, havendo concurso ativo,
//     a disciplina precisa estar no escopo dele (data-scope.ts, P0);
//   • item suspenso/arquivado pelo aluno NÃO é reativado nem antecipado;
//   • best-effort: falha aqui NUNCA derruba o salvamento da sessão/simulado
//     (quem chama já gravou o fato principal); o erro é logado e devolvido
//     no resultado, nunca engolido em silêncio.
// ============================================================================

import { isUserDisciplineInScope } from "@/application/study-analytics/data-scope"
import type { ReviewSourceType } from "@/domain/reviews/models"
import { reviewScheduler } from "@/infrastructure/reviews/fsrs-scheduler"

import * as repo from "./review.repository"

type Supabase = repo.Supabase

/** Primeira revisão automática: 24h depois do estudo/erro. */
export const AUTO_REVIEW_DELAY_MS = 24 * 60 * 60 * 1000

export function autoReviewDueAt(nowIso: string): string {
  return new Date(new Date(nowIso).getTime() + AUTO_REVIEW_DELAY_MS).toISOString()
}

/** Nome comparável: sem acento, minúsculo, só letras/números/espaço. */
export function normalizeReviewName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
}

export interface AutoReviewInput {
  disciplineId: string
  /** Nome do tópico estudado/errado, quando a origem o conhece. */
  topicName?: string | null
  /** Questões erradas neste evento (0 = sem erro conhecido). */
  wrongCount: number
  /** true quando houve estudo do conteúdo (sessão); false em simulado. */
  studied: boolean
  nowIso: string
}

export interface AutoReviewOutcome {
  status: "created" | "pulled-forward" | "already-scheduled" | "skipped"
  sourceType: ReviewSourceType | null
  sourceId: string | null
  dueAt: string | null
  /** Motivo legível quando status = "skipped" (ou detalhe do erro). */
  reason: string | null
}

function skipped(reason: string): AutoReviewOutcome {
  return { status: "skipped", sourceType: null, sourceId: null, dueAt: null, reason }
}

/**
 * Escopo do concurso ativo (P0/data-scope): havendo concurso ativo, só entra
 * disciplina vinculada a ele; linha legada sem target_id não entra. Sem
 * concurso ativo — ou sem conseguir ler o escopo — vale o escopo do usuário
 * (a sessão/simulado já é dele; travar a geração por falha de leitura do
 * escopo recriaria a fila vazia da auditoria).
 *
 * A2: disciplina presente no customEdital do concurso ativo TAMBÉM está no
 * escopo (é o edital do aluno naquele concurso — data-scope.ts). Sem isso,
 * sessão pelo plano numa disciplina do customEdital cuja linha em
 * user_disciplines é legada (target_id nulo) ou de outro concurso era
 * descartada em silêncio, mesmo sendo exatamente o conteúdo do plano.
 */
async function disciplineInScope(
  supabase: Supabase,
  userId: string,
  disciplineId: string,
  active: repo.ActiveCustomEdital | null,
): Promise<boolean> {
  if (!active) return true
  if (Object.prototype.hasOwnProperty.call(active.customEdital, disciplineId)) return true

  const { data: rows, error } = await supabase
    .from("user_disciplines")
    .select("target_id")
    .eq("user_id", userId)
    .eq("discipline_id", disciplineId)
    .limit(50)
  if (error || !rows) return true
  return (rows as Record<string, unknown>[]).some((row) =>
    isUserDisciplineInScope(
      row["target_id"] === null || row["target_id"] === undefined
        ? null
        : String(row["target_id"]),
      active.targetId,
    ),
  )
}

interface ResolvedSource {
  sourceType: ReviewSourceType
  sourceId: string
  disciplineId: string
}

/**
 * Conteúdo com nome exatamente igual (normalizado) e único na disciplina:
 * primeiro o tópico do aluno no customEdital do concurso ativo (A2 — é dele
 * que a sessão pelo plano fala), depois tópico/subtópico do catálogo global;
 * qualquer ambiguidade ou ausência (tópico livre) cai para a própria
 * disciplina. A disciplina precisa existir no catálogo visível ao usuário.
 */
async function resolveSource(
  supabase: Supabase,
  disciplineId: string,
  topicName: string | null | undefined,
  active: repo.ActiveCustomEdital | null,
): Promise<ResolvedSource | null> {
  const { data: discipline } = await supabase
    .from("disciplines")
    .select("id")
    .eq("id", disciplineId)
    .maybeSingle()
  if (!discipline) return null

  const fallback: ResolvedSource = {
    sourceType: "DISCIPLINE",
    sourceId: disciplineId,
    disciplineId,
  }
  const wanted = topicName ? normalizeReviewName(topicName.split("›").pop() ?? topicName) : ""
  if (!wanted) return fallback

  // A2: tópico do aluno (customEdital do concurso ativo) tem prioridade —
  // sessão pelo plano nomeia esse tópico, que pode nem existir no catálogo
  // global. Casamento ambíguo no customEdital não inventa: segue para o
  // catálogo global e, sem casamento único lá, para a disciplina.
  const customMatches = (active?.customEdital[disciplineId] ?? []).filter(
    (topic) => normalizeReviewName(topic.title) === wanted,
  )
  if (customMatches.length === 1 && customMatches[0]) {
    return { sourceType: "CUSTOM_TOPIC", sourceId: customMatches[0].id, disciplineId }
  }

  const { data: topics, error } = await supabase
    .from("topics")
    .select("id, name, discipline_id")
    .eq("discipline_id", disciplineId)
    .limit(500)
  if (error || !topics || topics.length === 0) return fallback

  const topicRows = topics as Record<string, unknown>[]
  const topicMatches = topicRows.filter(
    (row) => normalizeReviewName(String(row["name"] ?? "")) === wanted,
  )
  if (topicMatches.length === 1) {
    return {
      sourceType: "EDITAL_TOPIC",
      sourceId: String(topicMatches[0]?.["id"] ?? ""),
      disciplineId,
    }
  }
  if (topicMatches.length > 1) return fallback

  const topicIds = topicRows.map((row) => String(row["id"] ?? "")).filter(Boolean).slice(0, 900)
  if (topicIds.length === 0) return fallback
  const { data: subtopics, error: subError } = await supabase
    .from("subtopics")
    .select("id, name, topic_id")
    .in("topic_id", topicIds)
    .limit(1000)
  if (subError || !subtopics) return fallback
  const subMatches = (subtopics as Record<string, unknown>[]).filter(
    (row) => normalizeReviewName(String(row["name"] ?? "")) === wanted,
  )
  if (subMatches.length === 1) {
    return {
      sourceType: "EDITAL_SUBTOPIC",
      sourceId: String(subMatches[0]?.["id"] ?? ""),
      disciplineId,
    }
  }
  return fallback
}

/**
 * Garante o item de revisão de um evento de estudo/erro. Nunca lança:
 * qualquer falha vira status "skipped" com o motivo (e log no servidor).
 */
export async function ensureAutoReview(
  supabase: Supabase,
  userId: string,
  input: AutoReviewInput,
): Promise<AutoReviewOutcome> {
  const outcome = await ensureAutoReviewOnce(supabase, userId, input, false)
  // A2: geração que não aconteceu nunca some em silêncio — quem chama ignora
  // o retorno (best-effort), então o motivo vai para o log do servidor.
  // Exceções são os casos esperados: sem estudo/erro e item que o aluno
  // suspendeu/arquivou de propósito.
  if (
    outcome.status === "skipped" &&
    outcome.reason &&
    !outcome.reason.startsWith("sem estudo") &&
    !outcome.reason.startsWith("item suspenso")
  ) {
    console.warn("[Revisões] Geração automática não criou item:", outcome.reason, {
      disciplineId: input.disciplineId,
      topicName: input.topicName ?? null,
    })
  }
  return outcome
}

async function ensureAutoReviewOnce(
  supabase: Supabase,
  userId: string,
  input: AutoReviewInput,
  retriedAfterDuplicate: boolean,
): Promise<AutoReviewOutcome> {
  try {
    const disciplineId = input.disciplineId?.trim()
    if (!userId || !disciplineId) return skipped("sem usuário ou disciplina")
    if (!input.studied && !(input.wrongCount > 0)) {
      return skipped("sem estudo e sem erros: nada a revisar")
    }
    if (Number.isNaN(new Date(input.nowIso).getTime())) return skipped("instante inválido")

    const active = await repo.loadActiveCustomEdital(supabase, userId)
    if (!(await disciplineInScope(supabase, userId, disciplineId, active))) {
      return skipped("disciplina fora do concurso ativo")
    }

    const resolved = await resolveSource(supabase, disciplineId, input.topicName, active)
    if (!resolved || !resolved.sourceId) return skipped("disciplina não encontrada no catálogo")

    const dueAt = autoReviewDueAt(input.nowIso)
    // A2: se o item do tópico do aluno não puder ser gravado (migration do
    // CUSTOM_TOPIC pendente, source_id ainda uuid), a segunda tentativa é o
    // item da disciplina — a revisão existe, só menos específica. Nunca
    // some em silêncio por causa do tipo novo.
    const attempts: ResolvedSource[] =
      resolved.sourceType === "CUSTOM_TOPIC"
        ? [resolved, { sourceType: "DISCIPLINE", sourceId: disciplineId, disciplineId }]
        : [resolved]
    for (const source of attempts) {
    const existing = await repo.findItemBySource(supabase, userId, source.sourceType, source.sourceId)
    if (existing) {
      if (existing.suspendedAt || existing.archivedAt) {
        return {
          status: "skipped",
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          dueAt: existing.memory.dueAt,
          reason: "item suspenso/arquivado pelo aluno: respeitado",
        }
      }
      // Erro novo antecipa; estudo sem erro não destrói o espaçamento do FSRS.
      if (input.wrongCount > 0) {
        const pulled = await repo.pullForwardDue(supabase, userId, existing.id, dueAt, input.nowIso)
        return {
          status: pulled ? "pulled-forward" : "already-scheduled",
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          dueAt: pulled ? dueAt : existing.memory.dueAt,
          reason: null,
        }
      }
      return {
        status: "already-scheduled",
        sourceType: source.sourceType,
        sourceId: source.sourceId,
        dueAt: existing.memory.dueAt,
        reason: null,
      }
    }

    const inserted = await repo.insertItem(supabase, {
      userId,
      disciplineId: source.disciplineId,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      // Nasce NEW como qualquer item, mas vencendo em 24h (não agora: o aluno
      // acabou de estudar/errar; a primeira revisão é no dia seguinte).
      memory: { ...reviewScheduler.newMemory(input.nowIso), dueAt, scheduledDays: 1 },
      nowIso: input.nowIso,
    })
    if (inserted.duplicate) {
      // Corrida com outro salvamento: o item existe, vale a regra do
      // existente — uma única retentativa, nunca recursão infinita.
      if (retriedAfterDuplicate) return skipped("item já existia (corrida de salvamento)")
      return ensureAutoReviewOnce(supabase, userId, input, true)
    }
    if (inserted.error || !inserted.item) {
      const reason = inserted.error ?? "erro ao criar item de revisão"
      if (source !== attempts[attempts.length - 1]) {
        console.warn(
          "[Revisões] Item do tópico do aluno não gravou; usando item da disciplina:",
          reason,
        )
        continue
      }
      console.error("[Revisões] Geração automática falhou:", reason)
      return { ...skipped(reason), sourceType: source.sourceType, sourceId: source.sourceId }
    }
    return {
      status: "created",
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      dueAt,
      reason: null,
    }
    }
    return skipped("erro ao criar item de revisão")
  } catch (err) {
    const reason = err instanceof Error ? err.message : "erro inesperado"
    console.error("[Revisões] Geração automática falhou:", err)
    return skipped(reason)
  }
}

/**
 * Vários eventos de uma vez (matérias de um simulado, tópicos errados):
 * deduplica por disciplina+tópico somando o maior wrongCount, para o mesmo
 * simulado não disparar a mesma garantia várias vezes.
 */
export async function ensureAutoReviews(
  supabase: Supabase,
  userId: string,
  inputs: AutoReviewInput[],
): Promise<AutoReviewOutcome[]> {
  const byKey = new Map<string, AutoReviewInput>()
  for (const input of inputs) {
    const key = `${input.disciplineId}::${normalizeReviewName(input.topicName ?? "")}`
    const prev = byKey.get(key)
    if (!prev) byKey.set(key, { ...input })
    else {
      prev.wrongCount = Math.max(prev.wrongCount, input.wrongCount)
      prev.studied = prev.studied || input.studied
    }
  }
  const outcomes: AutoReviewOutcome[] = []
  for (const input of byKey.values()) {
    outcomes.push(await ensureAutoReview(supabase, userId, input))
  }
  return outcomes
}
