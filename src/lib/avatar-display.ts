/**
 * Foto de perfil exibível ou iniciais? (fase 3E)
 *
 * Foto genérica/silhueta (placeholder de provedor, avatar padrão) não é
 * foto da pessoa: exibi-la faz a mesma conta parecer "com foto" numa
 * tela e "sem foto" noutra. A regra é conservadora — só reconhece
 * marcadores explícitos de placeholder no caminho/consulta da URL;
 * qualquer outra URL continua sendo tratada como foto real, e o
 * `onError` de cada tela cobre o caso de imagem quebrada.
 */

const GENERIC_AVATAR_MARKERS = [
  "default-avatar",
  "avatar-default",
  "default_avatar",
  "avatar_default",
  "placeholder-avatar",
  "avatar-placeholder",
  "generic-avatar",
  "avatar-generic",
  "silhouette",
  "ui-avatars.com",
]

/** true quando a URL é um placeholder genérico, não a foto da pessoa. */
export function isGenericAvatarUrl(url: string | null | undefined): boolean {
  if (!url) return false
  const normalized = url.toLocaleLowerCase("pt-BR")
  if (GENERIC_AVATAR_MARKERS.some((marker) => normalized.includes(marker))) return true
  // Gravatar sem foto devolve a silhueta "mp" (mystery person) ou o
  // identicon gerado — nenhum dos dois é foto da pessoa.
  if (normalized.includes("gravatar.com/avatar")) {
    return /[?&]d=(mp|identicon|monsterid|wavatar|retro|robohash|blank)(&|$)/.test(normalized)
  }
  return false
}

/** URL de foto pronta para exibir, ou null para cair nas iniciais. */
export function displayableAvatarUrl(url: string | null | undefined): string | null {
  const trimmed = (url ?? "").trim()
  if (!trimmed || isGenericAvatarUrl(trimmed)) return null
  return trimmed
}
