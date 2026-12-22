"use server"

import { resolvePasswordRecoveryRedirect } from "@/domain/auth/auth-redirect"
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

    // A3: o redirectTo do cliente (window.location.origin) é só uma origem
    // candidata — server action é endpoint público e o cliente não escolhe
    // o destino do link enviado por e-mail. Só vale se estiver na allowlist
    // de origens configuradas do próprio site (as mesmas variáveis já usadas
    // para montar links de e-mail no projeto; VERCEL_URL é o host do próprio
    // deployment) ou localhost fora de produção. Candidata externa é
    // ignorada: cai para a origem configurada ou, sem configuração, para o
    // Site URL do provedor — nunca para a origem arbitrária.
    const recoveryRedirect = resolvePasswordRecoveryRedirect({
      clientOrigin: redirectTo,
      configuredOrigins: [
        process.env["NEXT_PUBLIC_APP_URL"],
        process.env["NEXT_PUBLIC_SITE_URL"],
        process.env["VERCEL_URL"],
      ],
      allowLocalhost: process.env.NODE_ENV !== "production",
    })

    const { error } = await supabase.auth.resetPasswordForEmail(
      validatedData.email,
      recoveryRedirect ? { redirectTo: recoveryRedirect } : {},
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
