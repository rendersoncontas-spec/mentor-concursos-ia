import type { SupabaseClient } from "@supabase/supabase-js"
import { loadDisciplineIdentity } from "@/application/disciplines/discipline-identity.loader"
import { accuracyPercentage } from "@/application/study-analytics/metrics"
import { canonicalIdOf, EMPTY_DISCIPLINE_IDENTITY, identityDisplayName } from "@/domain/disciplines/discipline-identity"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"

export type AccuracyMetric = {
  id: string
  name: string
  totalAttempts: number
  correctAttempts: number
  accuracyPercent: number
}

export async function getAccuracyByDiscipline(
  supabase: SupabaseClient,
  userId: string,
  periodDays: number = 30
): Promise<AccuracyMetric[]> {
  const d = new Date()
  d.setDate(d.getDate() - periodDays)

  // Fase F.1: paginado (question_attempts pode passar de 1.000 linhas em 30
  // dias para quem resolve muitas questões; antes 1 requisição cortada em
  // 1.000). Mesmo formato { data, error } de antes.
  const { data, error } = await fetchAllRowsPaged<{
    correct: boolean
    questions:
      | { discipline_id: string; disciplines: { name: string } }
      | { discipline_id: string; disciplines: { name: string } }[]
      | null
  }>(
    (withCount) =>
      supabase
        .from("question_attempts")
        .select(`
      correct,
      questions!inner (
        discipline_id,
        disciplines ( name )
      )
    `, countOption(withCount))
        .eq("user_id", userId)
        .gte("answered_at", d.toISOString()),
    [{ column: "id", ascending: true }],
  )

  if (error || !data) return []

  // A1: alias e canônica são a mesma disciplina também aqui.
  const rawIds = data
    .map((attempt) => {
      const questions = Array.isArray(attempt.questions) ? attempt.questions[0] : attempt.questions
      return questions?.discipline_id
    })
    .filter((id): id is string => !!id)
  const identityResult = await loadDisciplineIdentity(supabase, userId, rawIds)
  const identity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data

  const map = new Map<string, { name: string, total: number, correct: number }>()

  data.forEach((attempt) => {
    const questions = Array.isArray(attempt.questions) ? attempt.questions[0] : attempt.questions
    if (!questions) return
    const disciplines = Array.isArray(questions.disciplines) ? questions.disciplines[0] : questions.disciplines
    const rawId = questions.discipline_id
    if (!rawId) return
    const disciplineId = canonicalIdOf(identity, rawId)
    const disciplineName = identityDisplayName(identity, disciplineId, disciplines?.name ?? disciplineId)

    const current = map.get(disciplineId) || { name: disciplineName, total: 0, correct: 0 }
    current.total += 1
    if (attempt.correct) current.correct += 1

    map.set(disciplineId, current)
  })

  const result: AccuracyMetric[] = []
  map.forEach((stats, id) => {
    result.push({
      id,
      name: stats.name,
      totalAttempts: stats.total,
      correctAttempts: stats.correct,
      accuracyPercent: accuracyPercentage(stats.correct, stats.total) ?? 0
    })
  })

  return result.sort((a, b) => b.accuracyPercent - a.accuracyPercent)
}
