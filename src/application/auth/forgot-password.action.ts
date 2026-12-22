"use server"

import { type ForgotPasswordInput, forgotPasswordSchema } from "@/domain/auth/auth.schemas"
import { type AuthResponse } from "@/domain/auth/auth.types"
import {
  describeProviderErrorForLog,
  forgotPasswordResponse,
} from "@/domain/auth/login-errors"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

export async function forgotPasswordAction(
  data: ForgotPasswordInput,
  redirectTo?: string,
): Promise<AuthResponse> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }

  // Formato inválido é erro claro antes do provedor e não revela nada sobre
  // a conta existir ou não. Sem logar o erro cru (pode carregar o e-mail).
  let validatedData: ForgotPasswordInput
  try {
    validatedData = forgotPasswordSchema.parse(data)
  } catch {
    return { success: false, error: "E-mail inválido. Confira o endereço digitado." }
  }

  try {
    const supabase = await createClient()

    // redirectTo vem de window.location.origin no client (mesmo padrão do
    // botão do Google em google-auth-button.tsx) — não é um parâmetro de
    // URL de uma requisição alheia, então não há risco de open redirect
    // aqui. Sem isso, o link do e-mail de recuperação usa o Site URL padrão
    // configurado no projeto Supabase, que pode nem apontar para a página
    // que realmente trata a troca de senha (/update-password).
    const { error } = await supabase.auth.resetPasswordForEmail(
      validatedData.email,
      redirectTo ? { redirectTo: `${redirectTo}/update-password` } : {},
    )

    if (error) {
      // Anti-enumeração (login-errors.ts): a resposta ao usuário é a mesma
      // exista a conta ou não; o erro real fica só no log, sem o e-mail.
      console.warn(
        "Recuperação de senha: provedor retornou erro:",
        describeProviderErrorForLog(error),
      )
    }

    return forgotPasswordResponse()
  } catch (err: unknown) {
    console.warn(
      "Recuperação de senha: provedor inacessível:",
      describeProviderErrorForLog(err),
    )
    return forgotPasswordResponse()
  }
}
