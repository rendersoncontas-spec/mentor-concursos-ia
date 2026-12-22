import Link from "next/link"

import { FileText, GraduationCap } from "lucide-react"

import { getEditalTopicsForUser } from "@/application/disciplines/disciplines.service"
import {
  type DisciplineData,
  EditalAccordion,
  type TopicItem,
} from "@/features/edital/components/edital-accordion"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { PageHeader } from "@/components/ui/page-header"
import { EditalImporter } from "@/features/edital-importer/components/edital-importer"
import { getEffectiveSessionUser } from "@/application/admin/auth-guard"
import { createClient } from "@/infrastructure/supabase/server"

export const metadata = {
  title: "Edital Verticalizado",
  description: "Visualize e acompanhe seu progresso em cada tópico do edital no NomeIA.",
}

async function getActiveConcursoData() {
  try {
    const supabase = await createClient()
    const user = await getEffectiveSessionUser(supabase)
    if (!user) return null

    const data = await getEditalTopicsForUser(supabase, user.id)
    const editalData: DisciplineData[] = data.disciplines.map((disc) => ({
      id: disc.disciplineId,
      name: disc.name,
      color: disc.color,
      topics: disc.topics.map((topic) => ({
        ...topic,
        link: topic.link ?? null,
      })) as TopicItem[],
    }))

    if (!data.target && editalData.length === 0) return null

    return {
      id: data.target?.id,
      name: data.target?.name || "Concurso Alvo",
      role: data.target?.role || null,
      disciplines: editalData.length > 0 ? editalData : undefined,
      // Mesma leitura de progresso que alimenta a cobertura do Dashboard e
      // do Mentor (getEditalTopicsForUser): a tela já nasce com a marcação
      // certa, sem depender de uma segunda leitura no cliente.
      completedTopics: data.completedTopics,
    }
  } catch {
    return null
  }
}

export default async function EditalPage() {
  const active = await getActiveConcursoData()

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        icon={FileText}
        title="Edital verticalizado"
        description={
          active ? (
            <>
              <span className="font-medium text-foreground">{active.name}</span>
              {active.role && <span> · {active.role}</span>}
            </>
          ) : (
            "Progresso por disciplina e tópico"
          )
        }
        actions={
          <>
            {!active && (
              <Button asChild variant="outline" size="sm">
                <Link href="/concursos">
                  <GraduationCap aria-hidden className="h-3.5 w-3.5" />
                  Adicionar concurso
                </Link>
              </Button>
            )}
            {active?.id && <EditalImporter targetId={active.id} />}
          </>
        }
      />

      <div className="flex-1 page-container py-5">
        {!active || !active.disciplines || active.disciplines.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState
              icon={FileText}
              title="Nenhuma disciplina cadastrada"
              description="Adicione disciplinas ou crie um planejamento para visualizar o edital verticalizado."
              action={
                <Button asChild size="sm">
                  <Link href="/planejamento">Criar planejamento</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <EditalAccordion
            initialDisciplines={active.disciplines}
            initialCompletedTopics={active.completedTopics}
            activeTargetName={active.name}
            activeTargetId={active.id ?? undefined}
          />
        )}
      </div>
    </div>
  )
}
