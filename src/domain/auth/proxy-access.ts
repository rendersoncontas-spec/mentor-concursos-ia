import { isProtectedPath } from "./protected-routes"

/**
 * Decisao de acesso do proxy a partir das claims do JWT (getClaims).
 *
 * Extraida de src/infrastructure/supabase/proxy.ts para ser testavel sem
 * simular NextRequest/Supabase. Reproduz exatamente o comportamento que
 * existia com auth.getUser():
 * - rota protegida sem sessao valida -> /login (com redirectedFrom);
 * - rota de auth (/login, /register, /forgot-password) com sessao -> /dashboard;
 * - /admin com sessao -> o proxy ainda confere o papel no banco
 *   (user_roles) usando o `sub` das claims como id do usuario;
 * - todo o resto -> segue (next), com os cookies de refresh propagados
 *   pela resposta do proxy.
 *
 * Claims so contam como sessao se tiverem `sub` nao vazio e `exp` no
 * futuro. Na pratica o getClaims() ja devolve erro/sem claims para token
 * expirado ou invalido (e o refresh acontece antes, via cookies), mas a
 * checagem aqui e a segunda tranca: claim expirada nunca vira acesso.
 */
export interface ProxyClaims {
  sub?: unknown
  exp?: unknown
}

export type ProxyAccessDecision =
  | { action: "next" }
  | { action: "redirect-login" }
  | { action: "redirect-dashboard" }
  | { action: "check-admin-role"; userId: string }

export function claimsUserId(
  claims: ProxyClaims | null | undefined,
  nowSeconds: number,
): string | null {
  if (!claims) return null
  const { sub, exp } = claims
  if (typeof sub !== "string" || sub.length === 0) return null
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= nowSeconds) return null
  return sub
}

export function decideProxyAccess(input: {
  pathname: string
  claims: ProxyClaims | null | undefined
  nowSeconds: number
}): ProxyAccessDecision {
  const { pathname } = input
  const userId = claimsUserId(input.claims, input.nowSeconds)

  const isAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/forgot-password")

  if (isProtectedPath(pathname) && !userId) {
    return { action: "redirect-login" }
  }

  if (userId && isAuthRoute) {
    return { action: "redirect-dashboard" }
  }

  if (userId && pathname.startsWith("/admin")) {
    return { action: "check-admin-role", userId }
  }

  return { action: "next" }
}
