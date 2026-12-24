import { Skeleton } from "@/components/ui/skeleton"

// Fase E — o esqueleto segue a composição real do Dashboard (cabeçalho,
// "Foco de hoje" e a grade) no mesmo container das páginas.
// Fase 2 estética (fechamento): mesmo wrapper da página real (sem pb
// próprio — respiro inferior é só o do <main>). Home compacta
// (22/12/2026): pt-3/space-y-3.5, espelhando a página real. Mesma
// grade do skeleton de widgets (lg 2 colunas, xl 3), sem salto na entrada.
// 2ª passada (24/12/2026): ações do cabeçalho empilham no celular como na
// página real (antes w-60+w-36 lado a lado estouravam ~360px de largura).
export default function DashboardLoading() {
  return (
    <div className="flex-1 page-container pt-3 space-y-3.5" role="status" aria-label="Carregando o painel">
      <div className="flex flex-col gap-2 border-b border-border pb-2.5 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <Skeleton className="h-6 w-56 max-w-full" />
          <Skeleton className="h-3 w-80 max-w-full" />
        </div>
        <div className="flex flex-col gap-1.5 sm:flex-row sm:gap-2">
          <Skeleton className="h-8 w-full sm:w-60" />
          <Skeleton className="h-8 w-full sm:w-36" />
        </div>
      </div>

      <div className="space-y-1.5">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-32 w-full rounded-lg" />
      </div>

      <div className="space-y-1.5">
        <Skeleton className="h-4 w-24" />
        {/* Grade única com col-span real (22/12/2026), igual ao skeleton
            de widgets: itens planos com um M (2 colunas). */}
        <div className="grid grid-cols-1 items-stretch gap-2.5 lg:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-44 w-full rounded-lg lg:col-span-2 xl:col-span-2" />
          <Skeleton className="h-44 w-full rounded-lg" />
          <Skeleton className="h-36 w-full rounded-lg" />
          <Skeleton className="h-36 w-full rounded-lg" />
          <Skeleton className="h-36 w-full rounded-lg" />
        </div>
      </div>
    </div>
  )
}
