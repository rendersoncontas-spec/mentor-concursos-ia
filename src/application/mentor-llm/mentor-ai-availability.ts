import { getEffectiveSessionUser } from "@/application/admin/auth-guard"
import { createClient } from "@/infrastructure/supabase/server"

import { mentorAIDiagnosticMissingVars, missingMentorAIConfigVars } from "./mentor-llm.config"
import { getMentorAIAccess, isMentorAIEnabled } from "./mentor-llm.runtime"

/**
 * G2.17 — a página /mentor pergunta só "este aluno pode pedir análise por
 * IA?". Módulo de servidor comum (NÃO é Server Action: não fica exposto ao
 * navegador). O aluno é o da sessão (getEffectiveSessionUser, memorizado por
 * renderização — sem consulta extra). Com a flag desligada nem consulta a
 * sessão. A resposta é um booleano: nada de modelo, endpoint ou motivo
 * técnico chega à tela.
 */
export async function isMentorAIAvailableForSessionUser(): Promise<boolean> {
  if (!isMentorAIEnabled()) return false
  try {
    const supabase = await createClient()
    const user = await getEffectiveSessionUser(supabase)
    return getMentorAIAccess(user ? { id: user.id, isSupportMode: user.isSupportMode } : null).allowed
  } catch {
    return false
  }
}

/**
 * Item 8 (P1) — estado da IA para a tela, sem fingir: disponível, não
 * configurada ou configurada mas não liberada para este aluno (piloto/modo
 * suporte). Antes o bloco simplesmente sumia e a tela parecia "sem IA" sem
 * explicação.
 *
 * A3 (segurança): os NOMES das variáveis que faltam são diagnóstico interno
 * e só acompanham o estado para piloto/admin autenticado (fora do modo
 * suporte). Para não autenticado e usuário comum, `missing` vai vazio e a
 * tela mostra só a mensagem genérica "IA não configurada" — por isso a
 * sessão é resolvida ANTES de montar o diagnóstico, mesmo com a IA
 * desligada. Valores, modelo e endpoint nunca chegam à tela.
 */
export type MentorAIState =
  | { available: true }
  | { available: false; kind: "NOT_CONFIGURED"; missing: string[] }
  | { available: false; kind: "NOT_RELEASED" }

export async function getMentorAIStateForSessionUser(): Promise<MentorAIState> {
  const configured = isMentorAIEnabled() && missingMentorAIConfigVars().length === 0
  let user: Awaited<ReturnType<typeof getEffectiveSessionUser>> = null
  try {
    const supabase = await createClient()
    user = await getEffectiveSessionUser(supabase)
  } catch {
    user = null
  }
  if (!configured) {
    const viewer = user ? { id: user.id, role: user.role, isSupportMode: user.isSupportMode } : null
    return { available: false, kind: "NOT_CONFIGURED", missing: mentorAIDiagnosticMissingVars(viewer) }
  }
  if (!user) return { available: false, kind: "NOT_RELEASED" }
  const access = getMentorAIAccess({ id: user.id, isSupportMode: user.isSupportMode })
  return access.allowed ? { available: true } : { available: false, kind: "NOT_RELEASED" }
}
