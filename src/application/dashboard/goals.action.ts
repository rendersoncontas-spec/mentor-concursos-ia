"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/infrastructure/supabase/server"
import { getEffectiveUserId } from "@/application/admin/auth-guard"
import { invalidateStatisticsCenterCache } from "@/application/study-analytics/statistics-center.action"
import { weeklyGoalsSchema, type WeeklyGoalsInput } from "./goals.schema"
import { parseDailyGoalAvailableMinutes } from "@/domain/dashboard/daily-goal"

export async function saveWeeklyGoalsAction(data: WeeklyGoalsInput) {
  try {
    const validatedData = weeklyGoalsSchema.parse(data)
    const supabase = await createClient()

    const effectiveUserId = await getEffectiveUserId(supabase, { action: "SAVE_WEEKLY_GOALS" })
    
    if (!effectiveUserId) {
      return { success: false, error: "Usuário não autenticado." }
    }

    // A2 frente 5: confere a linha afetada — perfil inexistente não é
    // "metas salvas" (antes o UPDATE sem match retornava sucesso).
    const { data: updated, error } = await supabase
      .from("profiles")
      .update({
        weekly_study_hours: validatedData.weekly_study_hours,
        weekly_questions_goal: validatedData.weekly_questions_goal,
        weekly_revisions_goal: validatedData.weekly_revisions_goal,
        weekly_study_days_goal: validatedData.weekly_study_days_goal,
        week_start_day: validatedData.week_start_day
      })
      .eq("id", effectiveUserId)
      .select("id")

    if (error || !updated || updated.length === 0) {
      console.error("Erro ao salvar metas semanais:", error)
      return { success: false, error: "Falha ao salvar metas." }
    }

    // Pós-escrita (cache/revalidate) falhando não vira erro duplicável:
    // as metas já estão gravadas, então é warning, não "tente de novo".
    try {
      await invalidateStatisticsCenterCache(effectiveUserId)
      revalidatePath("/dashboard")
      revalidatePath("/estatisticas")
    } catch (postErr) {
      console.warn("Metas salvas, mas a atualização das telas falhou:", postErr)
      return {
        success: true,
        warning: "Metas salvas, mas as telas podem demorar a atualizar.",
      }
    }
    return { success: true }
  } catch (err: unknown) {
    console.error("Erro na server action de metas:", err)
    return { success: false, error: "Dados inválidos ou erro interno." }
  }
}

/**
 * Meta do dia: persiste o tempo disponível configurado pelo aluno em
 * profiles.preferences.dailyGoalAvailableMinutes (jsonb já existente —
 * sem migração e sem apagar as outras preferências). Genérico: vale para
 * qualquer usuário/concurso; o dono é sempre o usuário efetivo.
 */
export async function saveDailyGoalAvailableMinutesAction(minutes: number) {
  try {
    const validated = parseDailyGoalAvailableMinutes(minutes)
    if (validated === null) {
      return { success: false, error: "Tempo inválido para a meta do dia." }
    }
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, {
      action: "SAVE_DAILY_GOAL_AVAILABLE_MINUTES",
    })
    if (!effectiveUserId) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const { data: profile, error: readError } = await supabase
      .from("profiles")
      .select("preferences")
      .eq("id", effectiveUserId)
      .maybeSingle()
    if (readError || !profile) {
      console.error("Erro ao ler preferências para a meta do dia:", readError)
      return { success: false, error: "Falha ao salvar seu tempo de hoje." }
    }

    const currentPreferences =
      profile.preferences && typeof profile.preferences === "object"
        ? (profile.preferences as Record<string, unknown>)
        : {}
    const { data: updated, error } = await supabase
      .from("profiles")
      .update({
        preferences: { ...currentPreferences, dailyGoalAvailableMinutes: validated },
      })
      .eq("id", effectiveUserId)
      .select("id")
    if (error || !updated || updated.length === 0) {
      console.error("Erro ao salvar tempo da meta do dia:", error)
      return { success: false, error: "Falha ao salvar seu tempo de hoje." }
    }

    try {
      revalidatePath("/dashboard")
    } catch (postErr) {
      console.warn("Tempo da meta do dia salvo, mas a tela pode demorar a atualizar:", postErr)
    }
    return { success: true }
  } catch (err: unknown) {
    console.error("Erro na server action da meta do dia:", err)
    return { success: false, error: "Dados inválidos ou erro interno." }
  }
}
