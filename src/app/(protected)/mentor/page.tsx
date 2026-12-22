import type { Metadata } from "next"

import { Compass } from "lucide-react"

import { getStudentMentorContextAction } from "@/application/mentor/student-context.action"
import { getMentorAIStateForSessionUser } from "@/application/mentor-llm/mentor-ai-availability"
import { EmptyState } from "@/components/ui/empty-state"
import { PageHeader } from "@/components/ui/page-header"
import { MentorAnalysisPanel } from "@/features/mentor/components/mentor-analysis-panel"
import { MentorChatPanel } from "@/features/mentor/components/mentor-chat-panel"
import { MentorOverview } from "@/features/mentor/components/mentor-overview"

export const metadata: Metadata = {
  title: "Mentor de estudos",
  description: "Visão determinística do seu momento de estudo no NomeIA.",
}

export const dynamic = "force-dynamic"

export default async function MentorPage() {
  // G2.15: aluno resolvido no servidor; nenhum parâmetro do cliente.
  // G2.17: piloto — análise/chat por IA só para alunos da allowlist (sessão
  // resolvida no servidor). Item 8 (P1): quando a IA não está configurada ou
  // não foi liberada, o chat mostra a mensagem genérica "IA não configurada"
  // em vez de sumir sem explicação. A3: nomes de variáveis que faltam são
  // diagnóstico interno, só para piloto/admin autenticado. Nenhum segredo,
  // modelo ou endpoint chega ao navegador; nenhuma chamada ao LLM no render.
  const [result, aiState] = await Promise.all([getStudentMentorContextAction(), getMentorAIStateForSessionUser()])

  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        icon={Compass}
        title="Mentor de estudos"
        description="Seu momento atual, a partir dos dados que você registrou"
        containerClassName="max-w-4xl"
      />
      <div className="flex-1 page-container py-5 max-w-4xl">
        <div className="space-y-5">
          {result.data ? (
            <MentorOverview
              context={result.data}
              analysisSlot={aiState.available ? <MentorAnalysisPanel quality={result.data.contextQuality.level} /> : undefined}
            />
          ) : (
            <section className="rounded-lg border bg-card">
              <EmptyState
                icon={Compass}
                title="Não foi possível montar sua visão agora."
                description={result.error ?? "Tente novamente em instantes."}
              />
            </section>
          )}
          <MentorChatPanel state={aiState} />
        </div>
      </div>
    </div>
  )
}
