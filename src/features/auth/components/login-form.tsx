"use client"

import { useState, useTransition } from "react"
import { useForm } from "react-hook-form"
import Link from "next/link"
import { useRouter } from "next/navigation"

import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2, Mail, Lock, Eye, EyeOff, ArrowRight } from "lucide-react"
import { toast } from "sonner"

import { loginAction } from "@/application/auth/login.action"
import { resendConfirmationAction } from "@/application/auth/resend-confirmation.action"
import { getGuardUserId, purgeOnUserSwitch } from "@/infrastructure/offline/user-switch-guard"
import { clearServerActionCache } from "@/lib/server-action-cache"
import { Button } from "@/components/ui/button"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { type LoginInput, loginSchema } from "@/domain/auth/auth.schemas"
import { type AuthErrorCode } from "@/domain/auth/auth.types"
import { GoogleAuthButton } from "@/features/auth/components/google-auth-button"

export function LoginForm({ next }: { next?: string | null } = {}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [showPassword, setShowPassword] = useState(false)
  // P3 item 18: erro vindo do servidor fica fixo no formulário (role=alert
  // abaixo), não só num toast que some — e sem marcar um campo específico
  // como errado, para não sugerir se foi o e-mail ou a senha.
  const [serverError, setServerError] = useState<{
    message: string
    code?: AuthErrorCode
    email: string
  } | null>(null)

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  })

  async function handleResendConfirmation(email: string) {
    const res = await resendConfirmationAction(email)
    if (res.success) toast.success("E-mail de confirmação reenviado!")
    else toast.error(res.error ?? "Não foi possível reenviar o e-mail.")
  }

  function onSubmit(values: LoginInput) {
    setServerError(null)
    startTransition(async () => {
      const response = await loginAction(values)

      if (!response.success) {
        setServerError({
          message: response.error ?? "Não foi possível entrar agora. Tente novamente.",
          // exactOptionalPropertyTypes: sem código, a chave é omitida (não
          // vai como undefined) — mesmo padrão de AuthResponse.code.
          ...(response.code !== undefined ? { code: response.code } : {}),
          email: values.email,
        })
        return
      }

      toast.success("Login realizado com sucesso!")
      // G1.1 (G-30): login por senha é SPA (sem reload) — invalida o cache do
      // contexto JS anterior para o novo usuário nunca herdar dado alheio.
      clearServerActionCache()
      // G1.7 (G-31): troca de usuário sem logout canônico prévio (expiração,
      // cookie removido, aba compartilhada). Purga o estado do anterior e
      // recarrega para matar timers/contexto ainda vivos no JS.
      const { switched } = await purgeOnUserSwitch(await getGuardUserId())
      if (switched) {
        window.location.replace("/dashboard")
        return
      }
      router.push("/dashboard")
      router.refresh()
    })
  }

  return (
    <>
      <Form {...form}>
      {/* noValidate: sem ele, a bolha nativa do navegador para type=email
          bloqueia o envio antes da validação do formulário, e o erro em
          português ligado ao campo (FormMessage/aria) nunca aparece. */}
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        onChange={() => setServerError(null)}
        noValidate
        className="space-y-4 w-full"
      >
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-sm font-medium">E-mail</FormLabel>
              {/* G2.20: FormControl envolve o PRÓPRIO input (antes envolvia o div),
                  para o rótulo "E-mail" e a mensagem de erro ficarem ligados a ele. */}
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <FormControl>
                  <Input
                    placeholder="seu.email@exemplo.com"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={isPending}
                    className="pl-9 h-11 bg-background"
                    {...field}
                  />
                </FormControl>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-center justify-between">
                <FormLabel className="text-sm font-medium">Senha</FormLabel>
                <Link
                  href="/forgot-password"
                  className="text-xs text-primary hover:underline font-medium max-md:inline-flex max-md:min-h-10 max-md:items-center"
                >
                  Esqueceu sua senha?
                </Link>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <FormControl>
                  <Input
                    placeholder="••••••••"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    disabled={isPending}
                    className="pl-9 pr-10 h-11 bg-background"
                    {...field}
                  />
                </FormControl>
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    aria-pressed={showPassword}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-1 max-md:right-0 max-md:flex max-md:h-10 max-md:w-10 max-md:items-center max-md:justify-center"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
        {serverError && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <p>{serverError.message}</p>
            {serverError.code === "INVALID_CREDENTIALS" && (
              <Link
                href="/forgot-password"
                className="mt-1 inline-flex min-h-10 items-center font-medium underline underline-offset-2"
              >
                Esqueci a senha
              </Link>
            )}
            {serverError.code === "UNCONFIRMED_EMAIL" && (
              <button
                type="button"
                onClick={() => handleResendConfirmation(serverError.email)}
                disabled={isPending}
                className="mt-1 flex items-center font-medium underline underline-offset-2 disabled:opacity-50 max-md:min-h-10"
              >
                Reenviar e-mail de confirmação
              </button>
            )}
          </div>
        )}
        <Button
          type="submit"
          className="w-full h-11 font-semibold text-base gap-2 shadow-xs transition-all"
          disabled={isPending}
        >
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {/* G2.20: o botão não fica sem nome acessível durante o envio. */}
              <span className="sr-only">Entrando…</span>
            </>
          ) : (
            <>
              Entrar na Plataforma
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </Button>
      </form>
      </Form>

      <div className="relative py-2">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-border/60" />
        </div>
        <div className="relative flex justify-center text-xs">
          <span className="bg-background px-2 text-muted-foreground">
            Ou continue com
          </span>
        </div>
      </div>

      <GoogleAuthButton mode="login" next={next} />
    </>
  )
}

