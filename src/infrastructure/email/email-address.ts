/**
 * A3 — normalização/validação de endereço de e-mail (módulo puro).
 * Usado pela troca de e-mail do perfil e pelo serviço de envio, para os
 * dois lados concordarem sobre o que é um endereço aceitável.
 */

const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/

/**
 * Caracteres de controle C0/DEL, conferidos por código (sem regex com
 * controle literal, que o lint proíbe — no-control-regex). Mesma faixa
 * da regex anterior: U+0000–U+001F e U+007F.
 */
export function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Troca cada caractere de controle por um espaço (ou cada sequência
 * deles por um espaço só, com collapseRuns) — equivalente às regexes
 * de sanitização anteriores, sem controle literal em regex.
 */
export function replaceControlChars(value: string, collapseRuns = false): string {
  let result = ""
  let previousWasControl = false
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    const isControl = code <= 0x1f || code === 0x7f
    if (isControl) {
      if (!collapseRuns || !previousWasControl) result += " "
    } else {
      result += value.charAt(index)
    }
    previousWasControl = isControl
  }
  return result
}

/** Normaliza (trim + minúsculas) e valida formato; null se inválido. */
export function normalizeEmailInput(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim().toLowerCase()
  if (normalized.length === 0 || normalized.length > 254) return null
  const atIndex = normalized.lastIndexOf("@")
  if (atIndex < 1 || atIndex > 64) return null
  if (hasControlChars(normalized) || /\s/.test(normalized)) return null
  if (!EMAIL_PATTERN.test(normalized)) return null
  return normalized
}

/**
 * Valida um remetente no formato "email" ou "Nome <email>" sem quebra de
 * linha (injeção de cabeçalho). Retorna o valor aparado ou null.
 */
export function normalizeFromAddress(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 320 || hasControlChars(trimmed)) return null
  const angleMatch = /^[^<>\r\n]{0,100}<([^<>]+)>$/.exec(trimmed)
  const address = angleMatch ? angleMatch[1] : trimmed
  return normalizeEmailInput(address) ? trimmed : null
}
