import { type NextRequest, NextResponse } from "next/server"

import { createServerClient } from "@supabase/ssr"

import { env } from "@/config/env"
import { decideProxyAccess } from "@/domain/auth/proxy-access"

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value)
          })
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options)
          })
        },
      },
    },
  )

  // getClaims() valida o JWT localmente (chave assimetrica ECC do projeto,
  // conferida no painel em 28/12/2026) em vez de chamar a rede como o
  // getUser() fazia em toda requisicao, inclusive prefetches e Server
  // Actions. O refresh da sessao continua acontecendo aqui: quando o token
  // esta perto de expirar, o client renova e o setAll acima propaga os
  // cookies novos na supabaseResponse, como antes.
  const { data } = await supabase.auth.getClaims()

  const pathname = request.nextUrl.pathname

  // Decisao pura e testada em src/domain/auth/proxy-access.ts, sobre a
  // lista canonica de src/domain/auth/protected-routes.ts - evita que uma
  // rota nova em src/app/(protected)/ fique acessivel sem sessao por falta
  // de entrada na lista (bug real encontrado no QA funcional de 2026-09).
  const decision = decideProxyAccess({
    pathname,
    claims: data?.claims ?? null,
    nowSeconds: Math.floor(Date.now() / 1000),
  })

  if (decision.action === "redirect-login") {
    const redirectUrl = request.nextUrl.clone()
    redirectUrl.pathname = "/login"
    redirectUrl.searchParams.set("redirectedFrom", pathname)
    return NextResponse.redirect(redirectUrl)
  }

  if (decision.action === "redirect-dashboard") {
    const redirectUrl = request.nextUrl.clone()
    redirectUrl.pathname = "/dashboard"
    return NextResponse.redirect(redirectUrl)
  }

  if (decision.action === "check-admin-role") {
    const { data: roleRow } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", decision.userId)
      .maybeSingle()

    const role = roleRow?.role
    if (role !== "admin" && role !== "moderator") {
      const redirectUrl = request.nextUrl.clone()
      redirectUrl.pathname = "/dashboard"
      return NextResponse.redirect(redirectUrl)
    }
  }

  return supabaseResponse
}
