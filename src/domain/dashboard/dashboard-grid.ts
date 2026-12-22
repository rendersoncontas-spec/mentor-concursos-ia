/**
 * Grade do dashboard com largura real (etapa estrutural, 22/12/2026).
 *
 * Antes os widgets eram distribuídos round-robin em colunas flex
 * independentes e o tamanho P/M/G (col_span) mudava só a densidade interna
 * do card — redimensionar não mudava a largura. Agora a grade é um CSS grid
 * único e o col_span vira col-span de verdade:
 *
 *   tamanho | celular (<lg, 1 coluna) | lg (2 colunas) | xl (3 colunas)
 *   --------+-------------------------+----------------+---------------
 *   P (1)   | largura toda            | 1 coluna       | 1 coluna
 *   M (2)   | largura toda            | 2 colunas      | 2 colunas
 *   G (3)   | largura toda            | 2 colunas      | 3 colunas
 *
 * Em lg, M e G têm a mesma largura (a linha toda); a diferença entre eles
 * continua sendo a densidade interna do widget. No celular tudo empilha em
 * 1 coluna e P/M/G é só densidade, como antes.
 *
 * Sem `grid-flow-dense` de propósito: preencher buraco puxando widget de
 * baixo para cima dessincronizaria a ordem visual da ordem do DOM
 * (tabulação/leitor de tela). Ordem correta vence buraco ocasional — o
 * usuário fecha o buraco reordenando ou redimensionando.
 */

export type WidgetColSpan = 1 | 2 | 3

/** Classes da grade única (mobile-first, sem medir a janela em JS). */
export const DASHBOARD_GRID_CLASS =
  "grid w-full max-w-none grid-cols-1 items-stretch gap-2.5 lg:grid-cols-2 xl:grid-cols-3"

const SPAN_CLASS: Record<WidgetColSpan, string> = {
  1: "lg:col-span-1 xl:col-span-1",
  2: "lg:col-span-2 xl:col-span-2",
  3: "lg:col-span-2 xl:col-span-3",
}

/**
 * Classe de col-span do widget. Valor salvo fora de 1–3 (layout antigo ou
 * localStorage sem validação) cai para P em vez de quebrar a grade — o
 * layout salvo continua válido sem migração nem reset.
 */
export function widgetSpanClass(colSpan: number): string {
  return SPAN_CLASS[colSpan as WidgetColSpan] ?? SPAN_CLASS[1]
}
