import type { Metadata } from "next"

import { Trophy } from "lucide-react"

import {
  getGlobalRankingAction,
  getRankingPersonalContextAction,
} from "@/application/study-analytics/study-analytics.actions"
import { PageHeader } from "@/components/ui/page-header"
import {
  RankingView,
  type GlobalRankingData,
  type RankingInitialData,
} from "@/features/ranking/components/ranking-view"
import { logPagePerf, startPagePerf, timed } from "@/lib/perf/server-perf"

export const metadata: Metadata = {
  title: "Ranking",
  description: "Compare seu desempenho e evolução com os estudantes no NomeIA.",
}

export const dynamic = "force-dynamic"

export default async function RankingPage() {
  // Navegabilidade/velocidade (28/12/2026): as três leituras da primeira
  // carga (semana atual, semana anterior p/ comparativo e contexto
  // pessoal) saem junto com a navegação, em paralelo — mesmas actions que
  // a tela chamava no navegador. Se a principal falhar, initialData vai
  // nulo e a tela carrega sozinha (e mostra o erro) como antes.
  startPagePerf()
  const [current, previous, personal] = await Promise.all([
    timed("ranking.semana", () => getGlobalRankingAction("this_week")),
    timed("ranking.semana-anterior", () => getGlobalRankingAction("last_week")),
    timed("ranking.pessoal", () => getRankingPersonalContextAction()),
  ])
  logPagePerf("/ranking")
  const initialData: RankingInitialData | null = current.data
    ? {
        data: current.data as GlobalRankingData,
        prevWeekData: (previous.data as GlobalRankingData | null) ?? null,
        personal: personal.data ?? null,
      }
    : null

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        icon={Trophy}
        title="Ranking"
        description="Compare sua evolução com a de outros estudantes no mesmo período"
      />
      <div className="flex-1 page-container py-5">
        <RankingView initialData={initialData} />
      </div>
    </div>
  )
}
