import type { SupabaseClient } from "@supabase/supabase-js"
import type { SessionCompletionPayload, SessionSummary } from "./study-session.models"
import { finishStudySession } from "@/application/study-history/study-history.service"
import { registerStudyToCycle } from "@/application/study-cycle/cycle-study-registration.service"
import { ensureAutoReview } from "@/application/review-engine/auto-review"

export class SessionOrchestrator {
  
  /**
   * Ponto único de entrada para finalização de sessão.
   * Coordena todos os domínios para que cada um registre seus próprios dados.
   */
  static async finalizeSession(
    supabase: SupabaseClient,
    userId: string,
    payload: SessionCompletionPayload
  ): Promise<SessionSummary> {
    
    // 1. Study History (Duração e Feedback comportamental)
    const historyResult = await finishStudySession(supabase, userId, payload.sessionId, {
      energy_level: payload.energyFinal,
      focus_score: payload.focusFinal,
      interrupted: payload.interrupted,
      // Passamos um resumo agregado para histórico caso útil em relatórios simples
      notes: JSON.stringify({
        questions: payload.questionsAnswered,
        correct: payload.correctAnswers,
      })
    })

    // Fase A2: a sessão JÁ foi finalizada no passo 1 — qualquer falha dos
    // passos seguintes é sucesso parcial (`warning`), nunca erro que faça
    // repetir a finalização.
    const warnings: string[] = []

    // Questões em lote (acertos/erros) NÃO viram linhas em question_attempts:
    // a tabela exige question_id e a UI registra só o agregado da sessão
    // (vai nas notes do histórico, passo 1). O antigo stub logQuestionsToEngine
    // só fazia console.warn — removido na auditoria de código morto (26/12/2026).

    // 2. P1 item 6 — revisão automática (substitui a antiga decisão D2, que
    // deixava a fila vazia após sessões com erros — auditoria de 21/12/2026).
    // O conteúdo estudado entra na revisão vencendo em 24h e erros antecipam
    // item existente; concluir revisão continua sendo só respondendo os cards
    // na página de Revisões (o stub `logReviewsToEngine` da Fase I.6 não volta:
    // nada aqui finge concluir revisão). Best-effort e idempotente — se a
    // sessão também passar por saveStudySessionAction, a unicidade do item
    // impede duplicar.
    if (payload.disciplineId) {
      try {
        await ensureAutoReview(supabase, userId, {
          disciplineId: payload.disciplineId,
          wrongCount: Math.max(0, payload.wrongAnswers || 0),
          // A2 (frente Revisões): sessão finalizada é estudo mesmo com
          // 0 min arredondado — não some sem gerar revisão.
          studied: true,
          nowIso: new Date().toISOString(),
        })
      } catch {
        warnings.push("Estudo salvo, mas a revisão automática não foi agendada.")
      }
    }

    // 3. Registrar no ciclo se a disciplina estiver no ciclo ativo
    // Qualquer origem de estudo pode contribuir para o ciclo (não só CYCLE)
    if (payload.disciplineId && historyResult.duration_minutes && historyResult.duration_minutes > 0) {
      try {
        const cycleResult = await registerStudyToCycle({
          studyHistoryId: payload.sessionId,
          disciplineId: payload.disciplineId,
          durationMinutes: historyResult.duration_minutes,
          studySource: "CYCLE",
        })
        if (!cycleResult.success) {
          warnings.push(
            `Estudo salvo, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`,
          )
        }
      } catch {
        warnings.push("Estudo salvo, mas o ciclo não foi atualizado.")
      }
    }

    // 4. Compila o resumo final
    // (O antigo passo 4 chamava o Mentor heurístico @deprecated
    // src/application/mentor-ai — removido em 26/12/2026. O Mentor atual
    // é o mentor-llm, na tela /mentor, e não roda na finalização da sessão.)
    return {
      durationMinutes: historyResult.duration_minutes || payload.durationMinutes,
      focusVariation: payload.focusFinal - payload.focusInitial,
      energyVariation: payload.energyFinal - payload.energyInitial,
      questionsAnswered: payload.questionsAnswered,
      accuracy: payload.questionsAnswered > 0 
        ? Math.round((payload.correctAnswers / payload.questionsAnswered) * 100) 
        : 0,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  }
}
