import { Suspense } from "react"

import type { Metadata } from "next"

import { History } from "lucide-react"

import { getHistoryListAction } from "@/application/study-history/study-history.actions"
import { HistoryView } from "@/features/history/components/history-view"
import { PageHeader } from "@/components/ui/page-header"
import { logPagePerf, startPagePerf, timed } from "@/lib/perf/server-perf"

import HistoryLoading from "./loading"

export const metadata: Metadata = {
  title: "Histórico de Estudos",
  description: "Visualize todo o seu histórico de sessões de estudo no NomeIA.",
}

export const dynamic = "force-dynamic"

export default async function HistoryPage() {
  // Navegabilidade/velocidade (28/12/2026): o payload enxuto da lista sai
  // junto com a navegação (mesma action que a tela chamava). Em erro,
  // initialData nulo e a tela carrega sozinha, mostrando o erro como antes.
  startPagePerf()
  const result = await timed("historico.lista", () => getHistoryListAction(), (r) => r.data?.rows.length)
  logPagePerf("/dashboard/history")

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        icon={History}
        title="Histórico de Estudos"
        description="Sessões registradas, filtros e métricas"
      />

      <div className="flex-1 page-container py-5">
        {/* Suspense: a tela lê os filtros da URL (useSearchParams). */}
        <Suspense fallback={<HistoryLoading />}>
          <HistoryView initialData={result.error ? null : result.data} />
        </Suspense>
      </div>
    </div>
  )
}
