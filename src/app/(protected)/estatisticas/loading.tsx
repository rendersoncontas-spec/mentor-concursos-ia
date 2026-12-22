import { BarChart3 } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// A4 frente 3: skeleton espelhando a tela real (barra de filtros + seção
// de tempo com faixas de métricas + cartões base + gráfico de evolução
// na altura proporcional h-48/sm:h-60), na mesma grade/altura
// aproximada — antes eram 4 cartões e 2 gráficos genéricos.
export default function EstatisticasLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando estatísticas">
      <PageHeader
        icon={BarChart3}
        title="Estatísticas"
        description="Tempo, desempenho, consistência e prioridades dos seus estudos"
      />
      <div aria-hidden className="flex-1 page-container py-5 space-y-5">
        <div className="flex flex-col gap-3 border-b border-border pb-4 2xl:flex-row 2xl:items-end 2xl:justify-between">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <div className="space-y-1">
              <Skeleton className="h-3 w-14 rounded-md" />
              <Skeleton className="h-8 w-72 max-w-full rounded-md" />
            </div>
            <div className="space-y-1">
              <Skeleton className="h-3 w-16 rounded-md" />
              <Skeleton className="h-8 w-48 max-w-full rounded-md" />
            </div>
            <div className="space-y-1">
              <Skeleton className="h-3 w-20 rounded-md" />
              <Skeleton className="h-8 w-40 max-w-full rounded-md" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-8 w-24 rounded-md" />
            <Skeleton className="h-8 w-20 rounded-md" />
            <Skeleton className="h-8 w-20 rounded-md" />
          </div>
        </div>
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-32 rounded-md" />
            <Skeleton className="h-3 w-72 max-w-full rounded-md" />
          </div>
          <div className="grid grid-cols-2 border-y border-border lg:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="space-y-1.5 px-4 py-3">
                <Skeleton className="h-3 w-16 rounded-md" />
                <Skeleton className="h-6 w-14 rounded-md" />
                <Skeleton className="h-3 w-20 max-w-full rounded-md" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 border-y border-border lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-1.5 px-4 py-3">
                <Skeleton className="h-3 w-24 max-w-full rounded-md" />
                <Skeleton className="h-6 w-14 rounded-md" />
                <Skeleton className="h-3 w-28 max-w-full rounded-md" />
              </div>
            ))}
          </div>
        </section>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-3 rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-3 w-full rounded-md" />
              <Skeleton className="h-3 w-full rounded-md" />
              <Skeleton className="h-3 w-2/3 rounded-md" />
            </div>
          ))}
        </div>
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <Skeleton className="h-4 w-36 rounded-md" />
          <Skeleton className="h-48 w-full rounded-lg sm:h-60" />
        </section>
      </div>
    </div>
  )
}
