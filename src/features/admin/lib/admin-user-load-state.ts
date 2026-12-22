/**
 * Fase A4 — estado de carga do detalhe do estudante derivado da chave.
 *
 * Antes: `loading` era um boolean ligado de forma síncrona dentro do efeito
 * (set-state-in-effect) e o detalhe anterior continuava no estado ao trocar
 * de usuário. Agora o estado guarda a quem o dado pertence: `loading` e
 * `detail` são derivados na renderização — trocar o userId volta a
 * "carregando" sem exibir o estudante anterior, e o efeito só escreve
 * estado depois do await (resposta assíncrona, com guarda de cancelamento).
 */
export interface LoadedDetail<T> {
  userId: string
  detail: T | null
}

export function isLoadingForUser<T>(loaded: LoadedDetail<T> | null, userId: string): boolean {
  return loaded?.userId !== userId
}

export function detailForUser<T>(loaded: LoadedDetail<T> | null, userId: string): T | null {
  return loaded?.userId === userId ? loaded.detail : null
}
