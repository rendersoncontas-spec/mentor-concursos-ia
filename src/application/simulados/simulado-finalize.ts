import type { SupabaseClient } from "@supabase/supabase-js"

import type { CorrectedQuestion } from "./simulado-engine"

/**
 * G2.9 + Fase 2A item 1 — persistência da finalização de um simulado do
 * simulador interno.
 *
 * Este é o ÚNICO caminho do código que grava em `question_attempts`
 * (attempt_source = SIMULADO).
 *
 * Caminho correto (migration 20261225_fase2a_simulados_revisao.sql): a RPC
 * `finalize_simulado_atomic` trava a linha do simulado (FOR UPDATE — a mesma
 * trava do autosave) e grava cabeçalho FINISHED + agregação por disciplina +
 * tentativas (com `simulado_id`, índice único parcial
 * (simulado_id, question_id)) numa transação só. Ou entra tudo, ou nada:
 * crash no meio não deixa FINISHED sem tentativas. Se um FINISHED antigo
 * ficou sem tentativas (crash do caminho legado, marcador
 * `attempts_recorded_at` nulo), o retry REPARA: insere só as tentativas que
 * faltam (ON CONFLICT DO NOTHING), regrava a agregação e marca o registro —
 * sem duplicar e sem sobrescrever o `finished_at` original. FINISHED já
 * completo devolve 'already' sem escrever nada; CANCELED nunca vira FINISHED.
 *
 * Enquanto a migration não for aplicada, a RPC não existe (PGRST202/42883) e
 * vale o caminho legado G2.9: transição condicional
 * `UPDATE ... WHERE status = 'IN_PROGRESS'` (só quem muda a linha grava as
 * tentativas) e, se a gravação falhar, o status volta para IN_PROGRESS para
 * o retry. Resíduo conhecido do legado: crash entre o claim e o insert deixa
 * FINISHED sem tentativas e o retry legado não tem como distinguir esse caso
 * de um FINISHED completo (as tentativas antigas não têm simulado_id) — é
 * exatamente o que a migration fecha, inclusive para os casos antigos
 * detectáveis (ver backfill do marcador na migration).
 */

export interface SimuladoAttemptRow {
  user_id: string
  /** Vínculo com o simulado (Fase 2A); null só em chamadas antigas/testes. */
  simulado_id: string | null
  question_id: string
  selected_answer: string
  correct: boolean
  response_time_seconds: number
  confidence_level: number
  review_required: boolean
  mistake_type: null
  attempt_source: "SIMULADO"
}

/**
 * Uma linha por questão RESPONDIDA. Em branco não é tentativa (não é acerto
 * nem erro). `user_id`/`simulado_id` vêm sempre do servidor, nunca do cliente.
 */
export function buildSimuladoAttemptRows(
  corrected: Pick<CorrectedQuestion, "questionId" | "answered" | "isCorrect" | "selectedAnswer" | "responseTimeSeconds">[],
  userId: string,
  simuladoId: string | null = null,
): SimuladoAttemptRow[] {
  return corrected
    .filter((c) => c.answered)
    .map((c) => ({
      user_id: userId,
      simulado_id: simuladoId,
      question_id: c.questionId,
      selected_answer: c.selectedAnswer ?? "",
      correct: c.isCorrect === true,
      response_time_seconds: Math.max(0, Math.round(c.responseTimeSeconds ?? 0)),
      confidence_level: 3,
      review_required: c.isCorrect !== true,
      mistake_type: null,
      attempt_source: "SIMULADO",
    }))
}

export interface FinalizeSimuladoInput {
  userId: string
  simuladoId: string
  /** Status lido no início da requisição. */
  headerStatus: string | null | undefined
  /** Colunas de resultado gravadas junto com status = FINISHED. */
  finishedUpdate: Record<string, unknown> & { status: "FINISHED" }
  disciplineRows: Record<string, unknown>[]
  attempts: SimuladoAttemptRow[]
}

export type FinalizeSimuladoOutcome =
  /** Esta requisição finalizou (ou reparou um FINISHED sem tentativas) e gravou as tentativas. */
  | { status: "FINALIZED"; error: null; warning?: string }
  /** Outra requisição já finalizou por completo, ou o simulado não estava em andamento: nada gravado. */
  | { status: "ALREADY_CLOSED"; error: null }
  /** A gravação falhou; o simulado continua reparável (IN_PROGRESS ou FINISHED sem marcador) e pode ser finalizado de novo. */
  | { status: "FAILED"; error: string }

/** Nome da RPC transacional criada pela migration da Fase 2A. */
export const FINALIZE_SIMULADO_RPC = "finalize_simulado_atomic"

type RpcResult = { data: unknown; error: unknown }

/**
 * `true` só quando a RPC ainda não existe no banco (migration pendente ou
 * schema cache desatualizado) — único erro que autoriza o fallback legado.
 */
export function isFase2aRpcUnavailable(error: unknown, rpcName: string): boolean {
  const err = error as { code?: unknown; message?: unknown } | null
  if (err?.code === "PGRST202" || err?.code === "42883") return true
  const message = typeof err?.message === "string" ? err.message.toLowerCase() : ""
  return (
    message.includes(rpcName) &&
    (message.includes("schema cache") ||
      message.includes("could not find") ||
      message.includes("does not exist"))
  )
}

/**
 * Chama uma RPC da Fase 2A. `unavailable` = migration ainda não aplicada
 * (quem chama decide o fallback); qualquer outro erro NÃO vira fallback —
 * a transação foi desfeita ou o resultado é ambíguo, e repetir a mesma
 * operação é seguro pela idempotência das RPCs.
 */
export async function callFase2aRpc(
  supabase: SupabaseClient,
  rpcName: string,
  args: Record<string, unknown>,
): Promise<{ status: "ok"; data: unknown } | { status: "unavailable" } | { status: "error"; error: unknown }> {
  const rpc = (supabase as { rpc?: unknown }).rpc
  if (typeof rpc !== "function") return { status: "unavailable" }
  const callRpc = rpc as (name: string, args: Record<string, unknown>) => Promise<RpcResult>
  let result: RpcResult
  try {
    result = await callRpc.call(supabase, rpcName, args)
  } catch (err) {
    return { status: "error", error: err }
  }
  if (result.error) {
    if (isFase2aRpcUnavailable(result.error, rpcName)) return { status: "unavailable" }
    return { status: "error", error: result.error }
  }
  return { status: "ok", data: result.data }
}

export async function persistSimuladoFinalization(
  supabase: SupabaseClient,
  input: FinalizeSimuladoInput,
): Promise<FinalizeSimuladoOutcome> {
  const { userId, simuladoId } = input

  // Cancelado/nunca iniciado: leitura pura, nunca vira FINISHED.
  if (input.headerStatus !== "IN_PROGRESS" && input.headerStatus !== "FINISHED") {
    return { status: "ALREADY_CLOSED", error: null }
  }

  // Caminho atômico (Fase 2A). Também é chamado para FINISHED: é o retry
  // que repara um FINISHED sem tentativas; se já está completo, a RPC
  // devolve 'already' sem escrever.
  const rpc = await callFase2aRpc(supabase, FINALIZE_SIMULADO_RPC, {
    p_user_id: userId,
    p_simulado_id: simuladoId,
    p_finished: input.finishedUpdate,
    p_disciplines: input.disciplineRows,
    p_attempts: input.attempts.map((a) => ({ ...a, simulado_id: simuladoId, user_id: userId })),
  })
  if (rpc.status === "ok") {
    if (rpc.data === "finalized" || rpc.data === "repaired") return { status: "FINALIZED", error: null }
    if (rpc.data === "already" || rpc.data === "closed" || rpc.data === "not_found") {
      return { status: "ALREADY_CLOSED", error: null }
    }
    return { status: "FAILED", error: "Não foi possível finalizar o simulado. Tente novamente." }
  }
  if (rpc.status === "error") {
    console.error("[SIMULADO] Erro na finalização atômica:", rpc.error)
    return { status: "FAILED", error: "Não foi possível finalizar o simulado. Tente novamente." }
  }

  // ── Fallback legado (migration pendente) ──────────────────────────────
  // FINISHED no legado: sem simulado_id nas tentativas não dá para saber se
  // faltam tentativas — confirmar sem gravar é o comportamento seguro contra
  // duplicar (o reparo passa a valer com a migration).
  if (input.headerStatus !== "IN_PROGRESS") return { status: "ALREADY_CLOSED", error: null }

  const { data: claimed, error: claimError } = await supabase
    .from("simulados")
    .update(input.finishedUpdate)
    .eq("id", simuladoId)
    .eq("user_id", userId)
    .eq("status", "IN_PROGRESS")
    .select("id")

  if (claimError) {
    return { status: "FAILED", error: "Não foi possível finalizar o simulado. Tente novamente." }
  }
  // Zero linhas: outra requisição chegou antes (ou a RLS não deixou mudar).
  if (!Array.isArray(claimed) || claimed.length === 0) return { status: "ALREADY_CLOSED", error: null }

  const rollbackToInProgress = async (): Promise<boolean> => {
    const { data: rolledBack, error: rollbackError } = await supabase
      .from("simulados")
      .update({ status: "IN_PROGRESS", finished_at: null })
      .eq("id", simuladoId)
      .eq("user_id", userId)
      .eq("status", "FINISHED")
      .select("id")
    return !rollbackError && Array.isArray(rolledBack) && rolledBack.length > 0
  }

  // Agregação por disciplina — delete + insert, reexecutável. A2 frente 5:
  // conferindo erro e linhas — antes era escrita sem nenhuma checagem e a
  // finalização retornava sucesso mesmo sem a agregação gravada.
  const { error: disciplineDeleteError } = await supabase
    .from("simulado_disciplines")
    .delete()
    .eq("simulado_id", simuladoId)
    .eq("user_id", userId)
  let disciplineError: unknown = disciplineDeleteError
  if (!disciplineError && input.disciplineRows.length > 0) {
    const { data: insertedDisciplines, error: disciplineInsertError } = await supabase
      .from("simulado_disciplines")
      .insert(input.disciplineRows)
      .select("discipline_name")
    disciplineError =
      disciplineInsertError ??
      (!insertedDisciplines || insertedDisciplines.length !== input.disciplineRows.length
        ? new Error("agregação por disciplina não gravada por completo")
        : null)
  }
  if (disciplineError) {
    console.error("[SIMULADO] Erro ao gravar agregação por disciplina:", disciplineError)
    if (await rollbackToInProgress()) {
      return {
        status: "FAILED",
        error: "Não foi possível registrar o resultado por matéria. Tente finalizar novamente.",
      }
    }
    return {
      status: "FINALIZED",
      error: null,
      warning: "Simulado finalizado, mas o resultado por matéria pode estar incompleto.",
    }
  }

  if (input.attempts.length > 0) {
    // Legado: simulado_id ainda não existe na tabela — não enviar a coluna.
    const legacyAttempts = input.attempts.map((a) => ({
      user_id: a.user_id,
      question_id: a.question_id,
      selected_answer: a.selected_answer,
      correct: a.correct,
      response_time_seconds: a.response_time_seconds,
      confidence_level: a.confidence_level,
      review_required: a.review_required,
      mistake_type: a.mistake_type,
      attempt_source: a.attempt_source,
    }))
    const { data: insertedAttempts, error: attemptsError } = await supabase
      .from("question_attempts")
      .insert(legacyAttempts)
      .select("question_id")
    const attemptsIncomplete =
      !attemptsError && (!insertedAttempts || insertedAttempts.length !== input.attempts.length)
    if (attemptsError || attemptsIncomplete) {
      console.error("[SIMULADO] Erro ao registrar tentativas:", attemptsError)
      // Devolve o simulado ao estado anterior para que a finalização possa
      // ser repetida sem perder as respostas (que continuam em simulado_questions).
      if (await rollbackToInProgress()) {
        return {
          status: "FAILED",
          error: "Não foi possível registrar as respostas do simulado. Tente finalizar novamente.",
        }
      }
      // Nem gravar nem voltar atrás: sucesso parcial honesto (warning),
      // não erro que faça finalizar de novo e duplicar tentativas.
      return {
        status: "FINALIZED",
        error: null,
        warning: "Simulado finalizado, mas nem todas as respostas entraram nas estatísticas.",
      }
    }
  }

  return { status: "FINALIZED", error: null }
}
