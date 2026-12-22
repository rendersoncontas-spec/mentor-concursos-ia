import { Library } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// A4 frente 3: skeleton espelhando a tela real (barra de ferramentas +
// faixa de resumo + tabela de materiais), na mesma grade/altura
// aproximada — antes só havia a busca e linhas soltas, e a faixa e a
// tabela empurravam o conteúdo ao carregar.
export default function BibliotecaLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando biblioteca">
      <PageHeader icon={Library} title="Biblioteca" description="Central de materiais de apoio e resumos" />
      <div aria-hidden className="flex-1 page-container py-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-9 w-full rounded-md sm:max-w-md lg:max-w-lg" />
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-9 w-40 rounded-md" />
            <Skeleton className="h-9 w-44 rounded-md" />
          </div>
        </div>
        <div className="grid grid-cols-2 border-y border-border sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-1.5 px-4 py-3">
              <Skeleton className="h-3 w-20 max-w-full rounded-md" />
              <Skeleton className="h-5 w-10 rounded-md" />
            </div>
          ))}
        </div>
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="hidden border-b border-border bg-muted/40 px-4 py-2 md:block">
            <Skeleton className="h-3 w-24 rounded-md" />
          </div>
          <div className="divide-y divide-border">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-2.5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_110px_100px_128px]"
              >
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-2/3 rounded-md" />
                  <Skeleton className="h-3 w-1/3 rounded-md md:hidden" />
                </div>
                <Skeleton className="hidden h-3 w-20 rounded-md md:block" />
                <Skeleton className="hidden h-5 w-14 rounded-md md:block" />
                <Skeleton className="hidden h-3 w-16 rounded-md md:block" />
                <Skeleton className="ml-auto h-8 w-16 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
