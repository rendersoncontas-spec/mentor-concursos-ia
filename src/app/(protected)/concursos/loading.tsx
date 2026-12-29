import { GraduationCap } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// Skeleton espelhando a tela real (grade de cartões de concurso).
export default function ConcursosLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando concursos">
      <PageHeader
        icon={GraduationCap}
        title="Concursos"
        description="Gerencie seus concursos e editais"
      />
      <div aria-hidden className="flex-1 page-container py-5 space-y-4">
        <Skeleton className="h-9 w-56 max-w-full rounded-lg" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="space-y-2.5 rounded-lg border border-border bg-card p-4">
              <Skeleton className="h-4 w-40 max-w-full rounded-md" />
              <Skeleton className="h-3 w-56 max-w-full rounded-md" />
              <Skeleton className="h-3 w-32 rounded-md" />
              <Skeleton className="h-8 w-24 rounded-lg" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
