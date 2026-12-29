"use client"

import { useEffect, useState, useTransition } from "react"
import { useForm } from "react-hook-form"
import { useRouter } from "next/navigation"

import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"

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
import { resetPasswordSchema, type ResetPasswordInput } from "@/domain/auth/auth.schemas"
import { mapUpdatePasswordProviderError } from "@/domain/auth/login-errors"
import { logoutAction } from "@/application/auth/logout.action"
import { createClient } from "@/infrastructure/supabase/client"
import { clearUserLocalData } from "@/utils/user-data"
import { clearOfflinePrivateDataForLogout } from "@/infrastructure/offline"

/**
 * Completa o fluxo de "esqueci minha senha" iniciado em
 * forgot-password-form.tsx. O link do e-mail de recuperacao traz o usuario
 * de volta para esta pagina (/update-password) e o client do Supabase
 * (createBrowserClient, detectSessionInUrl: true por padrao) processa o
 * codigo/token da URL sozinho e estabelece uma sessao de recuperacao — nao
 * precisamos trocar o codigo manualmente aqui. So confirmamos que a sessao
 * existe antes de liberar o formulario, porque sem ela `updateUser` falha
 * com "Auth session missing" e o usuario veria um erro sem contexto.
 */
export function UpdatePasswordForm() {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [sessionReady, setSessionReady] = useState<boolean | null>(null)

  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
  })

  useEffect(() => {
    const supabase = createClient()

    supabase.auth.getSession().then(({ data }) => {
      setSessionReady((prev) => (prev === true ? prev : Boolean(data.session)))
    })

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) {
        setSessionReady(true)
      }
    })

    return () => subscription.subscription.unsubscribe()
  }, [])

  function onSubmit(values: ResetPasswordInput) {
    startTransition(async () => {
      const supabase = createClient()
      let error: unknown = null
      try {
        const result = await supabase.auth.updateUser({ password: values.password })
        error = result.error
      } catch (err: unknown) {
        error = err
      }

      if (error) {
        // Mapeado em português (login-errors.ts): senha igual à atual,
        // senha fraca, link expirado, limite e rede têm mensagem própria;
        // nunca o texto cru do provedor.
        toast.error(
          mapUpdatePasswordProviderError(error).error ??
            "Não foi possível redefinir a senha agora. Tente novamente.",
          { duration: 6000 },
        )
        return
      }

      toast.success("Senha redefinida com sucesso! Faça login com a nova senha.")
      // P1.4: mesmo fluxo canônico de logout — limpa dados pessoais locais
      // antes de encerrar a sessão, sem duplicar removeItem aqui.
      // G1.1 (G-31): limpa também sessão/snapshots offline do usuário.
      // G1.7: usa a action canônica (também remove o cookie de support).
      clearUserLocalData()
      await clearOfflinePrivateDataForLogout()
      await logoutAction()
      router.push("/login")
    })
  }

  if (sessionReady === false) {
    return (
      <div className="text-center space-y-4">
        <p role="alert" className="text-muted-foreground">
          Este link de redefinição é inválido ou já expirou. Solicite um novo link de recuperação.
        </p>
        <Button
          variant="outline"
          className="h-11"
          onClick={() => router.push("/forgot-password")}
        >
          Solicitar novo link
        </Button>
      </div>
    )
  }

  return (
    <Form {...form}>
      {/* noValidate: validação é do schema em português, não a bolha nativa. */}
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 w-full">
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Nova senha</FormLabel>
              <FormControl>
                <Input
                  type="password"
                  autoComplete="new-password"
                  disabled={isPending || sessionReady === null}
                  className="h-11 bg-background"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="confirmPassword"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Confirmar nova senha</FormLabel>
              <FormControl>
                <Input
                  type="password"
                  autoComplete="new-password"
                  disabled={isPending || sessionReady === null}
                  className="h-11 bg-background"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {sessionReady === null && (
          <p role="status" className="text-center text-sm text-muted-foreground">
            Conferindo o link de recuperação…
          </p>
        )}
        <Button
          type="submit"
          className="h-11 w-full font-semibold"
          disabled={isPending || sessionReady === null}
        >
          {(isPending || sessionReady === null) && (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
          )}
          Redefinir senha
        </Button>
      </form>
    </Form>
  )
}
