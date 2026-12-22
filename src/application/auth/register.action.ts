"use server"

import { type RegisterInput, registerSchema } from "@/domain/auth/auth.schemas"
import { type AuthResponse } from "@/domain/auth/auth.types"
import {
  describeProviderErrorForLog,
  mapRegisterProviderError,
  registerSuccessResponse,
} from "@/domain/auth/login-errors"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

export async function registerAction(data: RegisterInput): Promise<AuthResponse> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }

  // Validação no servidor com o mesmo schema do formulário. Sem logar o
  // erro cru: ele pode carregar o dado digitado (mesmo padrão do login).
  let validatedData: RegisterInput
  try {
    validatedData = registerSchema.parse(data)
  } catch {
    return {
      success: false,
      error: "Dados de cadastro inválidos. Confira nome, e-mail e senha.",
      code: "UNKNOWN_ERROR",
    }
  }

  try {
    const supabase = await createClient()

    // Cadastro no Supabase Auth. A resposta NÃO inspeciona data.user/
    // identities: com confirmação de e-mail ativa, o provedor devolve um
    // sucesso aparente para e-mail já cadastrado, e distinguir esse caso
    // aqui reabriria a enumeração de contas (login-errors.ts, A3).
    const { error } = await supabase.auth.signUp({
      email: validatedData.email,
      password: validatedData.password,
      options: {
        data: {
          name: validatedData.name, // salva no user_metadata
        },
      },
    })

    if (error) {
      // Mapeado: duplicado vira a mesma resposta de sucesso; os demais
      // erros viram mensagem em português, nunca o texto cru do provedor.
      console.warn("Cadastro recusado pelo provedor:", describeProviderErrorForLog(error))
      return mapRegisterProviderError(error)
    }

    return registerSuccessResponse()
  } catch (err: unknown) {
    console.warn(
      "Cadastro: provedor de autenticação inacessível:",
      describeProviderErrorForLog(err),
    )
    return mapRegisterProviderError(err)
  }
}
