import { CreditCard } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// Skeleton espelhando a tela real (cartão do plano + histórico de
// compras), na mesma grade densa — a página não salta quando os dados
// chegam. Mesmo desenho do estado de carregamento da SubscriptionView.
export default function AssinaturaLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando assinatura">
      <PageHeader
        icon={CreditCard}
        title="Assinatura & Planos"
        description="Detalhes da sua conta e histórico de compras"
      />
      <div aria-hidden className="flex-1 page-container py-5 space-y-5">
        <div className="rounded-lg border border-border bg-card">
          <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <Skeleton className="h-3 w-20 rounded-md" />
              <Skeleton className="h-6 w-40 max-w-full rounded-md" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-8 w-36 max-w-full rounded-md" />
              <Skeleton className="h-8 w-28 rounded-md" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-x-4 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton className="h-3 w-16 rounded-md" />
                <Skeleton className="h-4 w-24 rounded-md" />
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-2.5">
          <Skeleton className="h-5 w-44 rounded-md" />
          <Skeleton className="h-32 w-full rounded-lg" />
        </div>
      </div>
    </div>
  )
}
