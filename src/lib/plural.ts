/**
 * Pluralização em português para contagens exibidas na UI (fase 2).
 *
 * Antes cada tela interpolava o substantivo no plural (`${n} questões`),
 * o que produzia "1 questões", "1 dias", "1 sessões" quando a contagem
 * era 1. Use `pluralize` para "número + substantivo" e `pluralWord`
 * quando o número já é renderizado separadamente (ex.: JSX com o valor
 * em um elemento e o rótulo em outro).
 */

/** Só o substantivo concordando com a contagem: 1 -> singular, resto -> plural. */
export function pluralWord(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural
}

/** Contagem + substantivo concordando: `pluralize(1, "questão", "questões")` -> "1 questão". */
export function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${pluralWord(count, singular, plural)}`
}
