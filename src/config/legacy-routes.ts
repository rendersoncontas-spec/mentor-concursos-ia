/**
 * Fase G.1 — rotas antigas do Dashboard que foram substituídas.
 * Fase P3 (item 16) — aliases que davam 404: /cycles, /revisoes, /historico
 * e /home (ver comentários de cada entrada no fim da lista).
 *
 * A query string é preservada automaticamente pelo Next nos redirects do
 * next.config (o destino não declara query própria): /revisoes?x=1 chega em
 * /dashboard/reviews?x=1.
 *
 * Aplicadas em `next.config.ts` (`redirects()`), que o Next avalia ANTES do
 * proxy de autenticação e antes de renderizar qualquer página: a rota antiga
 * não roda mais nenhuma consulta. Quem não está logado segue para o destino e
 * o proxy manda para /login normalmente.
 *
 * `permanent: false` (HTTP 307) de propósito: são rotas internas autenticadas
 * (sem SEO a preservar) e um 308 fica gravado no cache do navegador por tempo
 * indeterminado — se algum desses caminhos voltar a ser usado (ex.: um módulo
 * de questões de verdade em /dashboard/questions), um 307 não prende ninguém
 * no redirect antigo.
 *
 * Sem imports: este arquivo é carregado pelo `next.config.ts`.
 *
 * Mantidas (não estão aqui): /dashboard/adaptive (histórico do motor
 * adaptativo, sem substituta) e /dashboard/mentor — esta, desde a G2.16, é
 * uma página que só faz redirect("/mentor") (feed antigo aposentado).
 */
export interface LegacyRouteRedirect {
  source: string
  destination: string
  permanent: false
}

export const LEGACY_ROUTE_REDIRECTS: readonly LegacyRouteRedirect[] = [
  // Estatísticas antigas: 4 números que /estatisticas já mostra + gráficos
  // com dados fixos de exemplo (distribuição por categoria e horas por dia da
  // semana) ou sempre vazios (linha de acertos).
  { source: "/dashboard/analytics", destination: "/estatisticas", permanent: false },
  // Radar/acertos por disciplina a partir de question_attempts — a mesma
  // fonte que /estatisticas já usa (Desempenho, Mapa de erros, Desempenho
  // por disciplina) — e um alerta "Assunto Crítico" com texto fixo.
  { source: "/dashboard/performance", destination: "/estatisticas", permanent: false },
  // Casca "em construção" sem funcionalidade; os números de questões vivem
  // em /estatisticas.
  { source: "/dashboard/questions", destination: "/estatisticas", permanent: false },
  // Fase P3 (item 16) — nomes que o usuário/link antigo pode usar e que
  // davam 404, porque as páginas reais têm outro caminho:
  // - /cycles (inglês): a página de ciclos é /ciclos (menu "Ciclos").
  { source: "/cycles", destination: "/ciclos", permanent: false },
  // - /revisoes: a página de revisões é /dashboard/reviews (menu
  //   "Revisões"). "/revisoes" também consta como prefixo em
  //   src/domain/auth/protected-routes.ts, ou seja, o caminho já era
  //   esperado pelo código, mas nunca teve página.
  { source: "/revisoes", destination: "/dashboard/reviews", permanent: false },
  // - /historico: idem — prefixo em protected-routes.ts e rótulo do menu
  //   ("Histórico"), mas a página real é /dashboard/history.
  { source: "/historico", destination: "/dashboard/history", permanent: false },
  // - /home: era referenciado por revalidatePath em
  //   study-session.action.ts (removido na P3: revalidar rota inexistente
  //   não atualiza nada) e é o rótulo do menu para /dashboard ("Home").
  { source: "/home", destination: "/dashboard", permanent: false },
]
