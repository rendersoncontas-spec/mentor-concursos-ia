import { type AuthResponse } from "./auth.types"

// ============================================================================
// P3 item 18 — mensagens de erro de login/recuperação (funções puras).
//
// Causa raiz que isto corrige: a action de login tratava QUALQUER erro do
// provedor (Supabase) como "Email ou senha incorretos" — inclusive e-mail
// não confirmado (o botão "Reenviar E-mail" do formulário era código morto,
// pois o código UNCONFIRMED_EMAIL nunca era retornado), limite de tentativas
// e falha de rede. E a falha de conexão expunha detalhe interno de
// configuração ao usuário. Aqui cada erro conhecido vira uma mensagem em
// português, e o desconhecido vira uma mensagem genérica honesta, sem
// repassar código/mensagem crua do provedor.
//
// Anti-enumeração: credencial errada tem UMA mensagem só, idêntica para
// e-mail inexistente e senha errada. E-mail não confirmado só é revelado
// nesse ramo porque o provedor só o retorna depois de a senha conferir —
// quem não sabe a senha continua recebendo a mensagem genérica.
// ============================================================================

export const INVALID_CREDENTIALS_MESSAGE = "E-mail ou senha incorretos."

export const FORGOT_PASSWORD_MESSAGE =
  "Se houver uma conta com esse e-mail, você receberá um link para redefinir a senha."

interface ProviderErrorFields {
  code: string
  message: string
  name: string
  status: number | undefined
}

// Forma mínima que lemos do erro desconhecido do provedor. Os campos são
// unknown de propósito: nada aqui é confiável até os typeof abaixo
// confirmarem o tipo — é isso que impede código/mensagem crus de vazarem.
interface UnknownProviderError {
  code?: unknown
  message?: unknown
  name?: unknown
  status?: unknown
}

function providerErrorFields(error: unknown): ProviderErrorFields {
  if (!error || typeof error !== "object") {
    return { code: "", message: "", name: "", status: undefined }
  }
  const record = error as UnknownProviderError
  return {
    code: typeof record.code === "string" ? record.code.toLowerCase() : "",
    message:
      typeof record.message === "string" ? record.message.toLowerCase() : "",
    name: typeof record.name === "string" ? record.name : "",
    status: typeof record.status === "number" ? record.status : undefined,
  }
}

// Resumo seguro para log no servidor: só código/status/nome do erro do
// provedor — nunca a mensagem crua nem dado digitado pelo usuário.
export function describeProviderErrorForLog(error: unknown): string {
  const { code, name, status } = providerErrorFields(error)
  const parts = [name, code, status !== undefined ? String(status) : ""]
  return parts.filter(Boolean).join(" ") || "erro desconhecido"
}

function isRateLimitedError(fields: ProviderErrorFields): boolean {
  const { code, message, status } = fields
  return (
    status === 429 ||
    code.includes("rate_limit") ||
    message.includes("rate limit") ||
    message.includes("too many requests") ||
    message.includes("for security purposes, you can only request")
  )
}

function isNetworkError(fields: ProviderErrorFields): boolean {
  const { message, name, status } = fields
  return (
    name === "AuthRetryableFetchError" ||
    status === 0 ||
    /fetch failed|failed to fetch|network|econnrefused|enotfound|etimedout|socket/.test(
      message,
    )
  )
}

function isWeakPasswordError(fields: ProviderErrorFields): boolean {
  const { code, message } = fields
  return (
    code === "weak_password" ||
    message.includes("weak password") ||
    message.includes("password should be") ||
    message.includes("password is too weak")
  )
}

export function mapLoginProviderError(error: unknown): AuthResponse {
  const fields = providerErrorFields(error)
  const { code, message } = fields

  if (code === "email_not_confirmed" || message.includes("email not confirmed")) {
    return {
      success: false,
      error:
        "Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada ou reenvie o e-mail de confirmação.",
      code: "UNCONFIRMED_EMAIL",
    }
  }

  if (isRateLimitedError(fields)) {
    return {
      success: false,
      error:
        "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.",
      code: "RATE_LIMITED",
    }
  }

  if (isNetworkError(fields)) {
    return {
      success: false,
      error:
        "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.",
      code: "NETWORK_ERROR",
    }
  }

  if (
    code === "invalid_credentials" ||
    code === "user_not_found" ||
    code === "validation_failed" ||
    code === "email_address_invalid" ||
    message.includes("invalid login credentials") ||
    message.includes("invalid email or password")
  ) {
    return {
      success: false,
      error: INVALID_CREDENTIALS_MESSAGE,
      code: "INVALID_CREDENTIALS",
    }
  }

  return {
    success: false,
    error: "Não foi possível entrar agora. Tente novamente em instantes.",
    code: "UNKNOWN_ERROR",
  }
}

// Recuperação de senha: a resposta é a MESMA exista a conta ou não, e mesmo
// se o provedor falhar ao enviar — responder "erro" só para e-mail
// cadastrado (ou "enviado!" só para ele) confirmaria a existência da conta
// para quem testa endereços. O erro real fica só no log do servidor
// (describeProviderErrorForLog). Validação de formato e manutenção global
// continuam respondendo antes, pois não dependem de a conta existir.
export function forgotPasswordResponse(): AuthResponse {
  return { success: true }
}

// ============================================================================
// A3 — cadastro anti-enumeração e troca de senha (mesmo padrão da P3).
//
// Causa raiz que isto corrige: o cadastro respondia "Este e-mail já está
// cadastrado" (código ALREADY_REGISTERED) para e-mail existente e devolvia
// error.message cru do provedor nos demais erros — dava para testar quais
// e-mails têm conta e ainda vazava detalhe interno em inglês. Agora e-mail
// já cadastrado recebe EXATAMENTE a mesma resposta de um cadastro novo
// ({ success: true } + mensagem condicional na tela), como o próprio
// provedor faz quando a confirmação de e-mail está ativa (sucesso aparente
// sem criar conta nova). Erros que não dependem de a conta existir (senha
// fraca, formato, limite, rede) continuam claros e em português.
// ============================================================================

export const REGISTER_MESSAGE =
  "Se o cadastro puder ser concluído com esse e-mail, você receberá um link de confirmação. Se já tiver uma conta, faça login ou recupere a senha."

export function registerSuccessResponse(): AuthResponse {
  return { success: true }
}

export function mapRegisterProviderError(error: unknown): AuthResponse {
  const fields = providerErrorFields(error)
  const { code, message } = fields

  // Duplicado: indistinguível de sucesso. Só códigos/mensagens específicos
  // de "já existe" entram aqui — um 422 genérico (senha fraca, formato)
  // NÃO pode virar sucesso aparente, senão esconderia erro corrigível.
  if (
    code === "user_already_exists" ||
    code === "email_exists" ||
    code === "identity_already_exists" ||
    message.includes("already registered") ||
    message.includes("already been registered") ||
    message.includes("already exists") ||
    message.includes("user already")
  ) {
    return registerSuccessResponse()
  }

  if (isRateLimitedError(fields)) {
    return {
      success: false,
      error:
        "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.",
      code: "RATE_LIMITED",
    }
  }

  if (isNetworkError(fields)) {
    return {
      success: false,
      error:
        "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.",
      code: "NETWORK_ERROR",
    }
  }

  if (isWeakPasswordError(fields)) {
    return {
      success: false,
      error: "Senha muito fraca. Escolha uma senha mais forte e tente novamente.",
      code: "UNKNOWN_ERROR",
    }
  }

  if (
    code === "email_address_invalid" ||
    code === "validation_failed" ||
    message.includes("invalid email") ||
    message.includes("unable to validate email")
  ) {
    return {
      success: false,
      error: "E-mail inválido. Confira o endereço digitado.",
      code: "UNKNOWN_ERROR",
    }
  }

  if (code === "signup_disabled" || message.includes("signups not allowed")) {
    return {
      success: false,
      error: "Cadastro temporariamente indisponível. Tente novamente mais tarde.",
      code: "UNKNOWN_ERROR",
    }
  }

  return {
    success: false,
    error: "Não foi possível concluir o cadastro agora. Tente novamente em instantes.",
    code: "UNKNOWN_ERROR",
  }
}

// Troca/redefinição de senha (updateUser): quem chegou aqui já provou a
// posse do link de recuperação ou da sessão, então erro específico pode ser
// claro — mas nunca a mensagem crua do provedor. Antes qualquer erro virava
// "solicite um novo link", inclusive senha igual à atual e senha fraca.
export function mapUpdatePasswordProviderError(error: unknown): AuthResponse {
  const fields = providerErrorFields(error)
  const { code, message } = fields

  if (
    code === "same_password" ||
    message.includes("should be different from the old password") ||
    message.includes("new password should be different")
  ) {
    return {
      success: false,
      error: "A nova senha deve ser diferente da senha atual.",
      code: "UNKNOWN_ERROR",
    }
  }

  if (isWeakPasswordError(fields)) {
    return {
      success: false,
      error: "Senha muito fraca. Escolha uma senha mais forte e tente novamente.",
      code: "UNKNOWN_ERROR",
    }
  }

  if (
    code === "session_not_found" ||
    code === "session_expired" ||
    message.includes("auth session missing") ||
    message.includes("session missing") ||
    message.includes("jwt expired") ||
    message.includes("invalid jwt")
  ) {
    return {
      success: false,
      error:
        "Este link de redefinição é inválido ou já expirou. Solicite um novo link de recuperação.",
      code: "UNKNOWN_ERROR",
    }
  }

  if (isRateLimitedError(fields)) {
    return {
      success: false,
      error:
        "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.",
      code: "RATE_LIMITED",
    }
  }

  if (isNetworkError(fields)) {
    return {
      success: false,
      error:
        "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.",
      code: "NETWORK_ERROR",
    }
  }

  return {
    success: false,
    error: "Não foi possível redefinir a senha agora. Tente novamente em instantes.",
    code: "UNKNOWN_ERROR",
  }
}
