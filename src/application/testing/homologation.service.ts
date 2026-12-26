import type { SupabaseClient } from "@supabase/supabase-js"

import { generateStudyPlan } from "@/application/study-plan/study-plan.service"
import { SessionOrchestrator } from "@/application/study-session/session-orchestrator"

export interface HomologationResult {
  step: string
  status: "SUCCESS" | "FAILED" | "PENDING"
  message: string
  details?: unknown
}

/**
 * Serviço exclusivo para ambiente de testes / homologação.
 * Executa fluxos sistêmicos completos para garantir a sanidade de dados e arquitetura.
 *
 * 26/12/2026: o passo "Validar Mentor" e o teste Energia 5 vs 2 saíram junto
 * com o Mentor antigo (feed heurístico @deprecated, sem IA real). O Mentor
 * atual (mentor-llm, tela /mentor) tem os próprios testes e não é validado
 * por esta ferramenta. A tabela mentor_history fica como está.
 */
export class HomologationService {
  /**
   * Fluxo 1: Criação -> Cronograma -> Sessão
   */
  static async runFlow1_FullCycle(
    supabase: SupabaseClient,
    userId: string,
  ): Promise<HomologationResult[]> {
    const logs: HomologationResult[] = []

    try {
      // 1. Gerar Cronograma
      logs.push({
        step: "Gerar Cronograma",
        status: "PENDING",
        message: "Iniciando geração de cronograma",
      })
      const plan = await generateStudyPlan(supabase, userId, "homologation_test")

      if (!plan)
        throw new Error("Falha ao gerar cronograma. O usuário possui disciplinas cadastradas?")
      logs[logs.length - 1] = {
        step: "Gerar Cronograma",
        status: "SUCCESS",
        message: "Cronograma gerado com sucesso",
        details: { planId: plan.id },
      }

      // 2. Simular Resolução de Sessão Perfeita
      logs.push({
        step: "Executar Sessão Orchestrator",
        status: "PENDING",
        message: "Iniciando sessão simulada",
      })
      const sessionResult = await SessionOrchestrator.finalizeSession(supabase, userId, {
        sessionId: `test-session-${Date.now()}`,
        durationMinutes: 45,
        energyInitial: 4,
        energyFinal: 5,
        focusInitial: 3,
        focusFinal: 5,
        interrupted: false,
        questionsAnswered: 20,
        correctAnswers: 18, // 90% Acerto
        wrongAnswers: 2,
      })
      logs[logs.length - 1] = {
        step: "Executar Sessão Orchestrator",
        status: "SUCCESS",
        message: "Sessão salva com sucesso via Orchestrator",
        details: sessionResult,
      }
    } catch (e: unknown) {
      logs.push({
        step: "Falha Crítica",
        status: "FAILED",
        message: e instanceof Error ? e.message : "Erro desconhecido",
      })
    }

    return logs
  }
}
