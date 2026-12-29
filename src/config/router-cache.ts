/**
 * Router Cache do cliente (Next.js, `experimental.staleTimes`) — leva de
 * navegabilidade de 28/12/2026.
 *
 * O padrão do Next 15+ é `dynamic: 0`: toda navegação para uma página
 * dinâmica busca de novo no servidor, mesmo voltando para a tela que o
 * aluno acabou de ver (Dashboard → Estatísticas → Dashboard refazia as
 * leituras pesadas a cada clique). Com `dynamic: 30`, a página visitada é
 * reusada por até 30 segundos, então ir e voltar entre as telas principais
 * fica instantâneo.
 *
 * Por que 30s não mostra número velho depois de registrar estudo, simulado
 * ou revisão: essas mutações são Server Actions que chamam
 * `revalidatePath(...)` (saveStudySessionAction, study-history.actions,
 * saveSimuladoRecordAction/deleteSimuladoRecordAction,
 * finalizeReviewSessionAction — ver HISTORY_PATHS em
 * study-history.constants.ts). Pela documentação do Next, uma Server
 * Action que revalida limpa o Router Cache do cliente inteiro na resposta,
 * então a próxima navegação busca dado novo mesmo dentro dos 30s.
 * `router.refresh()` (ex.: fim da sessão de revisão) também vence o cache.
 *
 * O que pode ficar até 30s atrasado: mudança feita fora desta aba (outro
 * aparelho, ou outro aluno entrando no ranking). É o mesmo atraso que o
 * botão voltar já tinha (back/forward sempre reusa o cache, independente
 * de staleTimes) e some na navegação seguinte após a janela.
 *
 * `static: 300` é o padrão atual do Next para páginas estáticas e
 * prefetch completo; fica explícito aqui para a política inteira morar num
 * lugar só e ser travada por teste (router-cache.test.ts). Não subir
 * `dynamic` sem auditar mutação que não passe por Server Action com
 * revalidatePath/router.refresh — é isso que garante número fresco.
 */
export const ROUTER_CACHE_STALE_TIMES = {
  dynamic: 30,
  static: 300,
} as const
