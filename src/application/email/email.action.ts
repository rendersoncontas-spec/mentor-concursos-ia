"use server"

import { normalizeEmailInput, replaceControlChars } from "@/infrastructure/email/email-address"
import {
  EMAIL_ACTION_RATE_LIMITS,
  sharedEmailRateLimiter,
} from "@/infrastructure/email/email-rate-limit"
import { sendTestEmail, sendWelcomeEmail } from "@/infrastructure/email/email.service"
import { isResendConfigured } from "@/infrastructure/email/resend.client"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

/**
 * A3 — e-mail transacional disparável pelo usuário:
 *  - só autenticado, e o destinatário é sempre o e-mail vigente
 *    confirmado da própria conta (nunca profiles.email, que pode estar
 *    pendente/desatualizado, e nunca um endereço vindo do cliente);
 *  - rate limit por usuário/categoria: camada durável via RPC
 *    consume_email_rate_limit (migração 20261222_a3_email_rate_limit,
 *    ainda não aplicada) com fallback para o limitador em memória
 *    enquanto a migração não existe — sem ela, o limite vale por
 *    instância do servidor, não somado entre instâncias;
 *  - logs sem PII: sem e-mail, nome ou user id, só categoria/código.
 */

type EmailActionCategory = keyof typeof EMAIL_ACTION_RATE_LIMITS

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "string" || typeof code === "number" ? String(code) : "sem-codigo"
}

function safeDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const cleaned = replaceControlChars(value).trim().slice(0, 120)
  return cleaned.length > 0 ? cleaned : null
}

async function consumeUserEmailQuota(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  category: EmailActionCategory,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("consume_email_rate_limit", {
    p_category: category,
  })
  if (!error && typeof data === "boolean") {
    return data
  }
  // Migração ainda não aplicada (função inexistente) ou falha da RPC:
  // cai para o limitador em memória em vez de liberar sem limite.
  console.warn(
    `[EmailAction] rate limit duravel indisponivel, usando memoria (categoria: ${category}, codigo: ${errorCode(error)})`,
  )
  return sharedEmailRateLimiter.tryConsume(
    `user:${userId}:${category}`,
    EMAIL_ACTION_RATE_LIMITS[category],
  )
}

async function loadOwnRecipient(category: EmailActionCategory): Promise<
  | { ok: true; email: string; name: string }
  | { ok: false; error: string }
> {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return { ok: false, error: "Usuário não autenticado." }
  }

  const recipientEmail = normalizeEmailInput(user.email)
  if (!recipientEmail) {
    return { ok: false, error: "E-mail da conta autenticada não encontrado." }
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("name, full_name, nickname, preferences")
    .eq("id", user.id)
    .maybeSingle()

  if (category === "welcome") {
    const prefs = profile?.preferences as Record<string, unknown> | null
    if (prefs && prefs["emails_enabled"] === false) {
      return { ok: false, error: "" }
    }
  }

  const allowed = await consumeUserEmailQuota(supabase, user.id, category)
  if (!allowed) {
    return {
      ok: false,
      error: "Limite de envios excedido. Aguarde alguns minutos antes de tentar novamente.",
    }
  }

  const name =
    safeDisplayName(profile?.nickname) ??
    safeDisplayName(profile?.name) ??
    safeDisplayName(profile?.full_name) ??
    safeDisplayName(user.user_metadata?.["name"]) ??
    safeDisplayName(user.user_metadata?.["full_name"]) ??
    "Estudante"

  return { ok: true, email: recipientEmail, name }
}

export async function sendTestEmailAction(): Promise<{
  success: boolean
  error?: string
  message?: string
  messageId?: string
  recipient?: string
}> {
  if (isMaintenanceMode()) {
    return { success: false, error: "Sistema temporariamente indisponível." }
  }
  try {
    const own = await loadOwnRecipient("test")
    if (!own.ok) return { success: false, error: own.error }

    const result = await sendTestEmail({ to: own.email, name: own.name })
    if (!result.success) {
      return {
        success: false,
        recipient: own.email,
        error: result.error || "Não foi possível enviar o e-mail de teste.",
      }
    }
    return {
      success: true,
      recipient: own.email,
      ...(result.id ? { messageId: result.id } : {}),
      message: `E-mail de teste enviado com sucesso para ${own.email}!`,
    }
  } catch {
    console.error("[EmailAction] erro interno ao enviar e-mail de teste")
    return { success: false, error: "Erro interno ao enviar e-mail de teste." }
  }
}

export async function sendWelcomeEmailAction(): Promise<{
  success: boolean
  error?: string
  messageId?: string
}> {
  if (isMaintenanceMode()) {
    return { success: false, error: "Sistema temporariamente indisponível." }
  }
  try {
    const own = await loadOwnRecipient("welcome")
    if (!own.ok) {
      // error vazio = usuário desativou e-mails nas preferências:
      // sucesso silencioso, como antes.
      if (own.error === "") return { success: true }
      return { success: false, error: own.error }
    }

    const result = await sendWelcomeEmail({ to: own.email, name: own.name })
    return {
      success: result.success,
      ...(result.id ? { messageId: result.id } : {}),
      ...(result.error ? { error: result.error } : {}),
    }
  } catch {
    console.error("[EmailAction] erro interno ao enviar boas-vindas")
    return { success: false, error: "Erro interno ao enviar boas-vindas." }
  }
}

/**
 * Status de configuração do envio: só para usuário autenticado. Sem
 * sessão, responde como não configurado (não vaza estado da infra).
 */
export async function checkResendStatusAction(): Promise<{
  configured: boolean
}> {
  if (isMaintenanceMode()) return { configured: false }
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) return { configured: false }
    return { configured: isResendConfigured() }
  } catch {
    return { configured: false }
  }
}
