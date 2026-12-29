import { UserRound } from "lucide-react"

import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"

// Skeleton espelhando a tela real (cartão com nome/e-mail/perfil de
// acesso + rodapé com a ação de sair), na mesma grade densa.
export default function ProfileLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando perfil">
      <PageHeader icon={UserRound} title="Perfil" description="Dados da sua conta" />
      <div aria-hidden className="flex-1 page-container py-5">
        <div className="rounded-lg border border-border bg-card">
          <div className="grid grid-cols-1 gap-x-8 gap-y-4 p-5 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="min-w-0 space-y-1.5">
                <Skeleton className="h-3 w-20 rounded-md" />
                <Skeleton className="h-4 w-40 max-w-full rounded-md" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-3 border-t border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <Skeleton className="h-4 w-80 max-w-full rounded-md" />
            <Skeleton className="h-8 w-24 rounded-md" />
          </div>
        </div>
      </div>
    </div>
  )
}
