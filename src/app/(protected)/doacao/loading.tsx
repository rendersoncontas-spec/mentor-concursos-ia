import { Heart } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// Skeleton espelhando a tela real (cartão principal com a caixa Pix +
// cartão da conta), na mesma grade densa.
export default function DoacaoLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando página de doação">
      <PageHeader
        icon={Heart}
        title="Apoie o projeto"
        description="Ajude a manter a plataforma no ar e evoluindo"
      />
      <div aria-hidden className="flex-1 page-container py-5 space-y-5">
        <div className="space-y-5 rounded-lg border border-border bg-card p-5 md:p-6">
          <div className="space-y-3">
            <Skeleton className="h-5 w-32 rounded-full" />
            <Skeleton className="h-6 w-96 max-w-full rounded-md" />
            <Skeleton className="h-3 w-full rounded-md" />
            <Skeleton className="h-3 w-3/4 rounded-md" />
            <Skeleton className="h-3 w-2/3 rounded-md" />
          </div>
          <div className="max-w-2xl space-y-3 rounded-lg border border-border bg-muted/40 p-4">
            <Skeleton className="h-3 w-28 rounded-md" />
            <div className="flex flex-col items-center justify-between gap-3 rounded-md border border-border bg-card p-3 sm:flex-row">
              <Skeleton className="h-5 w-56 max-w-full rounded-md" />
              <Skeleton className="h-8 w-36 rounded-md" />
            </div>
          </div>
        </div>
        <div className="space-y-4 rounded-lg border border-border bg-card p-5">
          <Skeleton className="h-4 w-24 rounded-md" />
          <div className="flex flex-col items-start justify-between gap-4 border-t border-border pt-4 sm:flex-row sm:items-center">
            <div className="space-y-1.5">
              <Skeleton className="h-3 w-20 rounded-md" />
              <Skeleton className="h-4 w-48 max-w-full rounded-md" />
            </div>
            <Skeleton className="h-8 w-24 rounded-md" />
          </div>
        </div>
      </div>
    </div>
  )
}
