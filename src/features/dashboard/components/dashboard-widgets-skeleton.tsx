import { Skeleton } from "@/components/ui/skeleton"

// Fase F.3 (performance) — esqueleto usado SÓ pela área de widgets do
// Dashboard (hero "Foco de hoje" + grade), dentro do <Suspense> que envolve
// os 4 loaders mais lentos (ciclo ativo, estudos de 14 dias, totais do mês e
// estatísticas do mês). O cabeçalho (saudação, data, botão "Adicionar
// estudo") não depende mais desses 4 loaders e aparece antes deste esqueleto.
// Mesma composição visual do bloco equivalente em `loading.tsx` (que continua
// cobrindo a navegação inicial para a rota, antes do cabeçalho existir) —
// na segunda passada as alturas daqui baixaram (h-40/h-32); o `loading.tsx`
// fica para sincronizar na integração, fora desta frente.
export function DashboardWidgetsSkeleton() {
  return (
    <div className="space-y-3.5" role="status" aria-label="Carregando widgets do painel">
      <div className="space-y-1.5">
        <Skeleton className="h-4 w-28" />
        {/* Meta do dia compacta no topo do Foco de hoje. */}
        <Skeleton className="h-28 w-full rounded-lg" />
        <Skeleton className="h-32 w-full rounded-lg" />
      </div>

      <div className="space-y-1.5">
        <Skeleton className="h-4 w-24" />
        {/* Grade única com col-span real (22/12/2026): itens planos na
            ordem de leitura, com um M (2 colunas) para espelhar a grade
            real — sem pilhas de coluna do round-robin antigo. Segunda
            passada (24/12/2026, frente A): alturas acompanham os cartões
            compactos (h-40/h-32, antes h-44/h-36) e o título h-4 espelha
            o leading-4 (16px) dos títulos de seção; space-y e gap-2.5
            seguem iguais aos da grade real. */}
        <div className="grid grid-cols-1 items-stretch gap-2.5 lg:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-40 w-full rounded-lg lg:col-span-2 xl:col-span-2" />
          <Skeleton className="h-40 w-full rounded-lg" />
          <Skeleton className="h-32 w-full rounded-lg" />
          <Skeleton className="h-32 w-full rounded-lg" />
          <Skeleton className="h-32 w-full rounded-lg" />
        </div>
      </div>
    </div>
  )
}
