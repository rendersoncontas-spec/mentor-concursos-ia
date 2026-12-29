"use client"

import { useState, useTransition } from "react"
import { useForm } from "react-hook-form"

import Link from "next/link"

import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2, MailCheck } from "lucide-react"
import { toast } from "sonner"

import { registerAction } from "@/application/auth/register.action"
import { resendConfirmationAction } from "@/application/auth/resend-confirmation.action"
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
import { type RegisterInput, registerSchema } from "@/domain/auth/auth.schemas"
import { REGISTER_MESSAGE } from "@/domain/auth/login-errors"
import { GoogleAuthButton } from "@/features/auth/components/google-auth-button"

export function RegisterForm() {
  const [isPending, startTransition] = useTransition()
  const [isSuccess, setIsSuccess] = useState(false)
  const [registeredEmail, setRegisteredEmail] = useState("")

  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
    },
  })

  function onSubmit(values: RegisterInput) {
    startTransition(async () => {
      const response = await registerAction(values)

      if (!response.success) {
        // Erro já vem mapeado em português do servidor (login-errors.ts);
        // e-mail já cadastrado NÃO cai aqui — recebe a mesma tela de
        // sucesso de um cadastro novo (anti-enumeração, A3).
        // Erro fica mais que os 2s do toast rápido: é a única explicação
        // do que falhou nesta tela (não há erro fixo no formulário).
        toast.error(
          response.error ?? "Não foi possível concluir o cadastro agora. Tente novamente.",
          { duration: 6000 },
        )
        return
      }

      setRegisteredEmail(values.email)
      setIsSuccess(true)
    })
  }

  async function handleResend() {
    startTransition(async () => {
      const response = await resendConfirmationAction(registeredEmail)
      if (response.success) {
        // Condicional de propósito: não confirma conta pendente (A3).
        toast.success(
          "Se houver uma confirmação pendente para esse e-mail, o link será reenviado.",
        )
      } else {
        toast.error(response.error ?? "Não foi possível reenviar agora. Tente novamente.", {
          duration: 6000,
        })
      }
    })
  }

  if (isSuccess) {
    return (
      <div className="flex flex-col items-center justify-center space-y-4 text-center animate-fade-in">
        <div className="rounded-full bg-primary/10 p-4">
          <MailCheck className="h-10 w-10 text-primary" />
        </div>
        <h2 className="text-xl font-semibold">Verifique seu e-mail</h2>
        {/* Mensagem condicional (REGISTER_MESSAGE): a mesma tela serve para
            cadastro novo e e-mail já cadastrado, sem revelar qual é o caso. */}
        <p role="status" className="text-sm text-muted-foreground">
          {REGISTER_MESSAGE} <br/>
          <span className="font-semibold break-all text-foreground">{registeredEmail}</span>
        </p>
        <div className="pt-4 flex flex-col w-full gap-2">
          <Button 
            variant="outline" 
            onClick={handleResend} 
            disabled={isPending}
            className="h-11 w-full"
          >
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Reenviar e-mail
          </Button>
          <Button variant="ghost" asChild className="h-11">
            <Link href="/login">Voltar para o Login</Link>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <>
      <Form {...form}>
        {/* noValidate: a bolha nativa de type=email bloquearia o envio antes
            da mensagem de erro em português ligada ao campo. */}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 w-full animate-fade-in">
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Nome</FormLabel>
              <FormControl>
                <Input
                  placeholder="Seu nome"
                  autoComplete="name"
                  disabled={isPending}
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
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Senha</FormLabel>
              <FormControl>
                <Input
                  placeholder="******"
                  type="password"
                  autoComplete="new-password"
                  disabled={isPending}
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
              <FormLabel>Confirmar senha</FormLabel>
              <FormControl>
                <Input
                  placeholder="******"
                  type="password"
                  autoComplete="new-password"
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
          Criar conta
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

      <GoogleAuthButton mode="register" />
    </>
  )
}
