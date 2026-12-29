import { Suspense } from "react"

import { getSimuladoRecordsAction } from "@/application/simulados/simulado-records.actions"
import { EMPTY_DISCIPLINE_IDENTITY } from "@/domain/disciplines/discipline-identity"
import {
  SimuladosView,
  type SimuladosInitialData,
} from "@/features/simulados/components/simulados-view"
import { logPagePerf, startPagePerf, timed } from "@/lib/perf/server-perf"

import SimuladosLoading from "./loading"

export const metadata = {
  title: "Simulados",
  description: "Acompanhe e registre seu desempenho em simulados no NomeIA.",
}

export const dynamic = "force-dynamic"

export default async function SimuladosPage() {
  // Navegabilidade/velocidade (28/12/2026): registros + identidade saem
  // junto com a navegação (mesma action da tela). Em erro, initialData
  // nulo e a tela carrega sozinha, mostrando o erro como antes.
  startPagePerf()
  const result = await timed("simulados.registros", () => getSimuladoRecordsAction(), (r) => r.data?.length)
  logPagePerf("/simulados")
  const initialData: SimuladosInitialData | null =
    result.data && !result.error
      ? { records: result.data, identity: result.identity ?? EMPTY_DISCIPLINE_IDENTITY }
      : null

  // O cabeçalho fixo (com a ação "Registrar simulado") é renderizado pela view.
  return (
    <div className="flex flex-col min-h-full">
      {/* Suspense: a tela lê os filtros da URL (useSearchParams). */}
      <Suspense fallback={<SimuladosLoading />}>
        <SimuladosView initialData={initialData} />
      </Suspense>
    </div>
  )
}
