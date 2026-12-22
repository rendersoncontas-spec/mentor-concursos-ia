/**
 * A1 (frente planos) — definições puras da lista de Planos.
 *
 * ESCOPO DO CONCURSO: cada plano pertence ao concurso gravado em
 * `study_plans.target_id`. Plano legado sem vínculo (`target_id` NULL)
 * continua valendo para o concurso ativo (não dá para saber a qual
 * concurso pertencia — mesma regra de `isPlanInActiveTargetScope`, em
 * data-scope.ts, já usada pelo Planejamento). Plano vinculado a OUTRO
 * concurso nunca é o plano vigente do concurso atual: a tela o mostra
 * identificado pelo nome do concurso dele, nunca como "plano atual".
 *
 * ADERÊNCIA (definição única desta tela): percentual da SEMANA CORRENTE.
 *
 *   aderência = minutos estudados na semana corrente
 *               ÷ carga semanal planejada do plano (soma dos blocos)
 *               × 100
 *
 * - Semana corrente: fuso America/Sao_Paulo, começando no primeiro dia
 *   preferido do aluno (`week_start_day`/preferências; padrão domingo) —
 *   a mesma semana de Estatísticas/Mentor.
 * - Realizado: todo o estudo registrado na semana (`study_history` com
 *   `duration_minutes > 0`), o mesmo realizado que Estatísticas usa no
 *   "% da meta semanal". A base da meta é que pode diferir: aqui é a
 *   carga do plano; em Estatísticas, a meta configurada no perfil quando
 *   existe. Por isso a tela escreve a base ("X estudadas nesta semana de
 *   Y planejadas no plano") em vez de só o percentual.
 * - SEM TETO: passar da carga planejada passa de 100% (ex.: 122%). Antes
 *   a aderência era acumulativa desde a criação do plano e travava em
 *   100% para sempre ("Plano 100% cumprido" ao lado de "122% da meta
 *   semanal", sem explicação). Acumulado desde a criação não é aderência
 *   semanal: um plano antigo ficava em 100% mesmo sem estudar na semana.
 * - Sem blocos planejados (carga 0) não há aderência: `null` ("—").
 */

import { isPlanInActiveTargetScope } from "@/application/study-analytics/data-scope"
import { getDayInSaoPaulo } from "@/lib/sao-paulo"
import { getSaoPauloWeekRange } from "@/lib/study-time-calculator"

export interface PlanTargetInfo {
  /** Concurso do plano (`study_plans.target_id`); `null` = legado sem vínculo. */
  targetId: string | null
  /** Nome do concurso do plano; `null` quando legado ou concurso removido. */
  targetExamName: string | null
  /** Rótulo exibível: nome do concurso ou "Sem vínculo (plano legado)". */
  targetLabel: string
  /** `true` se o plano pode ser o vigente do concurso ativo (legado vale). */
  belongsToActiveTarget: boolean
  /** `true` se o plano é de outro concurso que não o ativo. */
  isOtherTarget: boolean
}

export function resolvePlanTargetInfo(
  planTargetId: string | null | undefined,
  activeTargetId: string | null | undefined,
  targetNames: ReadonlyMap<string, string>,
): PlanTargetInfo {
  const targetId = planTargetId ?? null
  const targetExamName = targetId ? (targetNames.get(targetId) ?? null) : null
  return {
    targetId,
    targetExamName,
    targetLabel: targetExamName ?? (targetId ? "Concurso não encontrado" : "Sem vínculo (plano legado)"),
    belongsToActiveTarget: isPlanInActiveTargetScope(targetId, activeTargetId),
    isOtherTarget: Boolean(targetId && activeTargetId && targetId !== activeTargetId),
  }
}

/** Mesmo concurso (legado só agrupa com legado) — versões anteriores de um plano. */
export function isSamePlanTarget(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return (a ?? null) === (b ?? null)
}

export interface WeeklyPlanAdherence {
  /** Carga semanal planejada do plano (soma dos blocos), em minutos. */
  weeklyTargetMinutes: number
  /** Minutos estudados na semana corrente. */
  weeklyStudiedMinutes: number
  /** Realizado ÷ planejado × 100, sem teto; `null` sem carga planejada. */
  adherencePercentage: number | null
}

export function computeWeeklyPlanAdherence(input: {
  weeklyTargetMinutes: number
  history: readonly { started_at: string | null; duration_minutes: number | null }[]
  now?: Date
  weekStartDay?: number
}): WeeklyPlanAdherence {
  const weeklyTargetMinutes = Math.max(0, Math.round(input.weeklyTargetMinutes) || 0)
  const { mondayKey: weekStartKey, sundayKey: weekEndKey } = getSaoPauloWeekRange(
    input.now ?? new Date(),
    input.weekStartDay ?? 0,
  )
  let weeklyStudiedMinutes = 0
  for (const row of input.history) {
    const minutes = Number(row.duration_minutes) || 0
    if (minutes <= 0 || !row.started_at) continue
    const dayKey = getDayInSaoPaulo(row.started_at)
    if (dayKey && dayKey >= weekStartKey && dayKey <= weekEndKey) {
      weeklyStudiedMinutes += minutes
    }
  }
  return {
    weeklyTargetMinutes,
    weeklyStudiedMinutes,
    adherencePercentage:
      weeklyTargetMinutes > 0
        ? Math.round((weeklyStudiedMinutes / weeklyTargetMinutes) * 100)
        : null,
  }
}
