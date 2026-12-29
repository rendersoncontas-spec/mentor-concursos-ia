/**
 * Filtros na URL (leva de navegabilidade, 28/12/2026).
 *
 * As telas principais com filtro (Estatísticas, Histórico, Simulados e
 * Disciplinas) guardam o filtro escolhido nos parâmetros da URL, para
 * voltar de outra tela ou recarregar a página preservar o contexto — e o
 * link poder ser copiado já filtrado. Regras:
 *
 * - Parâmetro ausente = comportamento de sempre (o padrão da tela). Link
 *   antigo, sem parâmetro nenhum, continua abrindo igual.
 * - Valor inválido na URL (editado à mão, link velho) cai no padrão da
 *   tela, nunca quebra a tela nem filtra por algo que não existe.
 * - Filtro no padrão sai da URL (URL limpa = tela no padrão).
 * - Parâmetros que não são desta tela (ex.: `name` em Disciplinas,
 *   `import` no Histórico) são preservados ao escrever.
 *
 * A escrita usa `window.history.replaceState` (ver use-url-filters.ts):
 * muda a URL sem navegar e sem refazer a leitura no servidor a cada
 * clique de filtro. O Next sincroniza `useSearchParams` com essa escrita,
 * então voltar/avançar do navegador também restaura o filtro.
 */

/** Leitura mínima de parâmetros (URLSearchParams e ReadonlyURLSearchParams). */
export interface UrlParamReader {
  get(name: string): string | null
}

/** Valor do parâmetro, ou `fallback` se ausente/vazio/fora da lista válida. */
export function urlFilterValue(
  params: UrlParamReader,
  key: string,
  fallback: string,
  allowed?: readonly string[],
): string {
  const raw = params.get(key)?.trim()
  if (!raw) return fallback
  if (allowed && !allowed.includes(raw)) return fallback
  return raw
}

/** Como urlFilterValue, mas `null` = sem filtro (padrão das telas de lista). */
export function urlFilterValueOrNull(
  params: UrlParamReader,
  key: string,
  allowed?: readonly string[],
): string | null {
  const value = urlFilterValue(params, key, "", allowed)
  return value === "" ? null : value
}

/** Inteiro positivo do parâmetro (ex.: dias), ou `null` se inválido. */
export function urlFilterPositiveInt(
  params: UrlParamReader,
  key: string,
  allowed?: readonly number[],
): number | null {
  const raw = params.get(key)?.trim()
  if (!raw || !/^\d+$/.test(raw)) return null
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) return null
  if (allowed && !allowed.includes(value)) return null
  return value
}

/** Data `AAAA-MM-DD` real do parâmetro, ou "" se ausente/inválida. */
export function urlFilterDate(params: UrlParamReader, key: string): string {
  const raw = params.get(key)?.trim() ?? ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return ""
  const parsed = new Date(`${raw}T00:00:00Z`)
  // Rejeita 2026-02-31 e afins: a data lida tem de ser a mesma escrita.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) return ""
  return raw
}

/**
 * Monta a URL com os filtros atualizados, preservando parâmetros alheios.
 * Valor `null`/vazio remove o parâmetro (filtro de volta ao padrão).
 */
export function buildUrlWithFilters(
  pathname: string,
  currentSearch: string,
  updates: Readonly<Record<string, string | null>>,
  hash = "",
): string {
  const params = new URLSearchParams(currentSearch)
  for (const [key, value] of Object.entries(updates)) {
    const trimmed = value?.trim() ?? ""
    if (trimmed === "") params.delete(key)
    else params.set(key, trimmed)
  }
  const search = params.toString()
  return `${pathname}${search ? `?${search}` : ""}${hash}`
}
