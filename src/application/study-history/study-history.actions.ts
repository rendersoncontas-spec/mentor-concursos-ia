"use server"

import { revalidatePath } from "next/cache"
import { logActionPerf, perfEnabled, perfNow } from "@/lib/perf/server-perf"
import type { HistoryListPayload } from "./history-list-payload"
import { invalidateStatisticsCenterCache } from "@/application/study-analytics/statistics-center.action"

import * as Sentry from "@sentry/nextjs"

import { reconcileWeeklyPlan } from "@/application/study-plan/weekly-planner.service"
import { getEffectiveUserId } from "@/application/admin/auth-guard"
import type { StudyHistoryInsert } from "@/domain/study-history/study-history.types"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"
import { buildIsoFromSaoPauloDateTime, getDayInSaoPaulo } from "@/lib/sao-paulo"
import { ensureAutoReview } from "@/application/review-engine/auto-review"
import { sessionQuestionTotals } from "@/application/study-analytics/data-scope"
import { registerStudyToCycle } from "@/application/study-cycle/cycle-study-registration.service"
// HISTORY_PATHS mora num arquivo separado, sem "use server": um arquivo
// "use server" só pode exportar funções async, e exportar esse array
// diretamente daqui quebrava o build em runtime (ver comentário em
// study-history.constants.ts). Não redefinir o array aqui.
import { HISTORY_PATHS } from "./study-history.constants"

import {
  createStudySession,
  deleteStudySession,
  finishStudySession,
  getAllUserHistory,
  getMonthlyHistory,
  getTotalStudyMinutes,
  getUserHistory,
  getUserHistoryList,
  getUserHistorySession,
  updateStudySession,
} from "./study-history.service"

export async function getUserHistoryAction(page: number = 1, pageSize: number = 50) {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado", total: 0, totalMinutes: 0 }

    const result = await getUserHistory(supabase, effectiveUserId, { page, pageSize })
    const totalMinutes = await getTotalStudyMinutes(supabase, effectiveUserId)
    return { data: result.data, error: null, total: result.total, totalMinutes }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message, total: 0, totalMinutes: 0 }
  }
}

export async function getMonthlyHistoryAction(year: number, month: number) {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }

    const data = await getMonthlyHistory(supabase, effectiveUserId, year, month)
    return { data, error: null }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message ?? null }
  }
}

export async function getAllHistoryAction() {
  // Fase F.1: medição (só durações e contagem de linhas; log `[perf]`).
  const t0 = perfNow()
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }
    const authMs = perfNow() - t0

    const data = await getAllUserHistory(supabase, effectiveUserId)
    logActionPerf("getAllHistoryAction (/dashboard/history)", t0, { rows: data.length, authMs: Math.round(authMs) })
    return { data, error: null }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message ?? null }
  }
}

/**
 * Fase F.2 — lista do Histórico com payload enxuto (campos da lista, filtros,
 * agrupamento e totais; disciplina uma vez por disciplina). A edição busca a
 * linha completa separadamente (getHistorySessionForEditAction).
 */
export async function getHistoryListAction(): Promise<{ data: HistoryListPayload | null; error: string | null }> {
  const t0 = perfNow()
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }
    const authMs = perfNow() - t0

    const data = await getUserHistoryList(supabase, effectiveUserId)
    // Medição: tamanho do JSON enviado ao navegador (só calculado com [perf] ligado).
    logActionPerf("getHistoryListAction (/dashboard/history)", t0, {
      rows: data.rows.length,
      authMs: Math.round(authMs),
      ...(perfEnabled() ? { payloadBytes: JSON.stringify(data).length } : {}),
    })
    return { data, error: null }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message ?? null }
  }
}

/** Fase F.2 — linha completa de UMA sessão do usuário, para o modal de edição. */
export async function getHistorySessionForEditAction(
  sessionId: string,
): Promise<{ data: Record<string, unknown> | null; error: string | null }> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }
    const data = await getUserHistorySession(supabase, effectiveUserId, sessionId)
    if (!data) return { data: null, error: "Sessão não encontrada." }
    return { data, error: null }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message ?? null }
  }
}

export async function startStudySessionAction(data: Omit<StudyHistoryInsert, "user_id">) {
  if (isMaintenanceMode())
    return { data: null, error: "Sistema temporariamente indisponível.", warning: null }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "START_STUDY_SESSION" })

    if (!effectiveUserId) {
      throw new Error("Usuário não autenticado")
    }

    const session = await createStudySession(supabase, effectiveUserId, data as StudyHistoryInsert)

    // Fase A2: a sessão JÁ foi criada — falha posterior (ciclo, revalidação,
    // cache) é `warning`, nunca `error` (antes voltava como erro com a
    // sessão criada e repetir criava outra).
    const warnings: string[] = []

    // Consistência: qualquer INSERT real em study_history passa pelo mecanismo central,
    // mesmo aqui (sessão recém-iniciada, ainda sem duração). Como a duração é 0/nula
    // neste ponto, o rebuild é um no-op para o progresso do ciclo, mas nenhuma mutação
    // fica fora do fluxo único de sincronização.
    try {
      const cycleResult = await registerStudyToCycle()
      if (!cycleResult.success) {
        warnings.push(
          `Sessão iniciada, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
        )
      }
    } catch (cycleError) {
      Sentry.captureException(cycleError instanceof Error ? cycleError : new Error(String(cycleError)), {
        extra: { feature: "study-session", step: "start_cycle_sync" },
      })
      warnings.push("Sessão iniciada, mas o ciclo não foi atualizado.")
    }

    try {
      for (const path of HISTORY_PATHS) revalidatePath(path)
      // Estatísticas tem cache próprio de 5 min (ver statistics-center.action.ts) que
      // revalidatePath NÃO invalida — sem esta linha, /estatisticas ficava com dados
      // desatualizados por até 5 minutos após qualquer mutação de study_history.
      await invalidateStatisticsCenterCache(effectiveUserId)
    } catch (revalidateError) {
      Sentry.captureException(
        revalidateError instanceof Error ? revalidateError : new Error(String(revalidateError)),
        { extra: { feature: "study-session", step: "start_revalidate" } },
      )
      warnings.push("Sessão iniciada, mas algumas telas podem demorar a atualizar.")
    }

    return {
      data: session,
      error: null,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (error) {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      extra: { feature: "study-session" },
    })
    return { data: null, error: (error as { message?: string }).message ?? null, warning: null }
  }
}

export async function finishStudySessionAction(
  sessionId: string,
  feedback: {
    energy_level?: number
    difficulty?: number
    focus_score?: number
    mood?: string
    notes?: string
    interrupted?: boolean
  },
) {
  if (isMaintenanceMode())
    return { data: null, error: "Sistema temporariamente indisponível.", warning: null }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "FINISH_STUDY_SESSION", resource: sessionId })

    if (!effectiveUserId) {
      throw new Error("Usuário não autenticado")
    }

    const session = await finishStudySession(supabase, effectiveUserId, sessionId, feedback)

    // A2 (frente Revisões) — revisão automática também neste caminho
    // (finalizar sessão iniciada, ex.: pelo plano/ciclo): mesma regra da P1
    // (24h, sem duplicar, tópico do aluno ou disciplina). Sessão de revisão
    // não gera outra. Best-effort: ensureAutoReview nunca lança nem muda o
    // contrato de erro/warning desta action.
    const warnings: string[] = []
    const finishedRow = session as Record<string, unknown> | null
    if (finishedRow?.["discipline_id"] && finishedRow["study_source"] !== "REVIEW") {
      const meta = (finishedRow["metadata"] as Record<string, unknown> | null) ?? {}
      try {
        await ensureAutoReview(supabase, effectiveUserId, {
          disciplineId: String(finishedRow["discipline_id"]),
          topicName: typeof meta["topic_name"] === "string" ? meta["topic_name"] : null,
          wrongCount: sessionQuestionTotals(meta).wrong,
          studied: true,
          nowIso:
            typeof finishedRow["finished_at"] === "string"
              ? finishedRow["finished_at"]
              : new Date().toISOString(),
        })
        revalidatePath("/dashboard/reviews")
      } catch (autoReviewError) {
        // Fase A2 (frente sessões): sessão já finalizada — falha da revisão
        // automática é aviso, nunca erro. A chamada em si não muda.
        Sentry.captureException(
          autoReviewError instanceof Error ? autoReviewError : new Error(String(autoReviewError)),
          { extra: { feature: "study-session", step: "finish_auto_review" } },
        )
        warnings.push("Estudo salvo, mas a revisão automática não foi agendada.")
      }
    }

    // Fase A2: a sessão JÁ foi finalizada — falha posterior (planejamento
    // semanal, ciclo, revalidação, cache) é `warning`, nunca `error`.

    try {
      await reconcileWeeklyPlan(supabase, effectiveUserId)
    } catch (reconcileError) {
      Sentry.captureException(
        reconcileError instanceof Error ? reconcileError : new Error(String(reconcileError)),
        { extra: { feature: "study-session", step: "finish_reconcile_weekly_plan" } },
      )
      warnings.push("Estudo salvo, mas o planejamento semanal não foi atualizado.")
    }

    // Qualquer mutação real de study_history deve sincronizar o ciclo ativo
    // através do mecanismo central único — ver registerStudyToCycle.
    try {
      const cycleResult = await registerStudyToCycle()
      if (!cycleResult.success) {
        warnings.push(
          `Estudo salvo, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
        )
      }
    } catch (cycleError) {
      Sentry.captureException(cycleError instanceof Error ? cycleError : new Error(String(cycleError)), {
        extra: { feature: "study-session", step: "finish_cycle_sync" },
      })
      warnings.push("Estudo salvo, mas o ciclo não foi atualizado.")
    }

    try {
      for (const path of HISTORY_PATHS) revalidatePath(path)
      // Estatísticas tem cache próprio de 5 min (ver statistics-center.action.ts) que
      // revalidatePath NÃO invalida — sem esta linha, /estatisticas ficava com dados
      // desatualizados por até 5 minutos após qualquer mutação de study_history.
      await invalidateStatisticsCenterCache(effectiveUserId)
    } catch (revalidateError) {
      Sentry.captureException(
        revalidateError instanceof Error ? revalidateError : new Error(String(revalidateError)),
        { extra: { feature: "study-session", step: "finish_revalidate" } },
      )
      warnings.push("Estudo salvo, mas algumas telas podem demorar a atualizar.")
    }

    return {
      data: session,
      error: null,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (error) {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      extra: { feature: "study-session" },
    })
    return { data: null, error: (error as { message?: string }).message ?? null, warning: null }
  }
}

export async function updateStudySessionAction(
  sessionId: string,
  data: Partial<StudyHistoryInsert>,
) {
  if (isMaintenanceMode())
    return { data: null, error: "Sistema temporariamente indisponível.", warning: null }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "UPDATE_STUDY_SESSION", resource: sessionId })

    if (!effectiveUserId) {
      throw new Error("Usuário não autenticado")
    }

    const session = await updateStudySession(supabase, effectiveUserId, sessionId, data)

    // Fase A2: a edição JÁ foi gravada — falha posterior (ciclo, revalidação,
    // cache) é `warning`, nunca `error` (antes a tela mantinha o modal aberto
    // como se nada tivesse sido salvo).
    const warnings: string[] = []

    // A edição pode ter mudado duration_minutes e/ou discipline_id — o ciclo
    // precisa ser recalculado do zero a partir do study_history atualizado
    // (nunca por soma/subtração incremental no frontend ou aqui).
    try {
      const cycleResult = await registerStudyToCycle()
      if (!cycleResult.success) {
        warnings.push(
          `Estudo atualizado, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
        )
      }
    } catch (cycleError) {
      Sentry.captureException(cycleError instanceof Error ? cycleError : new Error(String(cycleError)), {
        extra: { feature: "study-session", step: "update_cycle_sync" },
      })
      warnings.push("Estudo atualizado, mas o ciclo não foi atualizado.")
    }

    try {
      for (const path of HISTORY_PATHS) revalidatePath(path)
      // Estatísticas tem cache próprio de 5 min (ver statistics-center.action.ts) que
      // revalidatePath NÃO invalida — sem esta linha, /estatisticas ficava com dados
      // desatualizados por até 5 minutos após qualquer mutação de study_history.
      await invalidateStatisticsCenterCache(effectiveUserId)
    } catch (revalidateError) {
      Sentry.captureException(
        revalidateError instanceof Error ? revalidateError : new Error(String(revalidateError)),
        { extra: { feature: "study-session", step: "update_revalidate" } },
      )
      warnings.push("Estudo atualizado, mas algumas telas podem demorar a atualizar.")
    }

    return {
      data: session,
      error: null,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (error) {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      extra: { feature: "study-session" },
    })
    return { data: null, error: (error as { message?: string }).message ?? null, warning: null }
  }
}

/**
 * P1 item 4 — resultado da exclusão de uma sessão do Histórico.
 *
 * `deleted: true` só depois que a linha saiu de study_history (o service
 * lança se nada foi apagado: sessão inexistente ou de outro usuário nunca
 * vira sucesso falso). Falhas POSTERIORES à exclusão (rebuild do ciclo,
 * revalidação, cache de Estatísticas) vão em `warning`, nunca em `error`:
 * antes elas voltavam como erro, a tela mantinha a sessão na lista com o
 * diálogo aberto e a nova tentativa caía em "sessão não encontrada" para
 * sempre — a sessão já tinha sido excluída, mas parecia que não.
 */
export type DeleteStudySessionResult = {
  error: string | null
  deleted: boolean
  warning: string | null
}

export async function deleteStudySessionAction(
  sessionId: string,
): Promise<DeleteStudySessionResult> {
  if (isMaintenanceMode()) {
    return { error: "Sistema temporariamente indisponível.", deleted: false, warning: null }
  }
  if (typeof sessionId !== "string" || sessionId.trim() === "") {
    return { error: "Sessão inválida.", deleted: false, warning: null }
  }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "DELETE_STUDY_SESSION", resource: sessionId })

    if (!effectiveUserId) {
      throw new Error("Usuário não autenticado")
    }

    // Ownership: o service apaga com .eq("id", sessionId).eq("user_id",
    // effectiveUserId) e lança se nenhuma linha foi removida — sessão de
    // outro usuário (ou já excluída) não é apagada nem reportada como ok.
    await deleteStudySession(supabase, effectiveUserId, sessionId)

    // Daqui em diante a sessão JÁ foi excluída: qualquer falha abaixo é
    // aviso de consistência, não erro da exclusão.
    const warnings: string[] = []

    // BUG CRÍTICO CORRIGIDO: esta é a action por trás do botão "Excluir" do
    // Histórico. Antes, ela apagava a linha de study_history e nunca avisava
    // o ciclo — o progresso/extra/cursor ficavam presos ao estudo que não
    // existe mais até algum outro evento disparar um rebuild por acidente.
    // Reconciliar aqui é o que torna a exclusão automaticamente consistente.
    try {
      const cycleResult = await registerStudyToCycle()
      if (!cycleResult.success) {
        warnings.push(
          `Sessão excluída, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
        )
      }
    } catch (cycleError) {
      Sentry.captureException(cycleError instanceof Error ? cycleError : new Error(String(cycleError)), {
        extra: { feature: "historico", step: "delete_cycle_sync" },
      })
      warnings.push("Sessão excluída, mas o ciclo não foi atualizado.")
    }

    try {
      for (const path of HISTORY_PATHS) revalidatePath(path)
      // Estatísticas tem cache próprio de 5 min (ver statistics-center.action.ts) que
      // revalidatePath NÃO invalida — sem esta linha, /estatisticas ficava com dados
      // desatualizados por até 5 minutos após qualquer mutação de study_history.
      await invalidateStatisticsCenterCache(effectiveUserId)
    } catch (revalidateError) {
      Sentry.captureException(
        revalidateError instanceof Error ? revalidateError : new Error(String(revalidateError)),
        { extra: { feature: "historico", step: "delete_revalidate" } },
      )
      warnings.push("Sessão excluída, mas algumas telas podem demorar a atualizar.")
    }

    return {
      error: null,
      deleted: true,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (error) {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      extra: { feature: "historico" },
    })
    return {
      error: (error as { message?: string }).message ?? "Erro ao excluir sessão.",
      deleted: false,
      warning: null,
    }
  }
}

export async function cancelStudySessionAction(sessionId: string) {
  if (isMaintenanceMode())
    return { error: "Sistema temporariamente indisponível.", deleted: false, warning: null }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "CANCEL_STUDY_SESSION", resource: sessionId })

    if (!effectiveUserId) {
      throw new Error("Usuário não autenticado")
    }

    // Apenas apaga a sessão iniciada (útil caso o usuário inicie por acidente).
    // Fase 2B item 3: o DELETE só alcança sessão AINDA ABERTA
    // (finished_at IS NULL) — cancelar nunca apaga sessão já finalizada,
    // nem na corrida em que a finalização grava entre a tela abrir e o
    // clique em cancelar. Excluir sessão finalizada é o caminho do
    // histórico (deleteStudySessionAction), escolha explícita do aluno.
    const { data: deletedRows, error } = await supabase
      .from("study_history")
      .delete()
      .eq("id", sessionId)
      .eq("user_id", effectiveUserId)
      .is("finished_at", null)
      .select("id")

    if (error) throw error
    // Fase A2: DELETE sem linha afetada nunca é sucesso falso — antes
    // voltava error:null sem apagar nada. Distingue já-finalizada de
    // inexistente/de outro usuário para a mensagem ser honesta.
    if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
      const { data: current } = await supabase
        .from("study_history")
        .select("finished_at")
        .eq("id", sessionId)
        .eq("user_id", effectiveUserId)
        .maybeSingle()
      if (current?.finished_at) {
        throw new Error(
          "Esta sessão já foi finalizada e não pode ser cancelada. Para removê-la, exclua pelo histórico.",
        )
      }
      throw new Error("Sessão não encontrada ou você não tem permissão para cancelá-la.")
    }

    // A sessão JÁ foi cancelada: falha posterior é `warning`, nunca `error`.
    const warnings: string[] = []

    // Mesmo uma sessão cancelada é uma mutação real de study_history: se ela
    // já tinha algum tempo contabilizado, o ciclo precisa refletir a remoção.
    try {
      const cycleResult = await registerStudyToCycle()
      if (!cycleResult.success) {
        warnings.push(
          `Sessão cancelada, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
        )
      }
    } catch (cycleError) {
      Sentry.captureException(cycleError instanceof Error ? cycleError : new Error(String(cycleError)), {
        extra: { feature: "study-session", step: "cancel_cycle_sync" },
      })
      warnings.push("Sessão cancelada, mas o ciclo não foi atualizado.")
    }

    try {
      for (const path of HISTORY_PATHS) revalidatePath(path)
      // Estatísticas tem cache próprio de 5 min (ver statistics-center.action.ts) que
      // revalidatePath NÃO invalida — sem esta linha, /estatisticas ficava com dados
      // desatualizados por até 5 minutos após qualquer mutação de study_history.
      await invalidateStatisticsCenterCache(effectiveUserId)
    } catch (revalidateError) {
      Sentry.captureException(
        revalidateError instanceof Error ? revalidateError : new Error(String(revalidateError)),
        { extra: { feature: "study-session", step: "cancel_revalidate" } },
      )
      warnings.push("Sessão cancelada, mas algumas telas podem demorar a atualizar.")
    }

    return {
      error: null,
      deleted: true,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (error) {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      extra: { feature: "study-session" },
    })
    return {
      error: (error as { message?: string }).message ?? "Erro ao cancelar sessão.",
      deleted: false,
      warning: null,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR: Totais diários de estudo para o mês
// ─────────────────────────────────────────────────────────────────────────────

export type DailyTotal = { date: string; minutes: number }

export async function getMonthlyDailyTotalsAction(year: number, month: number) {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: [], error: "Usuário não autenticado" }

    const paddedMonth = String(month).padStart(2, "0")
    const monthPrefix = `${year}-${paddedMonth}-`

    // Janela com margem de segurança para garantir que nenhum registro seja cortado por fuso
    const prevMonthDate = new Date(year, month - 1, 0)
    const prevYear = prevMonthDate.getFullYear()
    const prevMonthPadded = String(prevMonthDate.getMonth() + 1).padStart(2, "0")
    const prevDayPadded = String(prevMonthDate.getDate()).padStart(2, "0")
    const queryStartStr = `${prevYear}-${prevMonthPadded}-${prevDayPadded}T00:00:00.000Z`

    const nextMonthDate = new Date(year, month, 2)
    const nextY = nextMonthDate.getFullYear()
    const nextMPadded = String(nextMonthDate.getMonth() + 1).padStart(2, "0")
    const queryEndStr = `${nextY}-${nextMPadded}-03T00:00:00.000Z`

    const allMinutes: DailyTotal[] = []
    let offset = 0
    const pageSize = 1000

    while (true) {
      const { data, error } = await supabase
        .from("study_history")
        .select("started_at, duration_minutes")
        .eq("user_id", effectiveUserId)
        .gte("started_at", queryStartStr)
        .lte("started_at", queryEndStr)
        .not("duration_minutes", "is", null)
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1)

      if (error) throw new Error("Erro ao buscar totais diários: " + error.message)
      if (!data || data.length === 0) break

      for (const row of data) {
        const dateStr = getDayInSaoPaulo(row.started_at)
        if (!dateStr.startsWith(monthPrefix)) continue

        const mins = Number(row.duration_minutes) || 0
        if (mins <= 0) continue

        const existing = allMinutes.find((d) => d.date === dateStr)
        if (existing) {
          existing.minutes += mins
        } else {
          allMinutes.push({ date: dateStr, minutes: mins })
        }
      }

      if (data.length < pageSize) break
      offset += pageSize
    }

    return { data: allMinutes, error: null }
  } catch (error) {
    return { data: [], error: (error as { message?: string }).message }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR: Registrar/editar tempo de estudo manual
// ─────────────────────────────────────────────────────────────────────────────

export async function saveManualStudyTimeAction(
  dateStr: string,
  durationMinutes: number,
  disciplineId: string,
) {
  if (isMaintenanceMode())
    return { data: null, error: "Sistema temporariamente indisponível.", warning: null }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "SAVE_MANUAL_STUDY_TIME", resource: dateStr })
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado", warning: null }

    if (durationMinutes <= 0) {
      return { data: null, error: "Duração deve ser maior que zero.", warning: null }
    }

    const startedAt = buildIsoFromSaoPauloDateTime(dateStr, "12:00")

    // Fase 18: lançamentos manuais são ILIMITADOS (igual ao histórico do
    // Aprovado) — o usuário pode registrar quantas atividades independentes
    // quiser no mesmo dia, na mesma disciplina ou em disciplinas diferentes.
    // Por isso esta função NÃO checa mais se já existe um lançamento manual
    // do mesmo dia antes de gravar (checagem e UPDATE-on-existing removidos
    // nesta fase): toda chamada cria uma linha nova e independente em
    // study_history. O índice único que impedia isso
    // (study_history_manual_entry_unique_idx) foi removido — ver
    // supabase/migrations/20260921_4_drop_study_history_manual_entry_unique_idx.sql
    // — então o INSERT abaixo não pode mais colidir com erro 23505 por
    // conta desta regra.
    const { data: created, error } = await supabase
      .from("study_history")
      .insert({
        user_id: effectiveUserId,
        discipline_id: disciplineId,
        study_source: "FREE",
        started_at: startedAt,
        finished_at: startedAt,
        duration_minutes: durationMinutes,
        active_minutes: durationMinutes,
        paused_minutes: 0,
        completed: true,
        interrupted: false,
        metadata: { manual_entry: true, calendar_date: dateStr },
      })
      .select()
      .single()

    if (error) throw new Error("Erro ao registrar estudo: " + error.message)
    // Sucesso só com linha afetada conferida (Fase A2).
    if (!created) throw new Error("Erro ao registrar estudo: nenhum registro retornado.")

    // Fase A2: o lançamento JÁ foi gravado — falha posterior (planejamento
    // semanal, ciclo, revalidação, cache) é `warning`, nunca `error`
    // (repetir criaria outro lançamento manual no mesmo dia).
    const warnings: string[] = []

    // A2 (frente Revisões, item 1) — lançamento manual pelo calendário gera
    // revisão em 24h pela mesma regra da P1 (item da disciplina, sem
    // duplicar: lançamentos repetidos no mesmo dia não criam outro item).
    // Best-effort: ensureAutoReview nunca lança nem muda o contrato daqui.
    try {
      await ensureAutoReview(supabase, effectiveUserId, {
        disciplineId,
        wrongCount: 0,
        studied: true,
        nowIso: startedAt,
      })
      revalidatePath("/dashboard/reviews")
    } catch (autoReviewError) {
      // Fase A2 (frente sessões): lançamento já gravado — falha da revisão
      // automática é aviso, nunca erro. A chamada em si não muda.
      Sentry.captureException(
        autoReviewError instanceof Error ? autoReviewError : new Error(String(autoReviewError)),
        { extra: { feature: "calendar-manual-entry", step: "auto_review" } },
      )
      warnings.push("Estudo salvo, mas a revisão automática não foi agendada.")
    }

    await reconcileWeeklyPlan(supabase, effectiveUserId).catch((reconcileError: unknown) => {
      Sentry.captureException(
        reconcileError instanceof Error ? reconcileError : new Error(String(reconcileError)),
        { extra: { feature: "calendar-manual-entry", step: "reconcile_weekly_plan" } },
      )
      warnings.push("Estudo salvo, mas o planejamento semanal não foi atualizado.")
      return null
    })

    // Registrar no ciclo se a disciplina estiver no ciclo ativo
    try {
      const cycleResult = await registerStudyToCycle()
      if (!cycleResult.success) {
        warnings.push(
          `Estudo salvo, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
        )
      }
    } catch (cycleError) {
      Sentry.captureException(cycleError instanceof Error ? cycleError : new Error(String(cycleError)), {
        extra: { feature: "calendar-manual-entry", step: "cycle_sync" },
      })
      warnings.push("Estudo salvo, mas o ciclo não foi atualizado.")
    }

    try {
      for (const path of HISTORY_PATHS) revalidatePath(path)
      // Estatísticas tem cache próprio de 5 min (ver statistics-center.action.ts) que
      // revalidatePath NÃO invalida — sem esta linha, /estatisticas ficava com dados
      // desatualizados por até 5 minutos após qualquer mutação de study_history.
      await invalidateStatisticsCenterCache(effectiveUserId)
    } catch (revalidateError) {
      Sentry.captureException(
        revalidateError instanceof Error ? revalidateError : new Error(String(revalidateError)),
        { extra: { feature: "calendar-manual-entry", step: "revalidate" } },
      )
      warnings.push("Estudo salvo, mas algumas telas podem demorar a atualizar.")
    }

    return {
      data: created,
      error: null,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (error) {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      extra: { feature: "calendar-manual-entry" },
    })
    return { data: null, error: (error as { message?: string }).message ?? null, warning: null }
  }
}

export async function deleteManualStudyTimeAction(dateStr: string, sessionId?: string) {
  if (isMaintenanceMode())
    return { error: "Sistema temporariamente indisponível.", deleted: 0, warning: null }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "DELETE_MANUAL_STUDY_TIME", resource: sessionId ?? dateStr })
    if (!effectiveUserId) return { error: "Usuário não autenticado", deleted: 0, warning: null }

    const startOfDay = buildIsoFromSaoPauloDateTime(dateStr, "00:00")
    const endOfDay = buildIsoFromSaoPauloDateTime(dateStr, "23:59")

    // Fase 18: com lançamentos manuais ilimitados, um dia pode ter vários
    // registros manuais independentes — apagar "tudo que bate com o dia"
    // apagaria lançamentos que o usuário não pediu para remover. Quando o
    // chamador sabe qual registro está editando (sessionId, vindo de
    // getManualEntryForDayAction), a exclusão é restrita a essa linha
    // específica; sem sessionId, mantém o comportamento anterior (todas as
    // linhas manuais do dia) para não quebrar chamadores que ainda não
    // repassam o id.
    let query = supabase
      .from("study_history")
      .delete()
      .eq("user_id", effectiveUserId)
      .eq("study_source", "FREE")
      .contains("metadata", { manual_entry: true })

    query = sessionId
      ? query.eq("id", sessionId)
      : query.gte("started_at", startOfDay).lte("started_at", endOfDay)

    const { data: deletedRows, error } = await query.select("id")

    if (error) throw new Error("Erro ao remover registro: " + error.message)
    // Fase A2: DELETE sem linha afetada nunca é sucesso falso — antes
    // voltava error:null mesmo sem remover nada (registro já excluído,
    // de outro usuário ou bloqueado por RLS).
    if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
      throw new Error("Registro manual não encontrado ou você não tem permissão para removê-lo.")
    }

    // O registro JÁ foi removido: falha posterior é `warning`, nunca `error`.
    const warnings: string[] = []

    // A remoção também precisa refletir no ciclo: sem isto, o ciclo ficava
    // com progresso de um estudo que não existe mais em study_history até
    // que outro evento qualquer disparasse um rebuild.
    try {
      const cycleResult = await registerStudyToCycle()
      if (!cycleResult.success) {
        warnings.push(
          `Registro removido, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
        )
      }
    } catch (cycleError) {
      Sentry.captureException(cycleError instanceof Error ? cycleError : new Error(String(cycleError)), {
        extra: { feature: "calendar-manual-delete", step: "cycle_sync" },
      })
      warnings.push("Registro removido, mas o ciclo não foi atualizado.")
    }

    try {
      for (const path of HISTORY_PATHS) revalidatePath(path)
      // Estatísticas tem cache próprio de 5 min (ver statistics-center.action.ts) que
      // revalidatePath NÃO invalida — sem esta linha, /estatisticas ficava com dados
      // desatualizados por até 5 minutos após qualquer mutação de study_history.
      await invalidateStatisticsCenterCache(effectiveUserId)
    } catch (revalidateError) {
      Sentry.captureException(
        revalidateError instanceof Error ? revalidateError : new Error(String(revalidateError)),
        { extra: { feature: "calendar-manual-delete", step: "revalidate" } },
      )
      warnings.push("Registro removido, mas algumas telas podem demorar a atualizar.")
    }

    return {
      error: null,
      deleted: deletedRows.length,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (error) {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
      extra: { feature: "calendar-manual-delete" },
    })
    return {
      error: (error as { message?: string }).message ?? "Erro ao remover registro.",
      deleted: 0,
      warning: null,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR: Buscar disciplinas para o seletor do modal
// ─────────────────────────────────────────────────────────────────────────────

export async function getDisciplinesForCalendarAction() {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: [], error: "Usuário não autenticado" }

    const { data, error } = await supabase
      .from("user_disciplines")
      .select("discipline_id, disciplines ( id, name )")
      .eq("user_id", effectiveUserId)

    if (error) throw new Error("Erro ao buscar disciplinas: " + error.message)

    const disciplines = (data ?? [])
      .map((row) => {
        const disc = Array.isArray(row.disciplines) ? row.disciplines[0] : row.disciplines
        return disc ? { id: disc.id, name: disc.name } : null
      })
      .filter((d): d is { id: string; name: string } => d !== null)
      .filter((d, idx, arr) => arr.findIndex((x) => x.id === d.id) === idx)

    return { data: disciplines, error: null }
  } catch (error) {
    return { data: [], error: (error as { message?: string }).message }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR: Buscar registro manual existente para um dia
// ─────────────────────────────────────────────────────────────────────────────

export type ManualEntryInfo = {
  sessionId: string
  durationMinutes: number
  disciplineId: string
  disciplineName: string
} | null

export async function getManualEntryForDayAction(dateStr: string): Promise<{
  data: ManualEntryInfo
  error: string | null
}> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }

    const startOfDay = buildIsoFromSaoPauloDateTime(dateStr, "00:00")
    const endOfDay = buildIsoFromSaoPauloDateTime(dateStr, "23:59")

    // Fase 18: com lançamentos manuais ilimitados, pode haver mais de um
    // registro manual no mesmo dia — usar maybeSingle aqui lançaria erro
    // ("multiple (or no) rows returned") nesse caso. Este modal ("Registrar
    // estudo" do calendário do Dashboard) foi desenhado para editar um único
    // lançamento por dia, então, havendo mais de um, mostra o mais recente
    // (criado por último) em vez de quebrar.
    const { data: rows, error } = await supabase
      .from("study_history")
      .select("id, duration_minutes, discipline_id, disciplines ( id, name )")
      .eq("user_id", effectiveUserId)
      .gte("started_at", startOfDay)
      .lte("started_at", endOfDay)
      .eq("study_source", "FREE")
      .contains("metadata", { manual_entry: true })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)

    if (error) throw new Error("Erro ao buscar registro: " + error.message)
    const data = rows?.[0]
    if (!data) return { data: null, error: null }

    const disc = Array.isArray(data.disciplines) ? data.disciplines[0] : data.disciplines

    return {
      data: {
        sessionId: data.id,
        durationMinutes: Number(data.duration_minutes) || 0,
        disciplineId: data.discipline_id,
        disciplineName: disc?.name ?? "",
      },
      error: null,
    }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message ?? null }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR: Detalhes de um dia específico (sessões, questões, disciplinas)
// ─────────────────────────────────────────────────────────────────────────────

export type DayDisciplineBreakdown = {
  disciplineId: string
  disciplineName: string
  minutes: number
}

export type DayDetail = {
  date: string
  totalMinutes: number
  sessionCount: number
  questionsAnswered: number
  questionsCorrect: number
  accuracy: number | null
  disciplines: DayDisciplineBreakdown[]
}

export async function getDayDetailAction(dateStr: string) {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }

    const startOfDay = buildIsoFromSaoPauloDateTime(dateStr, "00:00")
    const endOfDay = buildIsoFromSaoPauloDateTime(dateStr, "23:59")

    const { data: sessions, error } = await supabase
      .from("study_history")
      .select("duration_minutes, metadata, discipline_id, disciplines ( id, name )")
      .eq("user_id", effectiveUserId)
      .gte("started_at", startOfDay)
      .lte("started_at", endOfDay)
      .not("duration_minutes", "is", null)

    if (error) throw new Error("Erro ao buscar detalhes do dia: " + error.message)
    if (!sessions || sessions.length === 0) {
      return {
        data: {
          date: dateStr,
          totalMinutes: 0,
          sessionCount: 0,
          questionsAnswered: 0,
          questionsCorrect: 0,
          accuracy: null,
          disciplines: [],
        },
        error: null,
      }
    }

    let totalMinutes = 0
    let questionsAnswered = 0
    let questionsCorrect = 0
    const disciplineMap = new Map<string, { name: string; minutes: number }>()

    for (const s of sessions) {
      totalMinutes += Number(s.duration_minutes) || 0

      const meta = (s.metadata as Record<string, unknown> | null) ?? {}
      questionsAnswered += Number(meta["questions_answered"]) || 0
      questionsCorrect += Number(meta["questions_correct"]) || 0

      const disc = Array.isArray(s.disciplines) ? s.disciplines[0] : s.disciplines
      const discId = s.discipline_id
      const discName = disc?.name ?? "Desconhecida"
      const discMins = Number(s.duration_minutes) || 0

      const existing = disciplineMap.get(discId)
      if (existing) {
        existing.minutes += discMins
      } else {
        disciplineMap.set(discId, { name: discName, minutes: discMins })
      }
    }

    const accuracy =
      questionsAnswered > 0 ? Math.round((questionsCorrect / questionsAnswered) * 100) : null

    const disciplines: DayDisciplineBreakdown[] = [...disciplineMap.entries()]
      .map(([id, d]) => ({
        disciplineId: id,
        disciplineName: d.name,
        minutes: d.minutes,
      }))
      .sort((a, b) => b.minutes - a.minutes)

    return {
      data: {
        date: dateStr,
        totalMinutes,
        sessionCount: sessions.length,
        questionsAnswered,
        questionsCorrect,
        accuracy,
        disciplines,
      },
      error: null,
    }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message ?? null }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALENDAR: Totais mensais (total + média) para o cabeçalho
// ─────────────────────────────────────────────────────────────────────────────

export type MonthlyStats = {
  totalMinutes: number
  averageMinutes: number
  daysStudied: number
}

export async function getMonthlyStatsAction(year: number, month: number) {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: null, error: "Usuário não autenticado" }

    const paddedMonth = String(month).padStart(2, "0")
    const monthPrefix = `${year}-${paddedMonth}-`

    // Janela com margem de segurança para fuso
    const prevMonthDate = new Date(year, month - 1, 0)
    const prevYear = prevMonthDate.getFullYear()
    const prevMonthPadded = String(prevMonthDate.getMonth() + 1).padStart(2, "0")
    const prevDayPadded = String(prevMonthDate.getDate()).padStart(2, "0")
    const queryStartStr = `${prevYear}-${prevMonthPadded}-${prevDayPadded}T00:00:00.000Z`

    const nextMonthDate = new Date(year, month, 2)
    const nextY = nextMonthDate.getFullYear()
    const nextMPadded = String(nextMonthDate.getMonth() + 1).padStart(2, "0")
    const queryEndStr = `${nextY}-${nextMPadded}-03T00:00:00.000Z`

    const allMinutes: Record<string, number> = {}
    let offset = 0
    const pageSize = 1000

    while (true) {
      const { data, error } = await supabase
        .from("study_history")
        .select("started_at, duration_minutes")
        .eq("user_id", effectiveUserId)
        .gte("started_at", queryStartStr)
        .lte("started_at", queryEndStr)
        .not("duration_minutes", "is", null)
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1)

      if (error) throw new Error("Erro ao buscar stats mensais: " + error.message)
      if (!data || data.length === 0) break

      for (const row of data) {
        const dateKey = getDayInSaoPaulo(row.started_at)
        if (!dateKey.startsWith(monthPrefix)) continue

        const mins = Number(row.duration_minutes) || 0
        if (mins <= 0) continue

        allMinutes[dateKey] = (allMinutes[dateKey] ?? 0) + mins
      }

      if (data.length < pageSize) break
      offset += pageSize
    }

    const totalMinutes = Object.values(allMinutes).reduce((a, b) => a + b, 0)
    const daysStudied = Object.keys(allMinutes).length
    const daysInMonth = new Date(year, month, 0).getDate()
    const averageMinutes = daysInMonth > 0 ? Math.round(totalMinutes / daysInMonth) : 0

    return {
      data: { totalMinutes, averageMinutes, daysStudied },
      error: null,
    }
  } catch (error) {
    return { data: null, error: (error as { message?: string }).message ?? null }
  }
}
