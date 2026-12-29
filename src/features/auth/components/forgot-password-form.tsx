"use client"

import { useState, useTransition } from "react"
import { useForm } from "react-hook-form"

import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"

import { forgotPasswordAction } from "@/application/auth/forgot-password.action"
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
import { type ForgotPasswordInput, forgotPasswordSchema } from "@/domain/auth/auth.schemas"
import { FORGOT_PASSWORD_MESSAGE } from "@/domain/auth/login-errors"

export function ForgotPasswordForm() {
  const [isPending, startTransition] = useTransition()
  const [isSent, setIsSent] = useState(false)

  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: "",
    },
  })

  function onSubmit(values: ForgotPasswordInput) {
    startTransition(async () => {
      const redirectTo = typeof window !== "undefined" ? window.location.origin : undefined
      const response = await forgotPasswordAction(values, redirectTo)

      if (!response.success) {
        toast.error(response.error ?? "Não foi possível enviar agora. Tente novamente.", {
          duration: 6000,
        })
        return
      }

      // Mensagem condicional de propósito: não confirma que a conta existe.
      setIsSent(true)
      toast.success(FORGOT_PASSWORD_MESSAGE)
    })
  }

  if (isSent) {
    return (
      <div className="text-center space-y-4">
        <p role="status" className="text-muted-foreground">
          {FORGOT_PASSWORD_MESSAGE} Verifique também a caixa de spam.
        </p>
        <Button variant="outline" className="h-11" onClick={() => setIsSent(false)}>
          Tentar outro e-mail
        </Button>
      </div>
    )
  }

  return (
    <Form {...form}>
      {/* noValidate: a bolha nativa de type=email bloquearia o envio antes
          da mensagem de erro em português ligada ao campo. */}
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 w-full">
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>E-mail</FormLabel>
              <FormControl>
                <Input
                  placeholder="seu@email.com"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={isPending}
                  className="h-11 bg-background"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" className="h-11 w-full font-semibold" disabled={isPending}>
          {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Enviar link de recuperação
        </Button>
      </form>
    </Form>
  )
}
