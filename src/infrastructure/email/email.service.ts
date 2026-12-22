import { hasControlChars, normalizeEmailInput, normalizeFromAddress } from "./email-address"
import {
  EMAIL_RECIPIENT_RATE_LIMITS,
  hashRateLimitKey,
  sharedEmailRateLimiter,
} from "./email-rate-limit"
import {
  getImportCompletedEmailTemplate,
  getStudyReminderEmailTemplate,
  getTestEmailTemplate,
  getWeeklySummaryEmailTemplate,
  getWelcomeEmailTemplate,
} from "./email.templates"
import type {
  ImportCompletedStats,
  SendEmailOptions,
  SendEmailResult,
  StudyReminderDetails,
  WeeklySummaryStats,
} from "./email.types"
import { getAppUrl, getDefaultFromEmail, getResendClient, isResendConfigured } from "./resend.client"

/**
 * A3 — envio transacional com rate limit por destinatário (todos os
 * destinatários, não só o primeiro), validação de cabeçalhos (sem
 * injeção de CRLF em assunto/remetente/destinatário) e logs sem PII:
 * nenhum log contém e-mail (nem mascarado), nome, assunto, conteúdo ou
 * mensagem crua do provedor — só categoria, código e duração.
 */

const MAX_RECIPIENTS = 5
const MAX_SUBJECT_LENGTH = 200
const MAX_HTML_LENGTH = 256 * 1024
const MAX_TEXT_LENGTH = 64 * 1024

// Idempotência / prevenção de duplo clique (30 segundos). A chave é
// guardada só como hash: nunca contém destinatário nem assunto em claro.
const idempotencyMap = new Map<string, { timestamp: number; result: SendEmailResult }>()
const IDEMPOTENCY_WINDOW_MS = 30 * 1000
const MAX_IDEMPOTENCY_KEYS = 10_000

function cleanupIdempotencyMap(now: number) {
  for (const [key, value] of idempotencyMap) {
    if (now - value.timestamp > IDEMPOTENCY_WINDOW_MS) idempotencyMap.delete(key)
  }
  while (idempotencyMap.size > MAX_IDEMPOTENCY_KEYS) {
    const oldest = idempotencyMap.keys().next().value
    if (oldest === undefined) break
    idempotencyMap.delete(oldest)
  }
}

function safeCategoryTag(options: SendEmailOptions): string {
  const raw = (Array.isArray(options.tags) ? options.tags : []).find((t) => t?.name === "category")?.value ?? "general"
  return typeof raw === "string" && /^[a-z0-9_-]{1,40}$/.test(raw) ? raw : "general"
}

function providerErrorName(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name
  return typeof name === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(name) ? name : "erro-do-provedor"
}

export async function sendEmail(options: SendEmailOptions): Promise<SendEmailResult> {
  if (!options || typeof options !== "object") {
    return { success: false, error: "Conteúdo do e-mail inválido." }
  }
  const now = Date.now()
  cleanupIdempotencyMap(now)
  const categoryTag = safeCategoryTag(options)

  // Destinatários: todos validados e normalizados (antes só o primeiro
  // era conferido/limitado; os demais iam sem rate limit nenhum).
  const rawRecipients = Array.isArray(options.to) ? options.to : [options.to]
  if (rawRecipients.length === 0 || rawRecipients.length > MAX_RECIPIENTS) {
    return { success: false, error: "Destinatário não especificado." }
  }
  const recipients: string[] = []
  for (const raw of rawRecipients) {
    const normalized = normalizeEmailInput(raw)
    if (!normalized) return { success: false, error: "Endereço de e-mail do destinatário inválido." }
    if (!recipients.includes(normalized)) recipients.push(normalized)
  }

  // Cabeçalhos/conteúdo: tetos e nada de CRLF (injeção de cabeçalho).
  if (
    typeof options.subject !== "string" ||
    options.subject.trim().length === 0 ||
    options.subject.length > MAX_SUBJECT_LENGTH ||
    hasControlChars(options.subject) ||
    typeof options.html !== "string" ||
    options.html.length === 0 ||
    options.html.length > MAX_HTML_LENGTH ||
    (options.text !== undefined &&
      (typeof options.text !== "string" || options.text.length > MAX_TEXT_LENGTH))
  ) {
    return { success: false, error: "Conteúdo do e-mail inválido." }
  }
  const from = normalizeFromAddress(options.from ?? getDefaultFromEmail())
  if (!from) return { success: false, error: "Remetente de e-mail inválido." }
  const replyTo = options.replyTo === undefined ? undefined : normalizeEmailInput(options.replyTo)
  if (options.replyTo !== undefined && !replyTo) {
    return { success: false, error: "Endereço de resposta inválido." }
  }
  const tags = (Array.isArray(options.tags) ? options.tags : []).filter(
    (tag) =>
      typeof tag?.name === "string" &&
      typeof tag?.value === "string" &&
      /^[A-Za-z0-9_-]{1,40}$/.test(tag.name) &&
      /^[A-Za-z0-9_-]{1,80}$/.test(tag.value),
  )

  // Idempotência (duplo clique/reenvio acidental em 30s), chave com hash.
  const idempotencyKey = hashRateLimitKey(
    options.idempotencyKey ?? `${recipients.join(",")}:${options.subject.trim()}`,
  )
  const existing = idempotencyMap.get(idempotencyKey)
  if (existing && now - existing.timestamp < IDEMPOTENCY_WINDOW_MS) {
    return existing.result
  }

  // Rate limit por destinatário: 5/min e 30/hora, para TODOS os
  // destinatários. Variar o assunto não contorna (a chave é o endereço).
  for (const recipient of recipients) {
    const allowed = sharedEmailRateLimiter.tryConsumeAll(
      `recipient:${recipient}`,
      EMAIL_RECIPIENT_RATE_LIMITS,
    )
    if (!allowed) {
      console.warn(`[EmailService] rate limit excedido (categoria: ${categoryTag})`)
      return {
        success: false,
        error: "Limite de envios excedido para este e-mail. Aguarde antes de tentar novamente.",
      }
    }
  }

  const client = getResendClient()
  if (!client || !isResendConfigured()) {
    console.error(`[EmailService] servico de e-mail nao configurado (categoria: ${categoryTag})`)
    return {
      success: false,
      error: "Serviço de e-mail não configurado no servidor.",
      simulated: true,
    }
  }

  try {
    const startTime = Date.now()
    const response = await client.emails.send({
      from,
      to: recipients,
      subject: options.subject,
      html: options.html,
      ...(options.text ? { text: options.text } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(tags.length > 0 ? { tags } : {}),
    })
    const durationMs = Date.now() - startTime

    if (response.error) {
      // Mensagem crua do provedor pode conter endereço/conteúdo: loga só
      // o nome do erro e devolve texto genérico.
      console.error(
        `[EmailService] falha do provedor (categoria: ${categoryTag}, erro: ${providerErrorName(response.error)}, ${durationMs}ms)`,
      )
      return { success: false, error: "Não foi possível enviar o e-mail. Tente novamente." }
    }

    const messageId = response.data?.id
    const result: SendEmailResult = {
      success: true,
      ...(messageId ? { id: messageId } : {}),
    }
    idempotencyMap.set(idempotencyKey, { timestamp: Date.now(), result })
    return result
  } catch {
    console.error(`[EmailService] excecao ao enviar (categoria: ${categoryTag})`)
    return { success: false, error: "Não foi possível enviar o e-mail. Tente novamente." }
  }
}

/** Envia e-mail de teste para validação de infraestrutura. */
export async function sendTestEmail({
  to,
  name,
}: {
  to: string
  name?: string | null
}): Promise<SendEmailResult> {
  const appUrl = getAppUrl()
  const template = getTestEmailTemplate({
    ...(name ? { name } : {}),
    email: to,
    appUrl,
  })
  return sendEmail({
    to,
    subject: template.subject,
    html: template.html,
    text: template.text,
    tags: [{ name: "category", value: "test" }],
  })
}

/** Envia e-mail de boas-vindas para novos usuários. */
export async function sendWelcomeEmail({
  to,
  name,
}: {
  to: string
  name?: string | null
}): Promise<SendEmailResult> {
  const appUrl = getAppUrl()
  const template = getWelcomeEmailTemplate({
    ...(name ? { name } : {}),
    appUrl,
  })
  return sendEmail({
    to,
    subject: template.subject,
    html: template.html,
    text: template.text,
    tags: [{ name: "category", value: "welcome" }],
  })
}

/** Envia resumo semanal de estudos. */
export async function sendWeeklySummaryEmail({
  to,
  name,
  stats,
}: {
  to: string
  name?: string | null
  stats: WeeklySummaryStats
}): Promise<SendEmailResult> {
  const appUrl = getAppUrl()
  const template = getWeeklySummaryEmailTemplate({
    ...(name ? { name } : {}),
    stats,
    appUrl,
  })
  return sendEmail({
    to,
    subject: template.subject,
    html: template.html,
    text: template.text,
    tags: [{ name: "category", value: "weekly_summary" }],
  })
}

/** Envia notificação de importação de histórico concluída. */
export async function sendImportCompletedEmail({
  to,
  name,
  stats,
}: {
  to: string
  name?: string | null
  stats: ImportCompletedStats
}): Promise<SendEmailResult> {
  const appUrl = getAppUrl()
  const template = getImportCompletedEmailTemplate({
    ...(name ? { name } : {}),
    stats,
    appUrl,
  })
  return sendEmail({
    to,
    subject: template.subject,
    html: template.html,
    text: template.text,
    tags: [{ name: "category", value: "import_completed" }],
  })
}

/** Envia lembrete de estudos ou revisões pendentes. */
export async function sendStudyReminderEmail({
  to,
  name,
  details,
}: {
  to: string
  name?: string | null
  details: StudyReminderDetails
}): Promise<SendEmailResult> {
  const appUrl = getAppUrl()
  const template = getStudyReminderEmailTemplate({
    ...(name ? { name } : {}),
    details,
    appUrl,
  })
  return sendEmail({
    to,
    subject: template.subject,
    html: template.html,
    text: template.text,
    tags: [{ name: "category", value: "study_reminder" }],
  })
}
