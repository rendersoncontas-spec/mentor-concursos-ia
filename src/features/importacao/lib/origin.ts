import type { OriginSource } from "@/domain/study-history/study-history.types"

/**
 * Arquitetura de fonte/plataforma de origem, reutilizável.
 * Para adicionar uma nova plataforma no futuro, basta incluir aqui.
 */

export interface ImportOrigin {
  source: OriginSource
  sourceName: string
}

/**
 * Slug de uma plataforma externa antiga que pode estar gravado no banco
 * (origin_source / study_imports.source). Compatibilidade silenciosa de
 * leitura: nunca é oferecido nem exibido; registros antigos aparecem com
 * o rótulo genérico abaixo e importações novas gravam "outra".
 */
export const LEGACY_EXTERNAL_ORIGIN_SLUG = "estudei" as const

/** Rótulo genérico exibido para importações da plataforma anterior. */
export const EXTERNAL_ORIGIN_LABEL = "Plataforma anterior"

export const ORIGIN_OPTIONS: { value: OriginSource; label: string }[] = [
  { value: "aprovado", label: "Aprovado" },
  { value: "outra", label: "Outra" },
]

const KNOWN_PLATFORMS: { slug: OriginSource; label: string; match: string }[] = [
  { slug: "gran", label: "Gran", match: "gran" },
  { slug: "tec", label: "TEC Concursos", match: "tec concursos" },
  { slug: "qconcursos", label: "Qconcursos", match: "qconcursos" },
]

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
}

/**
 * Reconhece o nome da plataforma anterior em qualquer forma digitada ou
 * gravada (com/sem prefixo, domínio, acentos e caixa) para trocá-lo pelo
 * rótulo genérico antes de gravar ou exibir.
 */
function isLegacyExternalOriginName(value: string): boolean {
  const compact = normalizeText(value).replace(/[^a-z0-9]/g, "")
  return (
    compact === LEGACY_EXTERNAL_ORIGIN_SLUG ||
    compact === `to${LEGACY_EXTERNAL_ORIGIN_SLUG}` ||
    compact.startsWith(`${LEGACY_EXTERNAL_ORIGIN_SLUG}com`)
  )
}

/**
 * Normaliza a seleção do usuário em um ImportOrigin persistível.
 * Retorna null quando "outra" foi escolhida sem informar um nome.
 */
export function normalizeOrigin(source: OriginSource, sourceName: string): ImportOrigin | null {
  if (source === "aprovado") return { source: "aprovado", sourceName: "Aprovado" }
  if (source === LEGACY_EXTERNAL_ORIGIN_SLUG) {
    return { source: "outra", sourceName: EXTERNAL_ORIGIN_LABEL }
  }

  const name = (sourceName ?? "").trim()
  if (!name) return null

  const normalized = normalizeText(name)
  if (normalized.length > 60) {
    throw new Error("Nome da plataforma deve ter no máximo 60 caracteres")
  }

  if (isLegacyExternalOriginName(name)) {
    return { source: "outra", sourceName: EXTERNAL_ORIGIN_LABEL }
  }

  const known = KNOWN_PLATFORMS.find((p) => p.match === normalized)
  if (known) return { source: known.slug, sourceName: known.label }
  return { source: "outra", sourceName: name.slice(0, 60) }
}

/**
 * Nome de exibição de uma origem persistida (fallback para dados antigos).
 * Registros da plataforma anterior aparecem com o rótulo genérico, mesmo
 * quando o nome antigo ficou gravado em origin_source_name.
 */
export function originDisplayName(
  source: OriginSource | null | undefined,
  sourceName: string | null | undefined,
): string {
  if (source === LEGACY_EXTERNAL_ORIGIN_SLUG) return EXTERNAL_ORIGIN_LABEL
  if (sourceName && isLegacyExternalOriginName(sourceName)) return EXTERNAL_ORIGIN_LABEL
  if (sourceName) return sourceName
  if (source === "aprovado") return "Aprovado"
  if (source === "gran") return "Gran"
  if (source === "tec") return "TEC Concursos"
  if (source === "qconcursos") return "Qconcursos"
  return "Outra"
}
