/**
 * Lista canonica de rotas protegidas (exigem sessao autenticada).
 *
 * Extraida de src/infrastructure/supabase/proxy.ts para ser testavel sem
 * precisar simular NextRequest/Supabase - e so uma checagem de prefixo.
 *
 * Historico: em 2026-09, um QA funcional encontrou que /assinatura,
 * /ciclos, /disciplines, /doacao, /edital, /pedidos-editais e /study-plan existiam
 * como rotas reais em paginas dentro de src/app/(protected)/ mas nao estavam
 * nesta lista - ou seja, o middleware nao redirecionava usuario anonimo
 * para /login nessas paginas (o impacto real era baixo, porque as
 * server actions por tras de cada uma ja validam auth.getUser() e
 * devolvem "nao autenticado" sem vazar dado de outro usuario, mas a
 * pagina em si nao deveria ficar acessivel sem sessao). Ao adicionar uma
 * nova rota em src/app/(protected)/, adicione o prefixo aqui tambem -
 * o teste protected-routes.test.ts falha propositalmente se um caminho
 * conhecido do app nao estiver coberto.
 *
 * A4: removidos os prefixos fantasma /estudos, /comunidade e /notas -
 * nao correspondiam a nenhuma pagina real de src/app/(protected)/ nem a
 * redirect legado (src/config/legacy-routes.ts), entao so faziam o proxy
 * mandar para /login um caminho que nem existe. /revisoes e /historico
 * FICAM: sao redirects legados da P3 para /dashboard/reviews e
 * /dashboard/history, e o prefixo mantem esses caminhos antigos atras
 * de login mesmo se o redirect um dia sair.
 */
export const PROTECTED_ROUTE_PREFIXES = [
  "/dashboard",
  "/profile",
  "/planejamento",
  "/onboarding",
  "/revisoes",
  "/historico",
  "/estatisticas",
  "/concursos",
  "/simulados",
  "/biblioteca",
  "/ranking",
  "/conquistas",
  "/planos",
  "/admin",
  "/assinatura",
  "/ciclos",
  "/disciplines",
  "/doacao",
  "/edital",
  "/pedidos-editais",
  "/study-plan",
  "/mentor",
] as const

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}
