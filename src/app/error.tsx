"use client"

import { useEffect } from "react"

import { Button } from "@/components/ui/button"

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="flex min-h-dvh w-full flex-col items-center justify-center space-y-4 px-4 py-8 text-center">
      <h1 className="text-2xl font-semibold text-destructive">Algo deu errado</h1>
      <p role="alert" className="max-w-md text-sm text-muted-foreground">
        Ocorreu um erro inesperado. Tente novamente; se continuar, volte em alguns
        minutos.
      </p>
      <Button variant="outline" className="min-h-11" onClick={() => reset()}>
        Tentar novamente
      </Button>
    </div>
  )
}
