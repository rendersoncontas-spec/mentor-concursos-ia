"use server"

import { forgotPasswordSchema } from "@/domain/auth/auth.schemas"
import { type AuthResponse } from "@/domain/auth/auth.types"
import { describeProviderErrorForLog } from "@/domain/auth/login-errors"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

export async function resendConfirmationAction(email: string): Promise<AuthResponse> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }

  // Mesmo schema/normalização do cadastro e da recuperação (trim + caixa
  // baixa). Formato inválido não revela nada sobre a conta existir.
  let validatedEmail: string
  try {
    validatedEmail = forgotPasswordSchema.parse({ email }).email
  } catch {
    return { success: false, error: "E-mail inválido. Confira o endereço digitado." }
  }

  try {
    const supabase = await createClient()

    const { error } = await supabase.auth.resend({
      type: "signup",
      email: validatedEmail,
    })

    if (error) {
      // A3 anti-enumeração: esta action também é chamada da tela de sucesso
      // do cadastro, onde distinguir "reenviado" de "erro" revelaria se o
      // e-mail tem conta pendente de confirmação. A resposta é sempre a
      // mesma (como na recuperação de senha); o erro real fica só no log,
      // sem a mensagem crua nem o e-mail.
      console.warn(
        "Reenvio de confirmação: provedor retornou erro:",
        describeProviderErrorForLog(error),
      )
    }

    return { success: true }
  } catch (err: unknown) {
    console.warn(
      "Reenvio de confirmação: provedor inacessível:",
      describeProviderErrorForLog(err),
    )
    return { success: true }
  }
}
