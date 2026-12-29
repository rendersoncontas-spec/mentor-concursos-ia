import { Medal } from "lucide-react"

import { getAchievementsAction } from "@/application/achievements/achievements.action"
import { PageHeader } from "@/components/ui/page-header"
import { ConquistasView } from "@/features/conquistas/components/conquistas-view"
import { logPagePerf, startPagePerf, timed } from "@/lib/perf/server-perf"

export const metadata = {
  title: "Minhas Conquistas",
  description: "Acompanhe suas conquistas, medalhas e marcos de estudo no NomeIA.",
}

export const dynamic = "force-dynamic"

export default async function ConquistasPage() {
  // Navegabilidade/velocidade (28/12/2026): os fatos saem junto com a
  // navegação (mesma action da tela). A resposta vai bruta: quem classifica
  // sucesso/falha e celebra desbloqueio é a própria tela, com a mesma regra
  // de antes — falha no servidor faz a tela recarregar e mostrar o erro.
  startPagePerf()
  const result = await timed("conquistas.fatos", () => getAchievementsAction())
  logPagePerf("/conquistas")

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        icon={Medal}
        title="Conquistas"
        description="Marcos de consistência, volume e desempenho da sua preparação"
      />
      <div className="flex-1 page-container py-5">
        <ConquistasView initialData={result} />
      </div>
    </div>
  )
}
