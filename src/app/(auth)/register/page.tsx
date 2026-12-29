import type { Metadata } from "next"
import Link from "next/link"

import { RegisterForm } from "@/features/auth/components/register-form"

export const metadata: Metadata = {
  // A4: o template do layout raiz monta "Cadastro | NomeIA".
  title: "Cadastro",
  description: "Crie sua conta no NomeIA e organize sua preparação rumo à nomeação.",
}

export default function RegisterPage() {
  return (
    <>
      <div className="flex flex-col space-y-2 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Crie sua conta</h1>
        <p className="text-sm text-muted-foreground">
          Preencha os dados abaixo para iniciar sua jornada no NomeIA.
        </p>
      </div>

      <RegisterForm />

      <p className="text-center text-sm text-muted-foreground">
        <Link
          href="/login"
          className="inline-flex min-h-10 items-center font-medium text-primary underline underline-offset-4"
        >
          Já tem uma conta? Faça login
        </Link>
      </p>
    </>
  )
}
