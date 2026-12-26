/**
 * Durante `next build` (prerender) não há sessão nem requisição: layouts
 * protegidos consultam o Supabase, falham sem cookies e o aviso se
 * repetia uma vez por página, poluindo o log de publicação sem indicar
 * erro real. Nesse momento o aviso é silenciado; em runtime de verdade
 * (dev ou produção atendendo requisição) ele continua aparecendo.
 *
 * Isto não afrouxa autenticação: quem decide o redirect para /login é o
 * layout, igual antes — só o log muda.
 */
export type BuildPhaseEnv = Record<string, string | undefined>

export function isProductionBuildPhase(env: BuildPhaseEnv): boolean {
  return env["NEXT_PHASE"] === "phase-production-build"
}

export function shouldLogRuntimeWarning(env: BuildPhaseEnv): boolean {
  return !isProductionBuildPhase(env)
}
