import Link from "next/link"

import { Button } from "@/components/ui/button"

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center space-y-4 px-4 py-8 text-center">
      <h1 className="text-4xl font-semibold">404</h1>
      <p className="text-lg text-muted-foreground">Página não encontrada</p>
      <Button asChild className="min-h-11">
        <Link href="/">Voltar para o início</Link>
      </Button>
    </div>
  )
}
