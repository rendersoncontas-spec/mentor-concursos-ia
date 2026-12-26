import { cache } from "react"

import { cookies } from "next/headers"
import type { SupabaseClient } from "@supabase/supabase-js"

import { validateAvatarUrl } from "../profile/profile-validation"

export type UserRole = "user" | "moderator" | "admin"

export const SUPPORT_SESSION_COOKIE_NAME = "mentor_support_session_token"
export const SUPPORT_SESSION_MAX_AGE_SECONDS = 30 * 60 // 30 minutos

export interface ActiveSupportSession {
  id: string
  moderatorId: string
  targetUserId: string
  targetUserName: string
  targetUserEmail: string
  sessionToken: string
  startedAt: string
  expiresAt: string
  status: "ACTIVE" | "ENDED" | "EXPIRED"
}

export interface EffectiveUser {
  id: string
  email: string
  name: string
  avatarUrl: string | null
  role: UserRole
  isSupportMode: boolean
  operatorId: string
  supportSession: ActiveSupportSession | null
}

/**
 * Foto do header (usuário efetivo) segue a MESMA regra do ranking/perfil:
 *
 * - preferences.avatarType === "iniciais" esconde a foto (null), mesmo
 *   havendo avatar_url gravado ou fallback nos metadados;
 * - qualquer URL exibida passa por validateAvatarUrl com o id do próprio
 *   usuário (bucket avatars do próprio Supabase na pasta do dono —
 *   incluindo avatar.jpeg —, avatar do Google ou data URL validada);
 *   URL fora dessa regra nunca vai para a tela;
 * - o fallback user_metadata.avatar_url é validado do mesmo jeito, e só
 *   entra se a foto do perfil estiver ausente ou inválida.
 *
 * Função pura (sem I/O) para teste isolado; quem chama passa a URL do
 * Supabase do ambiente do servidor.
 */
export function resolveEffectiveAvatarUrl(input: {
  profileAvatarUrl: unknown
  metadataAvatarUrl: unknown
  preferences: unknown
  userId: string
  supabaseUrl: string | null | undefined
}): string | null {
  const preferences =
    typeof input.preferences === "object" &&
    input.preferences !== null &&
    !Array.isArray(input.preferences)
      ? (input.preferences as Record<string, unknown>)
      : null
  if (preferences?.["avatarType"] === "iniciais") return null

  for (const candidate of [input.profileAvatarUrl, input.metadataAvatarUrl]) {
    if (typeof candidate !== "string" || candidate === "") continue
    const validated = validateAvatarUrl(candidate, {
      userId: input.userId,
      supabaseUrl: input.supabaseUrl,
    })
    if (validated.ok && validated.value) return validated.value
  }
  return null
}

/**
 * Retorna o usuário efetivo para a renderização das telas.
 * Se o operador for Admin/Moderador e estiver com uma sessão de suporte ativa,
 * retorna o ID e perfil do estudante alvo (impersonação em suporte).
 *
 * Fase F (performance): memorizada por requisição com `cache()` do React. O
 * layout protegido, a página e os loaders da mesma renderização usam a mesma
 * instância de client (ver `createClient`), então `auth.getUser()` + papel +
 * perfil rodam uma vez por navegação em vez de uma vez por chamador. Em
 * Server Actions e Route Handlers `cache()` não memoriza (comportamento
 * idêntico ao anterior).
 */
export const getEffectiveSessionUser = cache(async function getEffectiveSessionUser(
  supabase: SupabaseClient,
): Promise<EffectiveUser | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return null

  // Fase F (performance): papel e perfil não dependem um do outro — antes eram
  // 2 idas ao banco em sequência (papel → perfil), agora vão juntas. O perfil
  // só não é usado quando há sessão de suporte ativa (caso raro, de admin).
  const [userRole, { data: profileData }] = await Promise.all([
    getUserRole(supabase, user.id),
    supabase
      .from("profiles")
      .select("name, full_name, avatar_url, preferences")
      .eq("id", user.id)
      .maybeSingle(),
  ])

  let supportSession: ActiveSupportSession | null = null
  if (userRole === "admin" || userRole === "moderator") {
    const cookieStore = await cookies()
    const sessionToken = cookieStore.get(SUPPORT_SESSION_COOKIE_NAME)?.value
    supportSession = await getActiveSupportSession(supabase, user.id, sessionToken)
  }

  if (supportSession) {
    return {
      id: supportSession.targetUserId,
      email: supportSession.targetUserEmail,
      name: supportSession.targetUserName,
      avatarUrl: null,
      role: userRole,
      isSupportMode: true,
      operatorId: user.id,
      supportSession,
    }
  }

  const profileName =
    profileData?.name ||
    profileData?.full_name ||
    user.user_metadata?.["full_name"] ||
    user.email?.split("@")[0] ||
    "Estudante"

  return {
    id: user.id,
    email: user.email || "",
    name: profileName,
    // Mesma regra do ranking: iniciais escondem a foto e só URL validada
    // (pasta do próprio usuário, incl. avatar.jpeg) chega ao header; o
    // fallback dos metadados também é validado. A URL do Supabase é lida
    // direto do ambiente do servidor (sem importar @/config/env, que
    // lança na importação e quebraria os testes deste módulo sem .env).
    avatarUrl: resolveEffectiveAvatarUrl({
      profileAvatarUrl: profileData?.avatar_url,
      metadataAvatarUrl: user.user_metadata?.["avatar_url"],
      preferences: profileData?.preferences,
      userId: user.id,
      supabaseUrl: process.env["NEXT_PUBLIC_SUPABASE_URL"],
    }),
    role: userRole,
    isSupportMode: false,
    operatorId: user.id,
    supportSession: null,
  }
})

/**
 * Contexto de auditoria para uma mutação sob possível sessão de suporte.
 * `resource` é um identificador útil do registro afetado quando disponível
 * (id da linha, chave composta como string etc.) — nunca dado sensível.
 */
export interface SupportAuditContext {
  action: string
  resource?: string
}

/**
 * Retorna o ID do usuário efetivo para operações (próprio usuário ou
 * estudante em suporte).
 *
 * Fase G2.6.1 (auditoria de segurança — achado ALTO "trilha de auditoria do
 * modo suporte incompleta"): quando `auditContext` é informado e a chamada
 * ocorre durante uma sessão de suporte ativa, esta função registra
 * automaticamente em `audit_logs` quem fez o quê a quem — sem que cada
 * Server Action precise reimplementar a leitura de cookie/sessão de suporte
 * (o padrão manual que existia só em `deleteCycleAction`, e só ali).
 *
 * Chamadas de LEITURA continuam passando sem `auditContext` (comportamento
 * idêntico ao anterior, nenhuma auditoria é gerada). Só mutações
 * (insert/update/delete/upsert) alcançáveis em modo suporte devem passar um
 * `auditContext`.
 *
 * A0 item 3: a auditoria é BLOQUEANTE — se o registro em `audit_logs`
 * falhar, `auditSupportAction` lança e esta função não devolve o id do
 * alvo, então a mutação chamadora não executa. Sem trilha, sem uso do
 * modo suporte.
 *
 * Importante: a auditoria roda FORA de `getEffectiveSessionUser` (que é
 * memorizada por requisição via `cache()`) propositalmente — se o insert de
 * auditoria estivesse dentro da função memorizada, a segunda chamada na
 * mesma requisição (ex.: uma leitura seguida de uma mutação, com contextos
 * de auditoria diferentes) reaproveitaria o resultado em cache e nunca
 * executaria de novo, perdendo o registro da mutação.
 */
export async function getEffectiveUserId(
  supabase: SupabaseClient,
  auditContext?: SupportAuditContext,
): Promise<string | null> {
  const effectiveUser = await getEffectiveSessionUser(supabase)
  if (!effectiveUser) return null

  if (auditContext && effectiveUser.isSupportMode && effectiveUser.supportSession) {
    const { auditSupportAction } = await import("./admin-audit")
    await auditSupportAction(supabase, {
      supportSessionId: effectiveUser.supportSession.id,
      moderatorId: effectiveUser.operatorId,
      targetUserId: effectiveUser.id,
      action: auditContext.action,
      resource: auditContext.resource ?? "",
      result: "success",
    })
  }

  return effectiveUser.id
}

/**
 * Consulta a role do usuário no banco de dados de forma segura.
 * Nunca confia em payloads vindos do cliente.
 */
export async function getUserRole(
  supabase: SupabaseClient,
  userId: string,
): Promise<UserRole> {
  if (!userId) return "user"

  try {
    const { data, error } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle()

    if (error || !data?.role) {
      return "user"
    }

    const role = data.role as string
    if (role === "admin" || role === "moderator" || role === "user") {
      return role
    }

    return "user"
  } catch {
    return "user"
  }
}

/**
 * Validação estrita: exige que o usuário seja Administrador.
 * Lança erro seguro em caso de acesso não autorizado.
 */
export async function requireAdmin(
  supabase: SupabaseClient,
  userId: string,
): Promise<void> {
  const role = await getUserRole(supabase, userId)
  if (role !== "admin") {
    throw new Error("Acesso negado: operação restrita a administradores.")
  }
}

/**
 * G1.1 (G-01/G-03) — resolução canônica do papel do ALVO para decisões de
 * autorização.
 *
 * Por que não `getUserRole` direto: ela lê `user_roles` com o JWT do operador.
 * Se a RLS expuser só a própria linha, ler o papel de OUTRO usuário retorna
 * 0 linhas e o fallback "user" permitiria `moderator → admin` (bypass de
 * hierarquia). Este resolvedor usa a RPC `get_user_role` (SECURITY DEFINER,
 * contorna a RLS) e é FAIL-CLOSED:
 *
 * - RPC ok com papel válido → o papel real (mesmo que o operador não possa
 *   ler a tabela diretamente).
 * - RPC com erro, valor inesperado ou alvo sem papel resolvível → `null`.
 *   Quem chama NUNCA pode interpretar `null` como "user".
 *
 * Compatibilidade: se a RPC ainda não existir no banco (base sem a migration
 * de moderação), tenta a leitura direta legada; se ela trouxer uma linha
 * real, usa; senão, `null` (fail-closed).
 */
export type TargetRoleResolution = UserRole | null

function asUserRole(value: unknown): UserRole | null {
  if (value === "admin" || value === "moderator" || value === "user") return value
  return null
}

export async function resolveTargetRoleForAuthorization(
  supabase: SupabaseClient,
  targetUserId: string,
): Promise<TargetRoleResolution> {
  if (!targetUserId) return null

  try {
    const { data, error } = await supabase.rpc("get_user_role", {
      target_user_id: targetUserId,
    })
    if (!error) {
      const role = asUserRole(data)
      // `null` (função endurecida pós-G-04) = alvo inexistente ou papel
      // desconhecido → fail-closed. Valor válido (incluindo "user" para
      // usuário real) → decisão pela matriz.
      return role
    }
  } catch {
    // RPC ausente/falha de transporte → tenta o caminho legado abaixo.
  }

  // Legado (somente compatibilidade): leitura direta. Só vale se trouxer
  // UMA LINHA REAL — ausência de linha para outro usuário NÃO é "user",
  // é "desconhecido" (a RLS pode estar ocultando um admin).
  try {
    const { data, error } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", targetUserId)
      .maybeSingle()
    if (error || !data?.role) return null
    return asUserRole(data.role)
  } catch {
    return null
  }
}

export interface AccessDecision {
  allowed: boolean
  reason: string
}

/**
 * G1.1 (G-01) — decisão única para INICIAR suporte/impersonação.
 * Matriz (contrato preservado): user→ninguém; moderator→user;
 * moderator→moderator/admin negados; admin→user/moderator; admin→admin negado.
 * `targetRole === null` (falha de resolução) → NEGADO (fail-closed).
 */
export function decideSupportAccess(
  operatorRole: UserRole,
  targetRole: TargetRoleResolution,
): AccessDecision {
  if (targetRole === null) {
    return {
      allowed: false,
      reason: "Não foi possível verificar o papel do usuário alvo. Acesso negado por segurança.",
    }
  }
  if (canOperatorAccessTarget(operatorRole, targetRole)) {
    return { allowed: true, reason: "ok" }
  }
  if (operatorRole === "user") {
    return { allowed: false, reason: "Operação não permitida para este perfil." }
  }
  return {
    allowed: false,
    reason: "Operação não permitida: moderadores não podem acessar contas de administradores.",
  }
}

/**
 * G1.1 (G-03) — decisão única para LEITURAS administrativas
 * (`searchUsers`, `getUserDetails`). Regra: moderator lê user/moderator,
 * NUNCA admin; admin lê todos. `null` → negado (fail-closed).
 * (Suporte continua mais restrito: moderator→moderator é negado lá.)
 */
export function decideAdminReadAccess(
  operatorRole: UserRole,
  targetRole: TargetRoleResolution,
): AccessDecision {
  if (targetRole === null) {
    return {
      allowed: false,
      reason: "Não foi possível verificar o papel do usuário alvo. Acesso negado por segurança.",
    }
  }
  if (operatorRole === "admin") return { allowed: true, reason: "ok" }
  if (operatorRole === "moderator") {
    if (targetRole === "admin") {
      return {
        allowed: false,
        reason: "Operação não permitida: moderadores não podem acessar contas de administradores.",
      }
    }
    return { allowed: true, reason: "ok" }
  }
  return { allowed: false, reason: "Acesso negado: operação restrita à equipe de moderação e administração." }
}

/**
 * Validação: exige que o usuário seja Moderador ou Administrador.
 */
export async function requireModeratorOrAdmin(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ role: "moderator" | "admin" }> {
  const role = await getUserRole(supabase, userId)
  if (role !== "moderator" && role !== "admin") {
    throw new Error("Acesso negado: operação restrita à equipe de moderação e administração.")
  }
  return { role }
}

/**
 * Valida a hierarquia de acesso em modo suporte:
 * - USER: não pode impersonar ninguém.
 * - MODERATOR: pode impersonar USER, mas NUNCA ADMIN.
 * - ADMIN: pode impersonar USER e MODERATOR.
 */
export function canOperatorAccessTarget(
  operatorRole: UserRole,
  targetRole: UserRole,
): boolean {
  if (operatorRole === "user") return false
  if (operatorRole === "moderator") {
    return targetRole === "user"
  }
  if (operatorRole === "admin") {
    return targetRole === "user" || targetRole === "moderator"
  }
  return false
}

/**
 * Busca e valida uma sessão ativa de suporte vinculada ao moderador.
 * Invalida automaticamente sessões com expires_at ultrapassado.
 *
 * A0 item 3: o token do cookie é OBRIGATÓRIO. Sem token (cookie ausente,
 * vazio ou só espaços) não há modo suporte — nunca vale a sessão ACTIVE
 * mais recente do operador. Token inválido, de outro operador, de sessão
 * encerrada/revogada (status != ACTIVE) ou expirada também retorna null.
 * É este caminho único que alimenta o usuário efetivo, o banner e as
 * actions (via getEffectiveSessionUser/getEffectiveUserId).
 */
export async function getActiveSupportSession(
  supabase: SupabaseClient,
  moderatorId: string,
  sessionToken?: string | null,
): Promise<ActiveSupportSession | null> {
  if (!moderatorId) return null
  if (!sessionToken || sessionToken.trim() === "") return null

  const { data: sessionRow, error } = await supabase
    .from("support_sessions")
    .select(`
      id,
      moderator_id,
      target_user_id,
      session_token,
      started_at,
      expires_at,
      status
    `)
    .eq("moderator_id", moderatorId)
    .eq("status", "ACTIVE")
    .eq("session_token", sessionToken)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error || !sessionRow) return null

  // Defesa em profundidade: a linha precisa ser exatamente a do token
  // apresentado, do próprio operador e ainda ACTIVE.
  if (
    sessionRow.moderator_id !== moderatorId ||
    sessionRow.session_token !== sessionToken ||
    sessionRow.status !== "ACTIVE"
  ) {
    return null
  }

  const now = new Date()
  const expiresAt = new Date(sessionRow.expires_at)

  // Se a sessão expirou (ou a data é inválida), marca como EXPIRED no banco
  if (!(expiresAt.getTime() > now.getTime())) {
    await supabase
      .from("support_sessions")
      .update({ status: "EXPIRED", ended_at: now.toISOString() })
      .eq("id", sessionRow.id)
      .eq("moderator_id", moderatorId)
      .eq("session_token", sessionToken)

    return null
  }

  // Buscar dados básicos do alvo para exibição no banner
  const { data: targetProfile } = await supabase
    .from("profiles")
    .select("name, full_name, email")
    .eq("id", sessionRow.target_user_id)
    .maybeSingle()

  const targetName =
    targetProfile?.name ||
    targetProfile?.full_name ||
    targetProfile?.email?.split("@")[0] ||
    "Estudante"

  return {
    id: sessionRow.id,
    moderatorId: sessionRow.moderator_id,
    targetUserId: sessionRow.target_user_id,
    targetUserName: targetName,
    targetUserEmail: targetProfile?.email || "",
    sessionToken: sessionRow.session_token,
    startedAt: sessionRow.started_at,
    expiresAt: sessionRow.expires_at,
    status: sessionRow.status as "ACTIVE",
  }
}

export interface EndedSupportSession {
  id: string
  targetUserId: string
}

/**
 * A0 item 3: encerra no banco TODAS as sessões ACTIVE do próprio
 * operador, sem depender do cookie (ausente, expirado ou inválido).
 *
 * Segurança: o filtro é sempre `moderator_id = operador autenticado` +
 * `status = ACTIVE` — nunca encerra sessão de outro operador, mesmo que
 * um cookie adulterado aponte para ela. Lança em erro do banco para o
 * chamador não anunciar sucesso sem o encerramento ter acontecido.
 * Retorna as sessões efetivamente encerradas (para a trilha de auditoria).
 */
export async function endOwnActiveSupportSessions(
  supabase: SupabaseClient,
  moderatorId: string,
): Promise<EndedSupportSession[]> {
  if (!moderatorId) {
    throw new Error("Operador não identificado para encerrar o suporte.")
  }

  // Sem sessão ACTIVE, encerrar é no-op de verdade (zero escritas):
  // o endSupport idempotente não deve gravar UPDATE à toa. A corrida
  // (sessão criada entre este select e o update) continua coberta pela
  // verificação pós-encerramento abaixo quando há o que encerrar.
  const { data: active, error: activeError } = await supabase
    .from("support_sessions")
    .select("id")
    .eq("moderator_id", moderatorId)
    .eq("status", "ACTIVE")

  if (activeError) {
    throw new Error("Não foi possível encerrar a sessão de suporte no banco.")
  }
  if ((active ?? []).length === 0) return []

  const { data, error } = await supabase
    .from("support_sessions")
    .update({ status: "ENDED", ended_at: new Date().toISOString() })
    .eq("moderator_id", moderatorId)
    .eq("status", "ACTIVE")
    .select("id, target_user_id")

  if (error) {
    throw new Error("Não foi possível encerrar a sessão de suporte no banco.")
  }

  // Verificação pós-encerramento: um UPDATE barrado pela RLS afeta 0
  // linhas sem erro — se ainda restar ACTIVE do operador, é falha, não
  // sucesso.
  const { data: remaining, error: remainingError } = await supabase
    .from("support_sessions")
    .select("id")
    .eq("moderator_id", moderatorId)
    .eq("status", "ACTIVE")

  if (remainingError || (remaining ?? []).length > 0) {
    throw new Error("Não foi possível encerrar a sessão de suporte no banco.")
  }

  return (data ?? []).map((row) => ({
    id: row.id as string,
    targetUserId: row.target_user_id as string,
  }))
}
