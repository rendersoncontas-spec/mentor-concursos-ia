/**
 * Iniciais do avatar — fonte única para o site inteiro.
 *
 * Causa (Fase 1 do ranking seguro): cada tela calculava as iniciais de um
 * jeito (primeira+segunda palavra numa, primeira+última noutra), então a
 * mesma pessoa aparecia com letras diferentes conforme a tela. A regra
 * agora mora só aqui; as telas importam `initialsForName`.
 *
 * Regra: primeira + última palavra significativa do nome, em maiúsculas
 * ("Maria da Silva" -> "MS"; partículas como "da"/"dos" não contam como
 * palavra significativa). Nome de uma palavra só usa as duas primeiras
 * letras ("Lays" -> "LA"). Nome vazio (ou só o sufixo "(Você)") vira
 * "ES", de "Estudante" — rótulo honesto, sem inventar nome.
 */

// Partículas que não são palavra significativa do nome (padrão pt-BR).
const NAME_PARTICLES = new Set(["da", "das", "de", "do", "dos", "e"])

/** Só as letras de uma palavra ("d'Ávila" -> "dÁvila", "Maria," -> "Maria"). */
function lettersOf(word: string): string {
  return word.replace(/[^\p{L}]/gu, "")
}

export function initialsForName(name: string): string {
  const cleaned = (name ?? "")
    .replace(/\s*\(você\)\s*$/i, "")
    .replace(/\s*\(voce\)\s*$/i, "")
    .trim()
  const words = cleaned
    .split(/\s+/)
    .map(lettersOf)
    .filter(Boolean)
  const significant = words.filter(
    (word) => !NAME_PARTICLES.has(word.toLocaleLowerCase("pt-BR")),
  )
  const parts = significant.length > 0 ? significant : words

  if (parts.length === 0) return "ES"
  if (parts.length === 1) {
    return (parts[0] ?? "").substring(0, 2).toLocaleUpperCase("pt-BR") || "ES"
  }
  const first = parts[0]?.charAt(0) ?? ""
  const last = parts[parts.length - 1]?.charAt(0) ?? ""
  return `${first}${last}`.toLocaleUpperCase("pt-BR") || "ES"
}
