/**
 * Nome de exibição padronizado — fonte única para header, perfil, conta,
 * ranking e modal público (fase 3E).
 *
 * Causa: a mesma pessoa aparecia como "Contas" numa tela e "Renderson"
 * noutra, com capitalização/fonte diferentes por tela. Aqui só
 * normalizamos espaços e capitalização do nome que já veio da fonte
 * (perfil da sessão/servidor) — nunca inventamos nome: vazio vira
 * "Estudante", rótulo honesto. Partículas pt-BR ficam minúsculas no
 * meio ("Maria da Silva"). O sufixo "(Você)" do ranking é removido
 * antes de padronizar, para o nome ser o mesmo com ou sem ele.
 */

const LOWERCASE_PARTICLES = new Set(["da", "das", "de", "do", "dos", "e"])

export function formatDisplayName(raw: string | null | undefined): string {
  const cleaned = (raw ?? "")
    .replace(/\s*\(você\)\s*$/i, "")
    .replace(/\s*\(voce\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
  if (!cleaned) return "Estudante"
  return cleaned
    .split(" ")
    .map((word, index) => {
      const lower = word.toLocaleLowerCase("pt-BR")
      if (index > 0 && LOWERCASE_PARTICLES.has(lower)) return lower
      return lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1)
    })
    .join(" ")
}
