import { CalendarRange } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// A4 frente 3: skeleton espelhando a tela real (cabeçalho da página +
// faixa de métricas + plano atual em duas regiões + lista de outros
// planos), na mesma grade/altura aproximada — antes o cabeçalho era um
// bloco genérico e o conteúdo, cartões soltos que saltavam ao carregar.
export default function PlanosLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando planos de estudo">
      <PageHeader
        icon={CalendarRange}
        title="Planos de Estudo"
        description="Escolha qual plano seguir e acompanhe a carga de cada um"
        actions={<Skeleton aria-hidden className="h-8 w-28 rounded-md" />}
      />
      <div aria-hidden className="flex-1 page-container py-5 space-y-5">
        <div className="grid grid-cols-2 border-y border-border lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-1.5 px-4 py-3">
              <Skeleton className="h-3 w-24 max-w-full rounded-md" />
              <Skeleton className="h-5 w-16 rounded-md" />
            </div>
          ))}
        </div>
        <section className="space-y-2.5">
          <Skeleton className="h-5 w-28 rounded-md" />
          <div className="grid rounded-lg border border-border bg-card lg:grid-cols-[minmax(0,1fr)_minmax(260px,340px)]">
            <div className="min-w-0 space-y-5 p-4">
              <div className="space-y-2">
                <Skeleton className="h-6 w-56 max-w-full rounded-md" />
                <Skeleton className="h-4 w-full max-w-xl rounded-md" />
                <Skeleton className="h-4 w-2/3 max-w-xl rounded-md" />
              </div>
              <div className="grid max-w-xl grid-cols-3 gap-4">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="space-y-1.5">
                    <Skeleton className="h-3 w-16 rounded-md" />
                    <Skeleton className="h-5 w-14 rounded-md" />
                  </div>
                ))}
              </div>
              <Skeleton className="h-2 w-full max-w-xl rounded-full" />
              <div className="flex flex-wrap gap-2">
                <Skeleton className="h-8 w-40 rounded-md" />
                <Skeleton className="h-8 w-36 rounded-md" />
              </div>
            </div>
            <div className="min-w-0 space-y-3 border-t border-border p-4 lg:border-l lg:border-t-0">
              <Skeleton className="h-3 w-36 rounded-md" />
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="h-3 w-full rounded-md" />
                  <Skeleton className="h-1 w-full rounded-full" />
                </div>
              ))}
            </div>
          </div>
        </section>
        <section className="space-y-2.5">
          <Skeleton className="h-5 w-52 rounded-md" />
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3">
                <Skeleton className="h-4 w-1/3 rounded-md" />
                <Skeleton className="ml-auto h-3 w-20 rounded-md" />
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
