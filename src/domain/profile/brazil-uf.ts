/**
 * P2 item 14 — Unidades Federativas do Brasil (26 estados + Distrito
 * Federal = 27 UFs), em ordem alfabética pelo nome.
 *
 * Fonte única para o select de UF da Minha Conta (cliente) e para a
 * validação no servidor (profile.action.ts): antes o select só tinha
 * ES/SP/RJ/MG/PR e o servidor aceitava qualquer string. O valor salvo
 * continua sendo só a sigla (ex.: "MG"), então valores já gravados são
 * preservados sem migração.
 */

export interface BrazilUf {
  code: string
  name: string
}

export const BRAZIL_UFS: readonly BrazilUf[] = [
  { code: "AC", name: "Acre" },
  { code: "AL", name: "Alagoas" },
  { code: "AP", name: "Amapá" },
  { code: "AM", name: "Amazonas" },
  { code: "BA", name: "Bahia" },
  { code: "CE", name: "Ceará" },
  { code: "DF", name: "Distrito Federal" },
  { code: "ES", name: "Espírito Santo" },
  { code: "GO", name: "Goiás" },
  { code: "MA", name: "Maranhão" },
  { code: "MT", name: "Mato Grosso" },
  { code: "MS", name: "Mato Grosso do Sul" },
  { code: "MG", name: "Minas Gerais" },
  { code: "PA", name: "Pará" },
  { code: "PB", name: "Paraíba" },
  { code: "PR", name: "Paraná" },
  { code: "PE", name: "Pernambuco" },
  { code: "PI", name: "Piauí" },
  { code: "RJ", name: "Rio de Janeiro" },
  { code: "RN", name: "Rio Grande do Norte" },
  { code: "RS", name: "Rio Grande do Sul" },
  { code: "RO", name: "Rondônia" },
  { code: "RR", name: "Roraima" },
  { code: "SC", name: "Santa Catarina" },
  { code: "SP", name: "São Paulo" },
  { code: "SE", name: "Sergipe" },
  { code: "TO", name: "Tocantins" },
]

const BRAZIL_UF_CODES = new Set(BRAZIL_UFS.map((uf) => uf.code))

/** " mg " -> "MG"; ausente/não-string -> "" (sem UF informada). */
export function normalizeBrazilUfInput(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : ""
}

export function isBrazilUf(value: unknown): boolean {
  return BRAZIL_UF_CODES.has(normalizeBrazilUfInput(value))
}
