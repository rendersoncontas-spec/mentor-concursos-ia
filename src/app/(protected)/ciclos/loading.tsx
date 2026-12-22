import { CircleDot } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// A4 frente 3: skeleton espelhando a tela real (painel do ciclo ativo +
// cabeçalho da lista + grade de cartões), na mesma grade/altura
// aproximada — antes era um bloco h-64 e uma tabela de 6 linhas que não
// existiam no layout final, e a página saltava ao carregar.
export default function CiclosLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando ciclos de estudo">
      <PageHeader
        icon={CircleDot}
        title="Ciclos de estudo"
        description="Suas matérias em uma sequência contínua, sem dias fixos"
      />
      <div aria-hidden className="flex-1 page-container py-5 space-y-5">
        <div className="space-y-3 rounded-lg border border-border bg-card p-4">
          <Skeleton className="h-3 w-32 rounded-md" />
          <Skeleton className="h-5 w-64 max-w-full rounded-md" />
          <div className="grid grid-cols-2 gap-4 border-y border-border py-3 lg:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-3 w-16 rounded-md" />
                <Skeleton className="h-5 w-12 rounded-md" />
              </div>
            ))}
          </div>
          <Skeleton className="h-1 w-full rounded-full" />
        </div>
        <div className="space-y-2.5">
          <div className="flex items-end justify-between">
            <Skeleton className="h-5 w-36 rounded-md" />
            <Skeleton className="h-3 w-16 rounded-md" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2.5 rounded-lg border border-border bg-card p-4">
                <Skeleton className="h-4 w-40 max-w-full rounded-md" />
                <Skeleton className="h-3 w-56 max-w-full rounded-md" />
                <Skeleton className="h-1 w-full rounded-full" />
                <Skeleton className="h-8 w-24 rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
