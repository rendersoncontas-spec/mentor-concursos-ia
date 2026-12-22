import type { SupabaseClient } from "@supabase/supabase-js"
import type { SessionCompletionPayload, SessionSummary } from "./study-session.models"
import { finishStudySession } from "@/application/study-history/study-history.service"
import { MentorAIService } from "@/application/mentor-ai/mentor-ai.service"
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

    // 2. Question Engine (Delega inserção de questões)
    if (payload.questionsAnswered > 0) {
      await this.logQuestionsToEngine(supabase, userId, payload)
    }

    // 3. P1 item 6 — revisão automática (substitui a antiga decisão D2, que
    // deixava a fila vazia após sessões com erros — auditoria de 21/12/2026).
    // O conteúdo estudado entra na revisão vencendo em 24h e erros antecipam
    // item existente; concluir revisão continua sendo só respondendo os cards
    // na página de Revisões (o stub `logReviewsToEngine` da Fase I.6 não volta:
    // nada aqui finge concluir revisão). Best-effort e idempotente — se a
    // sessão também passar por saveStudySessionAction, a unicidade do item
    // impede duplicar.
    if (payload.disciplineId) {
      await ensureAutoReview(supabase, userId, {
        disciplineId: payload.disciplineId,
        wrongCount: Math.max(0, payload.wrongAnswers || 0),
        studied: payload.durationMinutes > 0 || payload.questionsAnswered > 0,
        nowIso: new Date().toISOString(),
      })
    }

    // 4. Registrar no ciclo se a disciplina estiver no ciclo ativo
    // Qualquer origem de estudo pode contribuir para o ciclo (não só CYCLE)
    if (payload.disciplineId && historyResult.duration_minutes && historyResult.duration_minutes > 0) {
      const cycleResult = await registerStudyToCycle({
        studyHistoryId: payload.sessionId,
        disciplineId: payload.disciplineId,
        durationMinutes: historyResult.duration_minutes,
        studySource: "CYCLE",
      })
      if (!cycleResult.success) {
        throw new Error(`Estudo salvo, mas o ciclo não foi atualizado: ${cycleResult.error || "erro desconhecido"}`)
      }
    }

    // 5. Mentor IA (Calcula o impacto global após as inserções)
    const mentorResponse = await MentorAIService.generateMentorSession(supabase, userId, { 
      logSession: true, 
      useCache: false // Forçamos recalcular IGA 
    })

    // 6. Compila o resumo final
    return {
      durationMinutes: historyResult.duration_minutes || payload.durationMinutes,
      focusVariation: payload.focusFinal - payload.focusInitial,
      energyVariation: payload.energyFinal - payload.energyInitial,
      questionsAnswered: payload.questionsAnswered,
      accuracy: payload.questionsAnswered > 0 
        ? Math.round((payload.correctAnswers / payload.questionsAnswered) * 100) 
        : 0,
      mentorResponse: mentorResponse.feed.now[0]?.message ?? "Sessão concluída com sucesso!"
    }
  }

  /**
   * Stub para o Question Engine (Grava as métricas brutas geradas na sessão)
   */
  private static async logQuestionsToEngine(
    supabase: SupabaseClient, 
    userId: string, 
    payload: SessionCompletionPayload
  ) {
    if (!payload.disciplineId) return
    
    // Como a UI permite registrar "N Acertos e N Erros" em lote,
    // e o BD de question_attempts exige um question_id,
    // Em um cenário real, estas questões viriam de uma prova gerada no sistema.
    // Para cumprir o fluxo sem quebrar constraint, delegamos ao Analytics ou 
    // registramos como tentativas "Livre" num serviço dedicado.
    console.warn(`[QuestionEngine] Logando ${payload.questionsAnswered} questões...`)
  }

}
