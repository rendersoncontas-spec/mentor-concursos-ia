"use server"

import { getEffectiveUserId } from "@/application/admin/auth-guard"
import { getCycleOverviewData } from "@/application/study-plan/study-plan.service"
import type { CycleOverviewData } from "@/domain/study-plan/study-plan.types"
import { createClient } from "@/infrastructure/supabase/server"
import { logServerError, safeErrorMessage } from "@/lib/safe-error"

/**
 * Plano ativo (Planejamento) para o botão "Iniciar estudo" do topo.
 *
 * Somente leitura e no escopo da P0 (data-scope.ts): getCycleOverviewData
 * resolve o plano ativo DO CONCURSO ATIVO via fetchActivePlanInScope —
 * plano vinculado a outro concurso retorna null, igual à tela do
 * Planejamento. Erro de leitura volta em `error` (≠ "sem plano"), para o
 * topo não mandar o usuário criar um planejamento duplicado.
 */
export async function getHeaderPlanOverviewAction(): Promise<{
  data: CycleOverviewData | null
  error: string | null
}> {
  try {
    const supabase = await createClient()
    const userId = await getEffectiveUserId(supabase)
    if (!userId) return { data: null, error: "Usuário não autenticado." }
    const data = await getCycleOverviewData(supabase, userId)
    return { data, error: null }
  } catch (err) {
    logServerError("getHeaderPlanOverviewAction", err)
    return {
      data: null,
      error: safeErrorMessage(err, "Erro ao carregar o planejamento ativo."),
    }
  }
}
