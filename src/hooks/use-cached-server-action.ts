"use client"

import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"

import { buildScopedCacheKey, fetchWithCache, hasServerValue, readFreshCache, seedCache } from "@/lib/server-action-cache"

const DEFAULT_TTL = 5 * 60 * 1000 // 5 min

/**
 * Fase F (performance) — dados que a página já carregou no servidor, indexados
 * pela mesma chave usada em `useCachedServerAction`. Um widget dentro deste
 * provider começa já com o dado (sem spinner e sem repetir a Server Action no
 * cliente). A presença da chave é o que conta: `null` é um valor válido (ex.:
 * "nenhum ciclo ativo").
 */
const InitialServerDataContext = createContext<Readonly<Record<string, unknown>> | null>(null)

export function InitialServerDataProvider({
  data,
  children,
}: {
  data: Readonly<Record<string, unknown>>
  children: ReactNode
}) {
  return createElement(InitialServerDataContext.Provider, { value: data }, children)
}

/**
 * Hook genérico para cachear resultados de Server Actions.
 *
 * Usa cache em módulo (module-level) — sobrevive re-renders e unmounts.
 * Primeira chamada busca do servidor, todas as próximas são instantâneas
 * enquanto o cache estiver fresco.
 *
 * Fase F (performance):
 * - `load` e `refresh` agora são estáveis. Antes, o `fetcher` (quase sempre
 *   uma arrow function inline) recriava `load` a cada render e o efeito de
 *   carga rodava de novo; se o componente pai re-renderizasse enquanto a
 *   primeira busca ainda estava em andamento, a mesma Server Action era
 *   disparada outra vez.
 * - Buscas simultâneas da mesma chave compartilham a mesma promessa.
 * - Dados vindos do servidor (`InitialServerDataProvider`) semeiam o cache.
 * - `refresh()` mantém o conteúdo atual na tela enquanto busca (antes o
 *   `loading` voltava a `true` e o widget trocava o conteúdo por um spinner a
 *   cada estudo salvo). `loading` só é `true` enquanto ainda não há dado.
 *
 * @param key - Chave única do cache (ex: "monthlyStats:2026:9")
 * @param fetcher - Função async que retorna os dados
 * @param ttl - Tempo de vida do cache em ms (padrão: 5 min)
 * @param scope - G1.1 (G-30): identidade/escopo do resultado (ex: userId ou
 *   `operador:target`). Quando informado, TODAS as operações usam a chave com
 *   escopo — o mesmo `key` com escopos diferentes nunca compartilha dado.
 *   Omitir SOMENTE para resultados globais (documentar `// GLOBAL:` no call).
 */
export function useCachedServerAction<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttl = DEFAULT_TTL,
  scope?: string | null,
) {
  const effectiveKey = scope ? buildScopedCacheKey(scope, key) : key
  const initial = useContext(InitialServerDataContext)
  const hasInitial = hasServerValue(initial, key)

  // O estado guarda a chave a que o dado pertence: se a chave mudar (ex.: o
  // calendário vai para outro mês), o dado antigo não é exibido como se fosse
  // do novo mês — volta a "carregando" até chegar o dado da chave nova.
  // G1.1 (G-30): o estado e o cache usam a chave COM escopo; o dado inicial
  // do servidor continua indexado pela chave crua.
  const [state, setState] = useState<{ key: string; data: T | null; loaded: boolean }>(() => {
    if (hasInitial) {
      const value = (initial as Record<string, unknown>)[key] as T
      seedCache(effectiveKey, value)
      return { key: effectiveKey, data: value, loaded: true }
    }
    const cached = readFreshCache<T>(effectiveKey, ttl)
    return cached
      ? { key: effectiveKey, data: cached.data, loaded: true }
      : { key: effectiveKey, data: null, loaded: false }
  })
  const [fetching, setFetching] = useState(false)
  // Fase 4C: erro chaveado — erro da chave anterior não faz a chave nova
  // parecer "sem dado e sem loading" (zero falso) enquanto ela busca.
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null)
  const error = errorState?.key === effectiveKey ? errorState.message : null

  // Fase F.2: depois de um router.refresh() a página chega do servidor com um
  // NOVO objeto de dados no InitialServerDataProvider. Antes o hook usava esses
  // dados só na montagem e os ignorava depois — por isso o widget precisava
  // buscar tudo de novo por Server Action (dado carregado 2×). Agora o dado novo
  // do servidor é adotado (e semeia o cache), e o widget pode dispensar a
  // própria busca quando o evento de estudo salvo avisa que haverá refresh
  // (ver shouldWidgetRefreshOnSaved). Padrão "guardar o valor da renderização
  // anterior" do React: atualização de estado durante a renderização, sem efeito.
  const [seenInitial, setSeenInitial] = useState(initial)
  if (seenInitial !== initial) {
    setSeenInitial(initial)
    if (hasInitial) {
      const value = (initial as Record<string, unknown>)[key] as T
      seedCache(effectiveKey, value)
      setState({ key: effectiveKey, data: value, loaded: true })
    }
  }

  // Sempre a versão mais recente do fetcher, sem que ela invalide `load`.
  const fetcherRef = useRef(fetcher)
  useEffect(() => {
    fetcherRef.current = fetcher
  })

  // Fase 4C: busca como cadeia de promessa — setState só nos callbacks
  // assíncronos, nunca síncrono no efeito de carga. fetchWithCache já
  // devolve o cache fresco sem chamar o fetcher. A guarda de chave
  // impede resposta atrasada de uma chave anterior (ex.: mês anterior
  // do calendário) de sobrescrever o estado da chave atual.
  const effectiveKeyRef = useRef(effectiveKey)
  useEffect(() => {
    effectiveKeyRef.current = effectiveKey
  }, [effectiveKey])

  const fetchData = useCallback(
    (force = false) =>
      fetchWithCache<T>(effectiveKey, () => fetcherRef.current(), { ttl, force })
        .then((result) => {
          if (effectiveKeyRef.current !== effectiveKey) return
          setState((prev) =>
            prev.key === effectiveKey && prev.loaded && prev.data === result
              ? prev
              : { key: effectiveKey, data: result, loaded: true },
          )
        })
        .catch((err: unknown) => {
          if (effectiveKeyRef.current !== effectiveKey) return
          setErrorState({
            key: effectiveKey,
            message: err instanceof Error ? err.message : "Erro ao carregar dados",
          })
        })
        .finally(() => {
          if (effectiveKeyRef.current === effectiveKey) setFetching(false)
        }),
    [effectiveKey, ttl],
  )

  // Refresh manual (evento): liga fetching e limpa o erro na hora.
  const load = useCallback(
    (force = false) => {
      setFetching(true)
      setErrorState(null)
      return fetchData(force)
    },
    [fetchData],
  )

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  const refresh = useCallback(() => load(true), [load])

  const current = state.key === effectiveKey && state.loaded
  // `loading` só é true enquanto ainda não há dado para a chave atual (e não
  // houve erro); um refresh mantém o conteúdo atual na tela.
  const loading = !current && (fetching || !error)

  // `serverBacked`: o dado desta chave vem da página no servidor — um
  // router.refresh() o atualiza sem precisar de nova Server Action.
  return { data: current ? state.data : null, loading, error, refresh, serverBacked: hasInitial }
}
