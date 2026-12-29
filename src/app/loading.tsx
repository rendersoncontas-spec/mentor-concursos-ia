import { Loader2 } from "lucide-react"

export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Carregando"
      className="flex min-h-dvh w-full items-center justify-center px-4"
    >
      <Loader2 aria-hidden className="h-8 w-8 animate-spin text-primary" />
      <span className="sr-only">Carregando…</span>
    </div>
  )
}
