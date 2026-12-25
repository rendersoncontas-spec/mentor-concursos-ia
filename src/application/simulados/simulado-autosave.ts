import type { SupabaseClient } from "@supabase/supabase-js"

import { callFase2aRpc } from "./simulado-finalize"

/**
 * Fase 2A item 1 — salvamento automático das respostas do simulador.
 *
 * Antes: conferia `status = IN_PROGRESS` numa leitura e depois fazia
 * UPSERT por (simulado_id, order_index) com o question_id vindo do cliente.
 * Duas falhas de integridade:
 *   - corrida com a finalização: o simulado finalizava entre a conferência
 *     e o upsert, e o autosave gravava DEPOIS de finalizado (resposta que a
 *     correção/tentativas nunca viram, ou que muda o resultado já gravado);
 *   - troca de questão: um lote com outro question_id no mesmo order_index
 *     substituía a questão da sessão (upsert), em vez de só atualizar a
 *     resposta da questão que já estava naquela posição.
 *
 * Caminho correto (migration 20261225_fase2a_simulados_revisao.sql): a RPC
 * `save_simulado_answers_atomic` trava a linha do simulado (FOR UPDATE — a
 * mesma trava da finalização, então autosave e finalizar serializam), exige
 * IN_PROGRESS, exige que cada (order_index, question_id) do lote já exista
 * exatamente assim em simulado_questions e só então atualiza
 * resposta/marcação/tempo. Lote inválido ou simulado encerrado: nada grava.
 *
 * Fallback legado (migration pendente): mesma validação em código — lê as
 * questões atuais, recusa qualquer troca de questão, atualiza linha a linha
 * filtrando por (simulado_id, order_index, question_id) e reconfere o status
 * ao final, restaurando os valores anteriores se o simulado encerrou no meio
 * do caminho. Resíduo do legado: a janela entre atualizar e reconferir não é
 * uma transação — só a RPC fecha a corrida por completo.
 */

export interface AnswerSaveBatchItem {
  orderIndex: number
  questionId: string
  selected: string | null
  marked: boolean
  responseTimeSeconds: number | null
}

export interface SaveSimuladoAnswersResult {
  /** Linhas efetivamente gravadas (para a conferência de sucesso da action). */
  savedRows: { order_index: number }[]
  /** Linhas esperadas: order_index distintos do lote. */
  expectedRows: number
  error: string | null
}

/** Nome da RPC transacional criada pela migration da Fase 2A. */
export const SAVE_SIMULADO_ANSWERS_RPC = "save_simulado_answers_atomic"

const CLOSED_ERROR = "Simulado não encontrado ou já finalizado."
const MISMATCH_ERROR = "As questões do simulado mudaram. Recarregue a tela para continuar."

/** Lote válido e deduplicado por order_index (vale o último item da posição). */
function normalizeBatch(batch: AnswerSaveBatchItem[]): AnswerSaveBatchItem[] | null {
  const byIndex = new Map<number, AnswerSaveBatchItem>()
  for (const item of batch) {
    if (
      !Number.isInteger(item.orderIndex) ||
      item.orderIndex < 0 ||
      typeof item.questionId !== "string" ||
      item.questionId.length === 0 ||
      typeof item.marked !== "boolean" ||
      (item.selected !== null && typeof item.selected !== "string") ||
      (item.responseTimeSeconds !== null &&
        (typeof item.responseTimeSeconds !== "number" || !Number.isFinite(item.responseTimeSeconds)))
    ) {
      return null
    }
    byIndex.set(item.orderIndex, {
      ...item,
      responseTimeSeconds:
        item.responseTimeSeconds === null ? null : Math.max(0, Math.round(item.responseTimeSeconds)),
    })
  }
  return [...byIndex.values()].sort((a, b) => a.orderIndex - b.orderIndex)
}

export async function saveSimuladoAnswers(
  supabase: SupabaseClient,
  userId: string,
  simuladoId: string,
  batch: AnswerSaveBatchItem[],
): Promise<SaveSimuladoAnswersResult> {
  const items = normalizeBatch(batch)
  if (!items) return { savedRows: [], expectedRows: 0, error: "Respostas inválidas." }
  const expectedRows = items.length
  if (expectedRows === 0) return { savedRows: [], expectedRows: 0, error: null }

  const rpc = await callFase2aRpc(supabase, SAVE_SIMULADO_ANSWERS_RPC, {
    p_user_id: userId,
    p_simulado_id: simuladoId,
    p_batch: items.map((b) => ({
      order_index: b.orderIndex,
      question_id: b.questionId,
      selected_answer: b.selected ?? null,
      is_marked: b.marked,
      answered: b.selected !== null,
      response_time_seconds: b.responseTimeSeconds ?? null,
    })),
  })
  if (rpc.status === "ok") {
    if (rpc.data === "saved") {
      return { savedRows: items.map((b) => ({ order_index: b.orderIndex })), expectedRows, error: null }
    }
    if (rpc.data === "closed") return { savedRows: [], expectedRows, error: CLOSED_ERROR }
    if (rpc.data === "mismatch") return { savedRows: [], expectedRows, error: MISMATCH_ERROR }
    return { savedRows: [], expectedRows, error: "Erro ao salvar as respostas. Tente novamente." }
  }
  if (rpc.status === "error") {
    console.error("[SIMULADO] Erro no autosave atômico:", rpc.error)
    return { savedRows: [], expectedRows, error: "Erro ao salvar as respostas. Tente novamente." }
  }

  // ── Fallback legado (migration pendente) ──────────────────────────────
  const { data: owner } = await supabase
    .from("simulados")
    .select("id")
    .eq("id", simuladoId)
    .eq("user_id", userId)
    .eq("status", "IN_PROGRESS")
    .single()
  if (!owner) return { savedRows: [], expectedRows, error: CLOSED_ERROR }

  // Estado atual das posições do lote: a questão de cada posição é a que já
  // está gravada — o lote só pode mudar resposta/marcação/tempo dela.
  const { data: currentRows, error: currentError } = await supabase
    .from("simulado_questions")
    .select("order_index, question_id, selected_answer, is_marked, answered, response_time_seconds")
    .eq("simulado_id", simuladoId)
    .eq("user_id", userId)
    .in(
      "order_index",
      items.map((b) => b.orderIndex),
    )
  if (currentError) return { savedRows: [], expectedRows, error: "Erro ao salvar as respostas. Tente novamente." }
  const currentByIndex = new Map(
    (currentRows ?? []).map((r) => [Number(r.order_index), r as Record<string, unknown>]),
  )
  for (const item of items) {
    const current = currentByIndex.get(item.orderIndex)
    if (!current || current["question_id"] !== item.questionId) {
      return { savedRows: [], expectedRows, error: MISMATCH_ERROR }
    }
  }

  const savedRows: { order_index: number }[] = []
  for (const item of items) {
    const { data: updated, error } = await supabase
      .from("simulado_questions")
      .update({
        selected_answer: item.selected ?? null,
        is_marked: item.marked,
        answered: item.selected !== null,
        response_time_seconds: item.responseTimeSeconds ?? null,
      })
      .eq("simulado_id", simuladoId)
      .eq("user_id", userId)
      .eq("order_index", item.orderIndex)
      .eq("question_id", item.questionId)
      .select("order_index")
    if (error || !updated || updated.length !== 1) {
      return { savedRows, expectedRows, error: "Nem todas as respostas foram salvas. Tente novamente." }
    }
    savedRows.push({ order_index: item.orderIndex })
  }

  // O simulado encerrou enquanto salvávamos? Restaura os valores anteriores
  // (só onde o valor atual ainda é o que acabamos de gravar) e reporta erro:
  // autosave nunca fica gravado depois de finalizado.
  const { data: stillOpen } = await supabase
    .from("simulados")
    .select("id")
    .eq("id", simuladoId)
    .eq("user_id", userId)
    .eq("status", "IN_PROGRESS")
    .maybeSingle()
  if (!stillOpen) {
    for (const item of items) {
      const before = currentByIndex.get(item.orderIndex)
      if (!before) continue
      await supabase
        .from("simulado_questions")
        .update({
          selected_answer: (before["selected_answer"] as string | null) ?? null,
          is_marked: before["is_marked"] === true,
          answered: before["answered"] === true,
          response_time_seconds:
            before["response_time_seconds"] === null || before["response_time_seconds"] === undefined
              ? null
              : Number(before["response_time_seconds"]),
        })
        .eq("simulado_id", simuladoId)
        .eq("user_id", userId)
        .eq("order_index", item.orderIndex)
        .eq("question_id", item.questionId)
    }
    return { savedRows: [], expectedRows, error: CLOSED_ERROR }
  }

  return { savedRows, expectedRows, error: null }
}
