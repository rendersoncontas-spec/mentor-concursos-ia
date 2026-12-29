import { useCallback } from "react"

import { usePathname, useSearchParams } from "next/navigation"

import { buildUrlWithFilters } from "@/lib/url-filters"

/**
 * Filtros na URL (28/12/2026) — lado de escrita.
 *
 * Devolve os parâmetros atuais (para a tela nascer já filtrada ao
 * recarregar/voltar) e `writeUrlFilters`, que atualiza a URL com
 * `window.history.replaceState`: sem navegação, sem refazer a leitura no
 * servidor a cada clique de filtro e sem empilhar uma entrada de
 * histórico por clique. O Next sincroniza `useSearchParams` com essa
 * escrita e com voltar/avançar do navegador.
 *
 * Quem usa precisa estar sob um `<Suspense>` na página (exigência do
 * useSearchParams), como Disciplinas já fazia.
 */
export function useUrlFilters() {
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const writeUrlFilters = useCallback(
    (updates: Readonly<Record<string, string | null>>) => {
      if (typeof window === "undefined") return
      const next = buildUrlWithFilters(
        pathname,
        window.location.search,
        updates,
        window.location.hash,
      )
      const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
      if (next !== current) window.history.replaceState(null, "", next)
    },
    [pathname],
  )

  return { searchParams, writeUrlFilters }
}
