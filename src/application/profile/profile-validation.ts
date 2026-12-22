/**
 * A3 — sanitização/validação no servidor do payload de Minha Conta.
 *
 * A Server Action recebe o objeto que o cliente mandar: tipos do
 * TypeScript não existem em runtime. Sem esta camada, payload direto
 * gravava avatar_url arbitrário (data: SVG/HTML, URL externa de
 * rastreio, base64 gigante), strings sem teto, tipos errados e
 * preferences JSON ilimitado. Aqui só passa a allowlist conhecida, com
 * tipo, tamanho e formato conferidos campo a campo; qualquer campo fora
 * da allowlist (id, email como coluna, role, onboarding_completed etc.)
 * é descartado e nunca chega ao UPDATE.
 *
 * Módulo puro (sem I/O) para teste isolado. A troca de e-mail NÃO é um
 * campo gravável: ela sai daqui separada (emailChange) e só é disparada
 * no provedor de autenticação — profiles.email nunca recebe o endereço
 * novo antes da confirmação.
 */

import { isBrazilUf, normalizeBrazilUfInput } from "@/domain/profile/brazil-uf"
import { hasControlChars, normalizeEmailInput } from "@/infrastructure/email/email-address"

import { parseAvatarDataUrl } from "./avatar-validation"

export { normalizeEmailInput }

export interface SanitizedProfileUpdate {
  /** Colunas de profiles prontas para o UPDATE (só allowlist). */
  updateData: Record<string, unknown>
  /** Novo e-mail normalizado, se diferente do atual; nunca vai p/ profiles. */
  emailChange: string | null
}

export type ProfileSanitizationResult =
  | { ok: true; value: SanitizedProfileUpdate }
  | { ok: false; error: string }

const MAX_NAME_LENGTH = 120
const MAX_NICKNAME_LENGTH = 60
const MAX_CITY_LENGTH = 120
const MAX_GENDER_LENGTH = 60
const MAX_PREFERENCES_JSON_LENGTH = 32 * 1024
const MAX_PREFERENCES_DEPTH = 6
const MAX_PREFERENCES_NODES = 500
const MAX_CUSTOM_CATEGORIES = 100
const MAX_CATEGORY_LENGTH = 80

// Caracteres de controle (nenhum: nome/cidade não precisam deles) são
// conferidos por hasControlChars (email-address), sem regex de controle.

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

type TextResult = { ok: true; value: string | null } | { ok: false; error: string }

function sanitizeText(value: unknown, label: string, maxLength: number): TextResult {
  if (value === null || value === undefined) return { ok: true, value: null }
  if (typeof value !== "string") return { ok: false, error: `${label} inválido.` }
  const trimmed = value.trim()
  if (trimmed.length === 0) return { ok: true, value: null }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label} deve ter no máximo ${maxLength} caracteres.` }
  }
  if (hasControlChars(trimmed)) return { ok: false, error: `${label} inválido.` }
  return { ok: true, value: trimmed }
}

function sanitizeBirthday(value: unknown): TextResult {
  if (value === null || value === undefined || value === "") return { ok: true, value: null }
  if (typeof value !== "string") return { ok: false, error: "Data de nascimento inválida." }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return { ok: false, error: "Data de nascimento inválida." }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  const isRealDate =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  if (!isRealDate || year < 1900) return { ok: false, error: "Data de nascimento inválida." }
  // Tolerância de 1 dia para fuso (aniversário "hoje" no Brasil vs. UTC).
  if (date.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
    return { ok: false, error: "Data de nascimento inválida." }
  }
  return { ok: true, value: value.trim() }
}

/**
 * Avatar gravável: null, data URL validada de verdade (magic bytes,
 * tamanho, dimensões) ou URL https de origem conhecida — o bucket
 * avatars do próprio Supabase, no caminho do próprio usuário, ou o
 * avatar do Google (login social). Qualquer outra URL (http, host
 * arbitrário, javascript:, data: SVG/HTML) é rejeitada: avatar aparece
 * para outros usuários no ranking, então URL livre viraria rastreio/
 * conteúdo arbitrário exibido a terceiros.
 */
export function validateAvatarUrl(
  value: unknown,
  context: { userId: string; supabaseUrl: string | null | undefined },
): TextResult {
  if (value === null || value === undefined || value === "") return { ok: true, value: null }
  if (typeof value !== "string") return { ok: false, error: "Foto de perfil inválida." }

  if (value.startsWith("data:")) {
    const parsed = parseAvatarDataUrl(value)
    if (!parsed.ok) return { ok: false, error: parsed.error ?? "Foto de perfil inválida." }
    return { ok: true, value }
  }

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return { ok: false, error: "Foto de perfil inválida." }
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    return { ok: false, error: "Foto de perfil inválida." }
  }

  // Avatar do Google (login social grava esse host no profile).
  if (url.hostname === "googleusercontent.com" || url.hostname.endsWith(".googleusercontent.com")) {
    return { ok: true, value }
  }

  // Bucket avatars do próprio projeto, caminho do próprio usuário:
  // /storage/v1/object/public/avatars/<userId>/avatar.(jpg|jpeg|png|webp)[?t=123]
  // (.jpeg é o mesmo JPEG do .jpg: arquivo já gravado com essa extensão
  // na pasta do dono não pode sumir do ranking/header por causa do nome.)
  if (context.supabaseUrl) {
    let supabaseHost: string | null = null
    try {
      supabaseHost = new URL(context.supabaseUrl).host
    } catch {
      supabaseHost = null
    }
    const ownAvatarPath = new RegExp(
      `^/storage/v1/object/public/avatars/${context.userId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/avatar\\.(jpg|jpeg|png|webp)$`,
    )
    if (supabaseHost && url.host === supabaseHost && ownAvatarPath.test(url.pathname)) {
      const queryOk = url.search === "" || /^\?t=\d+$/.test(url.search)
      if (queryOk) return { ok: true, value }
    }
  }

  return { ok: false, error: "Foto de perfil inválida. Envie a imagem pelo botão de foto." }
}

const BOOLEAN_PREFERENCE_KEYS = [
  "publicProfile",
  "notifyConstancia",
  "notifyRevisao",
  "notifyFeedback",
  "notifyResumoSemanal",
  "notifyImportacoes",
  "notifyRanking",
  "emails_enabled",
  "resumo_semanal",
  "lembretes_estudo",
  "revisoes",
  "importacoes",
  "ranking",
  "marketing",
] as const

function validatePreferencesShape(value: unknown, depth: number, budget: { nodes: number }): string | null {
  budget.nodes += 1
  if (budget.nodes > MAX_PREFERENCES_NODES) return "Preferências grandes demais."
  if (value === null || typeof value === "boolean") return null
  if (typeof value === "number") {
    return Number.isFinite(value) ? null : "Preferências inválidas."
  }
  if (typeof value === "string") {
    return value.length <= 500 && !hasControlChars(value) ? null : "Preferências inválidas."
  }
  if (Array.isArray(value)) {
    if (depth >= MAX_PREFERENCES_DEPTH || value.length > MAX_CUSTOM_CATEGORIES) {
      return "Preferências inválidas."
    }
    for (const item of value) {
      const error = validatePreferencesShape(item, depth + 1, budget)
      if (error) return error
    }
    return null
  }
  if (isPlainObject(value)) {
    if (depth >= MAX_PREFERENCES_DEPTH) return "Preferências inválidas."
    for (const [key, item] of Object.entries(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype" || key.length > 100) {
        return "Preferências inválidas."
      }
      const error = validatePreferencesShape(item, depth + 1, budget)
      if (error) return error
    }
    return null
  }
  return "Preferências inválidas."
}

type PreferencesResult =
  | { ok: true; value: Record<string, unknown> | null }
  | { ok: false; error: string }

function sanitizePreferences(value: unknown): PreferencesResult {
  if (value === null || value === undefined) return { ok: true, value: null }
  if (!isPlainObject(value)) return { ok: false, error: "Preferências inválidas." }

  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    return { ok: false, error: "Preferências inválidas." }
  }
  if (serialized.length > MAX_PREFERENCES_JSON_LENGTH) {
    return { ok: false, error: "Preferências grandes demais." }
  }
  const shapeError = validatePreferencesShape(value, 0, { nodes: 0 })
  if (shapeError) return { ok: false, error: shapeError }

  // Chaves conhecidas com tipo errado quebram telas que leem preferences
  // (ex.: publicProfile "false" em string é truthy). Confere as conhecidas;
  // desconhecidas passam dentro dos tetos acima (compatibilidade).
  for (const key of BOOLEAN_PREFERENCE_KEYS) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") {
      return { ok: false, error: "Preferências inválidas." }
    }
  }
  if (
    value["firstDayOfWeek"] !== undefined &&
    value["firstDayOfWeek"] !== "Domingo" &&
    value["firstDayOfWeek"] !== "Segunda-feira"
  ) {
    return { ok: false, error: "Preferências inválidas." }
  }
  if (value["avatarType"] !== undefined && value["avatarType"] !== "foto" && value["avatarType"] !== "iniciais") {
    return { ok: false, error: "Preferências inválidas." }
  }
  if (value["nameType"] !== undefined && value["nameType"] !== "nome" && value["nameType"] !== "apelido") {
    return { ok: false, error: "Preferências inválidas." }
  }
  const categories = value["customCategories"]
  if (categories !== undefined) {
    if (!Array.isArray(categories) || categories.length > MAX_CUSTOM_CATEGORIES) {
      return { ok: false, error: "Categorias inválidas." }
    }
    for (const category of categories) {
      if (typeof category !== "string" || category.trim().length === 0 || category.length > MAX_CATEGORY_LENGTH) {
        return { ok: false, error: "Categorias inválidas." }
      }
    }
  }
  const thresholds = value["performanceThresholds"]
  if (thresholds !== undefined) {
    if (!isPlainObject(thresholds)) return { ok: false, error: "Preferências inválidas." }
    for (const key of ["ruimMax", "regularMax"]) {
      const threshold = thresholds[key]
      if (threshold !== undefined && (typeof threshold !== "number" || threshold < 0 || threshold > 100)) {
        return { ok: false, error: "Preferências inválidas." }
      }
    }
  }

  return { ok: true, value }
}

/**
 * Sanitiza o payload inteiro ANTES de qualquer efeito colateral (UPDATE
 * ou troca de e-mail): ou tudo é válido, ou nada é gravado.
 */
export function sanitizeProfileUpdate(
  input: unknown,
  context: { userId: string; currentEmail: string | null | undefined; supabaseUrl: string | null | undefined },
): ProfileSanitizationResult {
  if (!isPlainObject(input)) return { ok: false, error: "Dados do perfil inválidos." }

  const updateData: Record<string, unknown> = {}

  const textFields: Array<[key: string, label: string, maxLength: number]> = [
    ["name", "Nome", MAX_NAME_LENGTH],
    ["full_name", "Nome", MAX_NAME_LENGTH],
    ["nickname", "Apelido", MAX_NICKNAME_LENGTH],
    ["gender", "Gênero", MAX_GENDER_LENGTH],
    ["city", "Cidade", MAX_CITY_LENGTH],
  ]
  for (const [key, label, maxLength] of textFields) {
    if (input[key] !== undefined) {
      const result = sanitizeText(input[key], label, maxLength)
      if (!result.ok) return result
      updateData[key] = result.value
    }
  }

  if (input["birthday"] !== undefined) {
    const result = sanitizeBirthday(input["birthday"])
    if (!result.ok) return result
    updateData["birthday"] = result.value
  }

  if (input["uf"] !== undefined) {
    const normalizedUf = normalizeBrazilUfInput(input["uf"])
    if (input["uf"] !== null && typeof input["uf"] !== "string") {
      return { ok: false, error: "UF inválida. Selecione um estado válido." }
    }
    if (normalizedUf === "") {
      updateData["uf"] = null
    } else if (isBrazilUf(normalizedUf)) {
      updateData["uf"] = normalizedUf
    } else {
      return { ok: false, error: "UF inválida. Selecione um estado válido." }
    }
  }

  if (input["avatar_url"] !== undefined) {
    const result = validateAvatarUrl(input["avatar_url"], context)
    if (!result.ok) return result
    updateData["avatar_url"] = result.value
  }

  if (input["week_start_day"] !== undefined) {
    const weekStartDay = input["week_start_day"]
    if (weekStartDay === null) {
      updateData["week_start_day"] = null
    } else if (
      typeof weekStartDay === "number" &&
      Number.isInteger(weekStartDay) &&
      weekStartDay >= 0 &&
      weekStartDay <= 6
    ) {
      updateData["week_start_day"] = weekStartDay
    } else {
      return { ok: false, error: "Dia de início da semana inválido." }
    }
  }

  if (input["preferences"] !== undefined) {
    const result = sanitizePreferences(input["preferences"])
    if (!result.ok) return result
    updateData["preferences"] = result.value
    // Sincroniza week_start_day a partir da preferência (comportamento atual).
    const firstDay = result.value?.["firstDayOfWeek"]
    if (firstDay !== undefined) {
      updateData["week_start_day"] = firstDay === "Segunda-feira" ? 1 : 0
    }
  }

  // E-mail: nunca entra em updateData. Só vira pedido de troca no provedor
  // se for formato válido e diferente do e-mail vigente confirmado.
  let emailChange: string | null = null
  if (input["email"] !== undefined && input["email"] !== null && input["email"] !== "") {
    const normalized = normalizeEmailInput(input["email"])
    if (!normalized) return { ok: false, error: "E-mail inválido. Verifique o endereço informado." }
    const current = context.currentEmail?.trim().toLowerCase() ?? null
    if (normalized !== current) emailChange = normalized
  }

  return { ok: true, value: { updateData, emailChange } }
}
