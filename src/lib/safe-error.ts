/**
 * A3 (segurança) — erro seguro na fronteira com o cliente.
 *
 * Causa: vários catches de server actions devolviam a mensagem crua do
 * erro (`err.message`) para a tela. Mensagem de Postgres/PostgREST,
 * Supabase ou rede pode expor nome de tabela/constraint/coluna, detalhe
 * de chave duplicada (com o valor, ex.: e-mail) e internos do provedor.
 *
 * Regra:
 * - Cliente recebe só mensagem genérica em português (o `fallback` da
 *   action, que já era específico da operação) — nunca a mensagem crua.
 * - Erro de validação legítimo do usuário continua claro e específico:
 *   ele é retorno direto da action ("Nota inválida.") ou, quando
 *   lançado, usa `UserFacingError`, cuja mensagem é segura por
 *   construção e atravessa `safeErrorMessage` intacta.
 * - Log no servidor guarda contexto + código seguro, sem mensagem,
 *   `details`/`hint`, payload, e-mail, nome ou token.
 */

/** Erro cuja mensagem foi escrita para o usuário (validação/regra). */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UserFacingError"
  }
}

/**
 * Mensagem segura para o cliente: só `UserFacingError` mostra a própria
 * mensagem; qualquer outro erro (banco, provedor, rede, desconhecido)
 * vira o `fallback` genérico da operação.
 */
export function safeErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof UserFacingError) return err.message
  return fallback
}

const SAFE_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,32}$/

/** Código do erro quando ele tem formato seguro para log (ex.: "23505"). */
function safeErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined
  const code = (err as Record<string, unknown>)["code"]
  if (typeof code === "string" && SAFE_CODE_PATTERN.test(code)) return code
  if (typeof code === "number" && Number.isFinite(code)) return String(code)
  return undefined
}

function safeErrorName(err: unknown): string {
  if (err instanceof Error && SAFE_CODE_PATTERN.test(err.name)) return err.name
  if (err && typeof err === "object") return "ProviderError"
  return "UnknownError"
}

/**
 * Log de servidor sem PII/segredo: contexto da operação + nome e código
 * seguros do erro. Nunca loga mensagem crua, `details`, `hint`, stack
 * com valores, payload inteiro, e-mail, nome ou token.
 */
export function logServerError(context: string, err: unknown): void {
  const entry: Record<string, unknown> = {
    context,
    errorName: safeErrorName(err),
  }
  const code = safeErrorCode(err)
  if (code !== undefined) entry["errorCode"] = code
  console.error("[safe-error]", entry)
}
