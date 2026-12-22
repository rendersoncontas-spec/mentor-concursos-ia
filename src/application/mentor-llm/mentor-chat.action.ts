"use server"

import { getEffectiveSessionUser } from "@/application/admin/auth-guard"
import { getStudentMentorContextAction } from "@/application/mentor/student-context.action"
import type { MentorChatResult } from "@/domain/mentor/mentor-ai"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

import type { MentorLLMLogEvent } from "./mentor-analysis.service"
import { generateMentorChatAnswer } from "./mentor-chat.service"
import { missingMentorAIConfigVars } from "./mentor-llm.config"
import { getMentorAIAccess, getMentorAnalysisStore, getMentorLLMRuntime } from "./mentor-llm.runtime"

function logMentorLLM(event: MentorLLMLogEvent) {
  // Metadados apenas — nunca pergunta, histórico, resposta, chave ou aluno.
  // eslint-disable-next-line no-console -- métrica operacional sem conteúdo, intencional
  console.info(`[mentor-llm] ${JSON.stringify(event)}`)
}

/**
 * Item 8 (P1) — chat do Mentor, sob pergunta EXPLÍCITA do aluno.
 *
 * Do cliente vêm só a pergunta e o histórico (validados/limitados no
 * serviço); o aluno é o da sessão no servidor e o contexto é o mesmo da
 * tela. Mesmas travas da análise: kill switch relido a cada pedido,
 * allowlist do piloto, modo suporte bloqueado, chave só no servidor.
 * Sem configuração, devolve DISABLED com os NOMES das variáveis que faltam
 * (nunca valores) para a tela mostrar a mensagem honesta.
 */
export async function requestMentorChatAction(question: unknown, history: unknown): Promise<MentorChatResult> {
  if (isMaintenanceMode()) return { status: "UNAVAILABLE", reason: "Sistema temporariamente indisponível." }
  const runtime = getMentorLLMRuntime()
  if (!runtime) return { status: "DISABLED", missing: missingMentorAIConfigVars() }
  try {
    const supabase = await createClient()
    const user = await getEffectiveSessionUser(supabase)
    const access = getMentorAIAccess(user ? { id: user.id, isSupportMode: user.isSupportMode } : null)
    if (!access.allowed) {
      if (access.reason === "SUPPORT_MODE") return { status: "UNAVAILABLE", reason: "O chat do Mentor não roda no modo suporte." }
      if (access.reason === "NOT_AUTHENTICATED") return { status: "UNAVAILABLE", reason: "Usuário não autenticado." }
      return { status: "DISABLED", missing: missingMentorAIConfigVars() }
    }
    if (!user) return { status: "UNAVAILABLE", reason: "Usuário não autenticado." }

    const ctx = await getStudentMentorContextAction()
    if (!ctx.data) return { status: "UNAVAILABLE", reason: ctx.error ?? "Contexto indisponível." }

    return await generateMentorChatAnswer(user.id, ctx.data, question, history, {
      provider: runtime.provider,
      config: runtime.config,
      store: getMentorAnalysisStore(),
      log: logMentorLLM,
    })
  } catch {
    return { status: "FAILED", reason: "PROVIDER_ERROR" }
  }
}
