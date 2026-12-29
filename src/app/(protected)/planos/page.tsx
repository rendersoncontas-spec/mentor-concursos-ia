import Link from "next/link"

import { CalendarRange, Plus } from "lucide-react"

import { listPlansAction } from "@/application/study-plan/list-plans.action"
import { PlanosView } from "@/features/planos/components/planos-view"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { logPagePerf, startPagePerf, timed } from "@/lib/perf/server-perf"

export const metadata = {
  title: "Planos de Estudo",
  description: "Gerencie seu plano de concurso e matérias no NomeIA.",
}

export const dynamic = "force-dynamic"

export default async function PlanosPage() {
  // Navegabilidade/velocidade (28/12/2026): a lista sai junto com a
  // navegação (mesma action da tela). Em erro, initialData nulo e a tela
  // carrega sozinha, mostrando o erro como antes.
  startPagePerf()
  const result = await timed("planos.lista", () => listPlansAction(), (r) => r.data?.length)
  logPagePerf("/planos")

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        icon={CalendarRange}
        title="Planos de Estudo"
        description="Escolha qual plano seguir e acompanhe a carga de cada um"
        actions={
          <Button asChild size="sm">
            <Link href="/planejamento?criar=1">
              <Plus aria-hidden className="h-4 w-4" />
              Criar plano
            </Link>
          </Button>
        }
      />

      <div className="flex-1 page-container py-5">
        <PlanosView initialData={result.data ?? null} />
      </div>
    </div>
  )
}
