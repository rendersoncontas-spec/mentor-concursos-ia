/**
 * Mensagens amigáveis para os códigos de erro que /auth/callback pode anexar
 * em `?oauthError=`. Nunca mostramos a mensagem técnica do Supabase
 * (Fase 12) — só o código curto chega até aqui; o detalhe fica no log do
 * servidor.
 *
 * Lógica pura extraída do componente (Fase A4) para o efeito poder declarar
 * todas as dependências (exhaustive-deps) sem supressão, e para a garantia
 * ser testável sem renderizar React: código conhecido → mensagem própria;
 * código desconhecido/ausente → mensagem padrão; limpar o parâmetro preserva
 * os demais parâmetros da URL.
 */
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  google_cancelled: "Login com Google cancelado.",
  missing_code: "Não foi possível concluir o login com Google. Tente novamente.",
  exchange_failed: "Não foi possível concluir o login com Google. Tente novamente.",
  provider_error: "O Google não conseguiu confirmar seu login. Tente novamente.",
  unexpected_error: "Algo deu errado ao entrar com Google. Tente novamente em instantes.",
  account_exists_different_method:
    "Já existe uma conta com este e-mail cadastrada por senha. Entre com e-mail e senha, ou fale com o suporte para vincular sua conta Google.",
}

const DEFAULT_MESSAGE = "Não foi possível entrar com Google. Tente novamente."

export function oauthErrorMessage(code: string | null | undefined): string {
  if (!code) return DEFAULT_MESSAGE
  return OAUTH_ERROR_MESSAGES[code] ?? DEFAULT_MESSAGE
}

/**
 * URL de /login sem o `oauthError` (evita repetir o toast ao atualizar a
 * página), preservando os demais parâmetros (ex.: redirectedFrom).
 */
export function loginUrlWithoutOAuthError(search: string): string {
  const params = new URLSearchParams(search)
  params.delete("oauthError")
  const query = params.toString()
  return query ? `/login?${query}` : "/login"
}
