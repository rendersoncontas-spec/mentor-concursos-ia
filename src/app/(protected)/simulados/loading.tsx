import { ListCheck } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// Skeleton espelhando a tela real (faixa de métricas + gráfico + lista),
// na mesma grade densa — a página não salta quando os dados chegam.
export default function SimuladosLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando simulados">
      <PageHeader
        icon={ListCheck}
        title="Simulados"
        description="Desempenho, evolução e pontos fortes e fracos"
      />
      <div aria-hidden className="flex-1 page-container py-5 space-y-5">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="space-y-2 bg-card p-4">
              <Skeleton className="h-3 w-20 rounded-md" />
              <Skeleton className="h-6 w-14 rounded-md" />
            </div>
          ))}
        </div>
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <Skeleton className="h-4 w-40 rounded-md" />
          <Skeleton className="h-40 w-full rounded-lg" />
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  )
}
