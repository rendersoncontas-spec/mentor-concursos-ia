"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/infrastructure/supabase/server"
import { getEffectiveUserId } from "@/application/admin/auth-guard"
import { invalidateStatisticsCenterCache } from "@/application/study-analytics/statistics-center.action"
import { getDayInSaoPaulo, daysBetweenSaoPauloDateKeys } from "@/lib/sao-paulo"

export interface UserTargetSummary {
  id: string
  target_exam: string
  target_role: string
  is_active: boolean
  exam_name?: string | null
  exam_date?: string | null
  exam_time?: string | null
  exam_location?: string | null
  icon?: string | null
  daysRemaining?: number | null
  editalProgress?: number
}

export async function getUserTargetsAction(): Promise<{ success: boolean; targets?: UserTargetSummary[]; error?: string }> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)

    if (!effectiveUserId) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const { data: rawTargets, error: targetsError } = await supabase
      .from("user_targets")
      .select("*")
      .eq("user_id", effectiveUserId)
      .order("is_active", { ascending: false })
      .order("created_at", { ascending: false })

    if (targetsError) {
      console.error("Erro ao buscar alvos do usuário:", targetsError)
      return { success: false, error: "Erro ao buscar lista de concursos." }
    }

    // Calcular progresso do edital por concurso a partir do status real das disciplinas
    let disciplinesByTarget: Record<string, { total: number; completed: number }> = {}
    try {
      const { data: udRows } = await supabase
        .from("user_disciplines")
        .select("id, target_id, status")
        .eq("user_id", effectiveUserId)

      if (udRows) {
        udRows.forEach((r: { target_id?: string | null; status?: string }) => {
          const tid = r.target_id ?? ""
          if (!tid) return
          const bucket = disciplinesByTarget[tid] ?? { total: 0, completed: 0 }
          bucket.total += 1
          if (r.status === "COMPLETED") bucket.completed += 1
          disciplinesByTarget[tid] = bucket
        })
      }
    } catch {
      disciplinesByTarget = {}
    }

    // Fase 5 da auditoria (timezone — contagem regressiva de prova): ver
    // comentário equivalente em concurso.action.ts. `todayKey` substitui o
    // antigo `today` (meia-noite no fuso do servidor) por uma chave de
    // calendário calculada em São Paulo.
    const todayKey = getDayInSaoPaulo(new Date())

    const targets: UserTargetSummary[] = (rawTargets || []).map((t) => {
      let exam_date = t.exam_date || null
      let exam_time = t.exam_time || null
      let exam_location = t.exam_location || null
      let exam_name = t.exam_name || t.target_exam || "Concurso Alvo"
      let icon: string | null = null

      if (t.main_study_source) {
        try {
          if (t.main_study_source.startsWith("{") && t.main_study_source.endsWith("}")) {
            const meta = JSON.parse(t.main_study_source)
            if (meta.examDate) exam_date = meta.examDate
            if (meta.examTime) exam_time = meta.examTime
            if (meta.examLocation) exam_location = meta.examLocation
            if (meta.examName) exam_name = meta.examName
            if (meta.icon) icon = meta.icon
          }
        } catch {
          // Ignorar se não for JSON válido
        }
      }

      let daysRemaining: number | null = null
      if (exam_date) {
        daysRemaining = daysBetweenSaoPauloDateKeys(todayKey, exam_date)
      }

      const disc = disciplinesByTarget[t.id] ?? { total: 0, completed: 0 }
      const targetProgress = disc.total > 0 ? Math.round((disc.completed / disc.total) * 100) : 0

      return {
        id: t.id,
        target_exam: t.target_exam || "Concurso Alvo",
        target_role: t.target_role || "Concurseiro",
        is_active: Boolean(t.is_active),
        exam_name,
        exam_date,
        exam_time,
        exam_location,
        icon,
        daysRemaining,
        editalProgress: targetProgress,
      }
    })

    return { success: true, targets }
  } catch (err) {
    console.error("getUserTargetsAction error:", err)
    return { success: false, error: "Erro interno ao carregar concursos." }
  }
}

export async function switchActiveTargetAction(targetId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "SWITCH_ACTIVE_TARGET", resource: targetId })

    if (!effectiveUserId) {
      return { success: false, error: "Usuário não autenticado." }
    }

    if (!targetId) {
      return { success: false, error: "ID do concurso não fornecido." }
    }

    // 1. Desativar todos os alvos do usuário
    const { error: deactivateError } = await supabase
      .from("user_targets")
      .update({ is_active: false })
      .eq("user_id", effectiveUserId)

    if (deactivateError) {
      console.error("Erro ao desativar alvos:", deactivateError)
      return { success: false, error: "Falha ao desativar concursos anteriores." }
    }

    // 2. Ativar o alvo selecionado
    const { error: activateError } = await supabase
      .from("user_targets")
      .update({ is_active: true })
      .eq("id", targetId)
      .eq("user_id", effectiveUserId)

    if (activateError) {
      console.error("Erro ao ativar novo alvo:", activateError)
      return { success: false, error: "Falha ao ativar o concurso selecionado." }
    }

    // A1 (fechamento): o payload de Estatísticas/Mentor é do concurso
    // ativo (disciplinas, edital e plano dele) e fica em cache em memória
    // por 5 min — revalidatePath não limpa esse Map. Invalidar aqui (a
    // chave já é usuário+concurso) garante que a troca nunca sirva o
    // payload do concurso anterior.
    await invalidateStatisticsCenterCache(effectiveUserId)
    // Revalidar todas as páginas dependentes do concurso ativo
    revalidatePath("/dashboard")
    revalidatePath("/planejamento")
    revalidatePath("/edital")
    // Fase G.1: saíram "/ciclo", "/analytics", "/revisoes" e "/questoes" —
    // nenhuma dessas rotas existe no app (os nomes reais são /ciclos,
    // /estatisticas e /dashboard/reviews; não há tela de questões), então as
    // chamadas não revalidavam nada. Passar a revalidar as rotas reais aqui
    // mudaria o comportamento da troca de concurso: ficou para decisão
    // (registrado no relatório da Fase G.1).

    return { success: true }
  } catch (err) {
    console.error("switchActiveTargetAction error:", err)
    return { success: false, error: "Erro interno ao trocar de concurso." }
  }
}
