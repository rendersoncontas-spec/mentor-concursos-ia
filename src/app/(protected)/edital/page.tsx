import Link from "next/link"

import { FileText, GraduationCap } from "lucide-react"

import {
  getEditalStudyStatsForUser,
  getEditalTopicsForUser,
} from "@/application/disciplines/disciplines.service"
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
    // Fase 3C: questões/sessões/último estudo vêm do histórico real
    // (mesma conta dos cartões de Disciplinas), não dos campos zerados
    // gravados no JSON dos tópicos. `null` = leitura falhou: a tela
    // mostra indisponível, nunca zero fingido.
    const studyStats = await getEditalStudyStatsForUser(
      supabase,
      user.id,
      data.disciplines,
      data.target?.id ?? null,
    )
    const editalData: DisciplineData[] = data.disciplines.map((disc) => ({
      id: disc.disciplineId,
      name: disc.name,
      color: disc.color,
      studyStats: studyStats?.[disc.disciplineId] ?? null,
      topics: disc.topics.map((topic) => ({
        ...topic,
        link: topic.link ?? null,
        studyStats: studyStats?.[disc.disciplineId]?.topics[topic.id] ?? null,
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
      studyStatsUnavailable: studyStats === null,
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
            studyStatsUnavailable={active.studyStatsUnavailable}
          />
        )}
      </div>
    </div>
  )
}
