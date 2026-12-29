import { Compass } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// Skeleton espelhando a tela real (visão do mentor + painel de conversa,
// na mesma largura máxima da página).
export default function MentorLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando mentor">
      <PageHeader
        icon={Compass}
        title="Mentor de estudos"
        description="Seu momento atual, a partir dos dados que você registrou"
        containerClassName="max-w-4xl"
      />
      <div aria-hidden className="flex-1 page-container py-5 max-w-4xl">
        <div className="space-y-5">
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <Skeleton className="h-4 w-48 max-w-full rounded-md" />
            <Skeleton className="h-3 w-full rounded-md" />
            <Skeleton className="h-3 w-3/4 rounded-md" />
            <div className="grid grid-cols-2 gap-3 pt-1 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-2">
                  <Skeleton className="h-3 w-16 rounded-md" />
                  <Skeleton className="h-5 w-12 rounded-md" />
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <Skeleton className="h-4 w-36 rounded-md" />
            <Skeleton className="h-24 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  )
}
