"use server"

import {
  type SubscriptionStatus,
  deriveSubscriptionStatus,
} from "@/application/subscription/subscription-status"
import { createClient } from "@/infrastructure/supabase/server"

export interface SubscriptionData {
  plan: string
  status: SubscriptionStatus
  adhesionDate: string | null
  paymentDate: string | null
  renewalDate: string | null
  nextPayment: string | null
  amount: string | null
  paymentMethod: string | null
  purchaseHistory: Array<{
    date: string
    provider: string
    plan: string
    period: string
    status: string
    paymentMethod: string
    recurring: string
    amount: string
  }>
}

export async function getSubscriptionDataAction(): Promise<{
  success: boolean
  data?: SubscriptionData
  error?: string
}> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const adhesionDate = user.created_at
      ? new Date(user.created_at).toLocaleDateString("pt-BR")
      : null

    // Não existe infraestrutura de pagamento/assinatura nesta versão.
    // Os dados abaixo refletem o estado real: todos os usuários estão no
    // plano gratuito e não existe histórico de compras. Plano/status saem
    // da fonte única (item 13 da P2) para nunca divergirem da tela: sem
    // registro pago real, não há ciclo, renovação nem próximo pagamento.
    const derived = deriveSubscriptionStatus({
      plan: "Gratuito",
      status: "gratuito",
      adhesionDate,
      renewalDate: null,
      nextPayment: null,
      amount: null,
      paymentMethod: null,
    })
    return {
      success: true,
      data: {
        plan: derived.planLabel,
        status: derived.status,
        adhesionDate,
        paymentDate: null,
        renewalDate: null,
        nextPayment: null,
        amount: derived.isFree ? "R$ 0,00" : null,
        paymentMethod: null,
        purchaseHistory: [],
      },
    }
  } catch (err: unknown) {
    console.error("Erro em getSubscriptionDataAction:", err)
    return { success: false, error: "Erro interno ao carregar assinatura." }
  }
}
