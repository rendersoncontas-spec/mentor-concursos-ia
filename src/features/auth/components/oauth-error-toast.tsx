"use client"

import { useEffect, useRef } from "react"

import { useRouter, useSearchParams } from "next/navigation"

import { toast } from "sonner"

import { loginUrlWithoutOAuthError, oauthErrorMessage } from "@/features/auth/lib/oauth-error"

/**
 * Componente invisível: lê `?oauthError=` da URL do /login, mostra um toast
 * amigável uma única vez e limpa o parâmetro da URL (evita repetir o toast se
 * o usuário atualizar a página).
 *
 * Fase A4: sem supressão de exhaustive-deps. O efeito declara tudo que usa
 * (código, query atual e router); a guarda `shownFor` preserva a garantia
 * antiga de "uma única vez por código" mesmo se a query mudar antes de o
 * router.replace concluir. Mensagem e URL limpa são funções puras testadas
 * em ../lib/oauth-error.test.ts.
 */
export function OAuthErrorToast() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const oauthError = searchParams.get("oauthError")
  const search = searchParams.toString()
  const shownFor = useRef<string | null>(null)

  useEffect(() => {
    if (!oauthError || shownFor.current === oauthError) return
    shownFor.current = oauthError

    toast.error(oauthErrorMessage(oauthError))
    router.replace(loginUrlWithoutOAuthError(search), { scroll: false })
  }, [oauthError, router, search])

  return null
}
