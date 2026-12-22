"use server"

import { type LoginInput, loginSchema } from "@/domain/auth/auth.schemas"
import { type AuthResponse } from "@/domain/auth/auth.types"
import {
  describeProviderErrorForLog,
  mapLoginProviderError,
} from "@/domain/auth/login-errors"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

export async function loginAction(data: LoginInput): Promise<AuthResponse> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }

  // Validação no servidor com o mesmo schema do formulário (o cliente já
  // barra antes de chamar; isto cobre chamada direta à action). Sem logar
  // o erro cru: ele pode carregar o dado digitado.
  let validatedData: LoginInput
  try {
    validatedData = loginSchema.parse(data)
  } catch {
    return {
      success: false,
      error: "Dados de login inválidos. Confira o e-mail e a senha.",
      code: "UNKNOWN_ERROR",
    }
  }

  try {
    const supabase = await createClient()

    const { error, data: authData } = await supabase.auth.signInWithPassword({
      email: validatedData.email,
      password: validatedData.password,
    })

    if (error) {
      // Mensagem mapeada (login-errors.ts): credencial errada é genérica e
      // idêntica para e-mail inexistente/senha errada; não confirmado,
      // limite de tentativas e rede têm mensagem própria e clara.
      console.warn("Login recusado pelo provedor:", describeProviderErrorForLog(error))
      return mapLoginProviderError(error)
    }

    if (!authData.session) {
      console.warn("Login sem sessão e sem erro do provedor.")
      return mapLoginProviderError(null)
    }

    if (authData.user?.user_metadata) {
      const meta = authData.user.user_metadata as Record<string, unknown>
      if (meta["avatar_url"] || meta["dashboard_layout"]) {
        // Limpa metadados pesados do auth para evitar estouro de cookies (HTTP 431)
        await supabase.auth.updateUser({
          data: { avatar_url: null, dashboard_layout: null },
        }).catch((err) => {
          console.warn(
            "Aviso ao limpar metadados de autenticação no login:",
            describeProviderErrorForLog(err),
          )
        })
      }
    }

    return { success: true }
  } catch (supabaseError) {
    // Falha ao falar com o provedor (rede/configuração): log só com
    // código/status, e para o usuário uma mensagem compreensível, sem
    // detalhe interno de configuração.
    console.warn(
      "Login: provedor de autenticação inacessível:",
      describeProviderErrorForLog(supabaseError),
    )
    return mapLoginProviderError(supabaseError)
  }
}
