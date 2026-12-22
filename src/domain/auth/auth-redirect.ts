/**
 * Segurança de redirect pós-autenticação (login por senha ou Google OAuth).
 *
 * Regra: nunca aceitar um destino de redirect que não seja uma rota interna
 * do próprio NomeIA. Isso evita "open redirect" — alguém forjando um link de
 * login com `?next=https://site-malicioso.com` (ou `?redirectedFrom=...`) não
 * pode fazer o app mandar o usuário autenticado para fora do domínio.
 *
 * Usado tanto no botão "Continuar com Google" (para montar a URL de retorno)
 * quanto no callback /auth/callback (para decidir o redirect final) — a
 * validação do callback (servidor) é a que realmente importa; a do botão é
 * só para não nem tentar mandar algo inseguro.
 */
/** Espaço (qualquer \s) ou controle C0, por código — sem regex de controle. */
function hasWhitespaceOrControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 0x1f || /\s/.test(value.charAt(index))) return true
  }
  return false
}

export function isSafeRedirectPath(path: string | null | undefined): path is string {
  if (!path) return false
  if (typeof path !== "string") return false
  // Precisa ser um caminho relativo à raiz do app.
  if (!path.startsWith("/")) return false
  // "//host/..." é interpretado pelo navegador como protocol-relative URL
  // (mesmo protocolo, host diferente) — bloqueia.
  if (path.startsWith("/\\") || path.startsWith("//")) return false
  // Qualquer esquema embutido (https://, javascript:, data:, etc.) — bloqueia.
  if (path.includes("://")) return false
  if (path.toLowerCase().includes("javascript:")) return false
  // Espaços/controles podem ser usados para escapar de validações ingênuas.
  if (hasWhitespaceOrControl(path)) return false
  return true
}

/**
 * Decide o destino pós-login/pós-callback:
 *  - se houver um `next` explícito e seguro, ele tem prioridade (ex.: usuário
 *    tentou acessar uma rota protegida, foi mandado para /login com
 *    ?redirectedFrom=..., e deve voltar para lá depois de autenticar);
 *  - senão, onboarding pendente manda para /onboarding;
 *  - onboarding concluído manda para /dashboard.
 */
export function resolvePostAuthDestination(params: {
  onboardingCompleted: boolean
  nextParam: string | null | undefined
}): string {
  if (isSafeRedirectPath(params.nextParam)) {
    return params.nextParam
  }
  return params.onboardingCompleted ? "/dashboard" : "/onboarding"
}

// ============================================================================
// A3 — destino do link de recuperação de senha (open redirect fechado).
//
// Causa raiz que isto corrige: a action de recuperação aceitava o
// `redirectTo` vindo do cliente e montava `${redirectTo}/update-password`
// sem validar — quem chamasse a action direto (server action é um endpoint
// público) escolhia qualquer origem, e o link enviado por e-mail para a
// vítima apontaria para fora do site. Agora a origem do cliente é só uma
// CANDIDATA: ela só é usada se estiver na allowlist de origens configuradas
// do próprio site (ou localhost fora de produção, para desenvolvimento).
// Candidata externa é ignorada e cai para a primeira origem configurada;
// sem nenhuma origem configurada, retorna undefined e o provedor usa o
// Site URL dele — nunca a origem arbitrária do cliente.
// ============================================================================

function normalizeOrigin(
  value: string | null | undefined,
  allowBareHost: boolean,
): string | undefined {
  if (!value || typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (!trimmed || hasWhitespaceOrControl(trimmed)) return undefined
  const withScheme =
    allowBareHost && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? `https://${trimmed}`
      : trimmed
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return undefined
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined
  // Credenciais embutidas (https://site-confiavel@evil.com) nunca são uma
  // origem legítima do próprio site.
  if (url.username || url.password) return undefined
  return url.origin
}

function isLocalhostOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin)
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"
  } catch {
    return false
  }
}

export function resolvePasswordRecoveryRedirect(params: {
  clientOrigin?: string | null | undefined
  configuredOrigins: readonly (string | null | undefined)[]
  allowLocalhost?: boolean
}): string | undefined {
  const configured = params.configuredOrigins
    .map((origin) => normalizeOrigin(origin, true))
    .filter((origin): origin is string => origin !== undefined)
  const candidate = normalizeOrigin(params.clientOrigin, false)

  if (candidate && configured.includes(candidate)) {
    return `${candidate}/update-password`
  }
  if (candidate && params.allowLocalhost && isLocalhostOrigin(candidate)) {
    return `${candidate}/update-password`
  }
  const fallback = configured[0]
  return fallback ? `${fallback}/update-password` : undefined
}
