import { CreditCard } from "lucide-react"

import { getMentorAIStateForSessionUser } from "@/application/mentor-llm/mentor-ai-availability"
import { SubscriptionView } from "@/features/subscription/components/subscription-view"
import { PageHeader } from "@/components/ui/page-header"

export const metadata = {
  title: "Assinatura & Planos",
  description: "Gerencie sua assinatura e plano no NomeIA.",
}

export default async function AssinaturaPage() {
  // Fase 3E: a tela só fala do Mentor IA a partir do estado real da IA
  // para esta conta — desligado, nada de "incluído no plano".
  const aiState = await getMentorAIStateForSessionUser()
  return (
    <div className="flex flex-col min-h-full">
      <PageHeader
        icon={CreditCard}
        title="Assinatura & Planos"
        description="Detalhes da sua conta e histórico de compras"
      />

      <div className="flex-1 page-container py-5">
        <SubscriptionView mentorAiAvailable={aiState.available} />
      </div>
    </div>
  )
}
