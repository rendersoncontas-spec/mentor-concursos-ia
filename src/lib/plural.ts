/**
 * Pluralização em português para contagens exibidas na UI (fase 2).
 *
 * Antes cada tela interpolava o substantivo no plural (`${n} questões`),
 * o que produzia "1 questões", "1 dias", "1 sessões" quando a contagem
 * era 1. Use `pluralize` para "número + substantivo" e `pluralWord`
 * quando o número já é renderizado separadamente (ex.: JSX com o valor
 * em um elemento e o rótulo em outro).
 *
 * Fase 3E (aditivo): o número sai em pt-BR — separador de milhar e
 * vírgula decimal ("1.699 questões", "0,3 dias"). Singular só com
 * exatamente 1: fração (0,3) e 0 concordam no plural, como manda o
 * português. Contagens inteiras abaixo de mil não mudam.
 */

/** Número em pt-BR para exibição: 1699 -> "1.699"; 0.3 -> "0,3". */
export function formatCountPtBr(count: number): string {
  if (!Number.isFinite(count)) return "0"
  return count.toLocaleString("pt-BR", { maximumFractionDigits: 2 })
}

/** Só o substantivo concordando com a contagem: 1 -> singular, resto -> plural. */
export function pluralWord(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural
}

/** Contagem + substantivo concordando: `pluralize(1, "questão", "questões")` -> "1 questão". */
export function pluralize(count: number, singular: string, plural: string): string {
  return `${formatCountPtBr(count)} ${pluralWord(count, singular, plural)}`
}
