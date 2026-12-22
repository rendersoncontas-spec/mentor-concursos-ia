import { type SupabaseClient } from "@supabase/supabase-js"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"

import { disciplineColorHex } from "@/domain/disciplines/discipline-colors"
import { sessionQuestionTotals } from "@/application/study-analytics/data-scope"
import {
  computeTopicCoverage,
  parseMainStudySource,
  type EditalTopicItem,
  type TopicCoverage,
} from "@/application/edital/edital-topics"
import {
  type DisciplineStatus,
  type EditalDisciplineNode,
  type EditalTree,
  type Exam,
  type ExamDisciplineWithDetails,
  type UserDisciplineWithDetails,
} from "@/domain/disciplines/disciplines.types"

// Busca todos os concursos ativos para o Combobox do Onboarding
export async function getGlobalExams(supabase: SupabaseClient): Promise<Exam[]> {
  const { data, error } = await supabase.from("exams").select("*").eq("active", true).order("name")

  if (error) {
    console.error("Error fetching exams:", error)
    return []
  }

  return data as Exam[]
}

// Busca as disciplinas vinculadas a um concurso específico (via exam_disciplines)
export async function getExamDisciplines(
  supabase: SupabaseClient,
  examId: string,
): Promise<ExamDisciplineWithDetails[]> {
  const { data, error } = await supabase
    .from("exam_disciplines")
    .select(
      `
      id,
      exam_id,
      discipline_id,
      weight,
      display_order,
      active,
      created_at,
      disciplines ( id, name, area, created_at )
    `,
    )
    .eq("exam_id", examId)
    .eq("active", true)
    .order("display_order")

  if (error) {
    console.error("Error fetching exam disciplines:", error)
    return []
  }

  type RawRow = {
    id: string
    exam_id: string
    discipline_id: string
    weight: number
    display_order: number
    active: boolean
    created_at: string
    disciplines: {
      id: string
      name: string
      area: string | null
      color_hex: string | null
      created_at: string
    }
  }

  return (data as unknown as RawRow[]).map((row) => ({
    id: row.id,
    exam_id: row.exam_id,
    discipline_id: row.discipline_id,
    weight: row.weight,
    display_order: row.display_order,
    active: row.active,
    created_at: row.created_at,
    discipline: {
      id: row.disciplines.id,
      name: row.disciplines.name,
      area: row.disciplines.area,
      color_hex: row.disciplines.color_hex ?? null,
      created_at: row.disciplines.created_at,
    },
  }))
}

// Busca o progresso do aluno em suas disciplinas (com detalhes da disciplina)
export async function getUserDisciplines(
  supabase: SupabaseClient,
  userId: string,
  targetId?: string,
): Promise<UserDisciplineWithDetails[]> {
  // G1.1 (G-02): colunas pessoais podem ainda não existir (migration
  // pendente) — nesse caso o select completo falha e repetimos sem elas.
  const FULL_SELECT = `
      id,
      user_id,
      discipline_id,
      target_id,
      status,
      mastery_level,
      custom_name,
      custom_color_hex,
      created_at,
      disciplines ( id, name, area, created_at )
    `
  const LEGACY_SELECT = `
      id,
      user_id,
      discipline_id,
      target_id,
      status,
      mastery_level,
      created_at,
      disciplines ( id, name, area, created_at )
    `

  async function runQuery(columns: string) {
    let query = supabase.from("user_disciplines").select(columns).eq("user_id", userId)

    if (targetId) {
      query = query.eq("target_id", targetId)
    }

    return query.order("created_at")
  }

  let { data, error } = await runQuery(FULL_SELECT)
  if (error && /custom_name|custom_color_hex/.test(error.message)) {
    ;({ data, error } = await runQuery(LEGACY_SELECT))
  }

  if (error) {
    console.error("Error fetching user disciplines:", error)
    return []
  }

  type RawRow = {
    id: string
    user_id: string
    discipline_id: string
    target_id: string | null
    status: DisciplineStatus
    mastery_level: number
    custom_name: string | null
    custom_color_hex: string | null
    created_at: string
    disciplines: {
      id: string
      name: string
      area: string | null
      color_hex: string | null
      created_at: string
    }
  }

  return (data as unknown as RawRow[]).map((row) => ({
    id: row.id,
    user_id: row.user_id,
    discipline_id: row.discipline_id,
    target_id: row.target_id,
    status: row.status,
    mastery_level: row.mastery_level ?? 0,
    custom_name: row.custom_name ?? null,
    custom_color_hex: row.custom_color_hex ?? null,
    created_at: row.created_at,
    discipline: row.disciplines,
  }))
}

/**
 * G1.1 (G-02) — display efetivo de uma disciplina para o usuário:
 * preferência pessoal (`custom_*`) vence o catálogo global; NULL/"" volta
 * ao global. Centraliza a regra para todas as telas.
 */
export function resolveUserDisciplineDisplay(
  userDiscipline: { custom_name?: string | null; custom_color_hex?: string | null } | null | undefined,
  discipline: { name: string; color_hex?: string | null } | null | undefined,
): { name: string; colorHex: string | null } {
  const customName = (userDiscipline?.custom_name ?? "").trim()
  const customColor = (userDiscipline?.custom_color_hex ?? "").trim()
  return {
    name: customName !== "" ? customName : (discipline?.name ?? "Disciplina"),
    colorHex: customColor !== "" ? customColor : (discipline?.color_hex ?? null),
  }
}

// Seed automático de user_disciplines ao finalizar onboarding
export async function seedUserDisciplinesFromExam(
  supabase: SupabaseClient,
  userId: string,
  examId: string,
  targetId?: string,
): Promise<boolean> {
  // 1. Busca as disciplinas do edital
  const examDisciplines = await getExamDisciplines(supabase, examId)

  if (examDisciplines.length === 0) {
    return true // Não é um erro fatal — o aluno pode adicionar depois
  }

  // 2. Monta os registros para inserção em massa
  const userDisciplinesToInsert = examDisciplines.map((ed) => ({
    user_id: userId,
    target_id: targetId,
    discipline_id: ed.discipline_id,
    status: "NOT_STARTED" as DisciplineStatus,
    mastery_level: 0,
  }))

  // 3. Insere ignorando duplicatas (UNIQUE user_id + target_id + discipline_id)
  const { error } = await supabase.from("user_disciplines").upsert(userDisciplinesToInsert, {
    onConflict: "user_id,target_id,discipline_id",
    ignoreDuplicates: true,
  })

  if (error) {
    console.error("Error seeding user disciplines:", error)
    return false
  }

  return true
}

// Busca o edital completo de um concurso com assuntos aninhados por disciplina
export async function getExamEdital(
  supabase: SupabaseClient,
  examId: string,
): Promise<EditalTree | null> {
  // G1.8: as duas leituras só dependem de examId — em paralelo.
  const [{ data: exam, error: examError }, { data: mappings, error: mappingError }] = await Promise.all([
    supabase
      .from("exams")
      .select("*")
      .eq("id", examId)
      .single(),
    supabase
      .from("exam_subjects")
      .select(
        `
      weight,
      subjects ( id, name, slug ),
      disciplines ( id, name, area )
    `,
      )
      .eq("exam_id", examId),
  ])

  if (examError || !exam) {
    console.error("Error fetching exam:", examError)
    return null
  }

  if (mappingError || !mappings) {
    console.error("Error fetching exam mappings:", mappingError)
    return null
  }

  type ExamSubjectMapping = {
    weight: number
    subjects: { id: string; name: string; slug: string }
    disciplines: { id: string; name: string; area: string | null }
  }

  const disciplinesMap = new Map<string, EditalDisciplineNode>()

  const typedMappings = mappings as unknown as ExamSubjectMapping[]

  typedMappings.forEach((row) => {
    const discipline = row.disciplines
    const subject = row.subjects

    if (!discipline || !subject) return

    if (!disciplinesMap.has(discipline.id)) {
      disciplinesMap.set(discipline.id, {
        id: discipline.id,
        name: discipline.name,
        area: discipline.area,
        subjects: [],
      })
    }

    const disciplineNode = disciplinesMap.get(discipline.id)
    if (!disciplineNode) return

    disciplineNode.subjects.push({
      id: subject.id,
      name: subject.name,
      slug: subject.slug,
      weight: row.weight,
    })
  })

  const sortedDisciplines = Array.from(disciplinesMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  )
  sortedDisciplines.forEach((d) => {
    d.subjects.sort((a, b) => a.name.localeCompare(b.name))
  })

  return {
    exam: exam as Exam,
    disciplines: sortedDisciplines,
  }
}

export interface UserEditalDiscipline {
  /** Id do vínculo em user_disciplines. */
  id: string
  disciplineId: string
  name: string
  area: string | null
  color: string
  colorHex: string | null
  status: DisciplineStatus
  masteryLevel: number
  topics: EditalTopicItem[]
}

export interface UserEditalTopicsData {
  target: {
    id: string
    examId: string | null
    name: string
    role: string
    editalName: string
    observations: string
    meta: Record<string, unknown>
    sourceValid: boolean
  } | null
  disciplines: UserEditalDiscipline[]
  completedTopics: Record<string, boolean>
  coverage: TopicCoverage
}

/**
 * P0 (fonte única): tópicos + conclusão + cobertura do concurso ativo.
 *
 * Fontes combinadas de forma determinística:
 *  - `user_disciplines` do concurso ativo (disciplinas realmente cadastradas);
 *  - `main_study_source.customEdital` (tópicos criados/editados em Disciplinas
 *    ou no Edital — a MESMA entidade nas duas telas);
 *  - `exam_subjects` do edital importado (quando a disciplina ainda não tem
 *    tópicos próprios);
 *  - `edital_topic_progress` (conclusão por tópico, escopada ao target).
 *
 * Nunca usa `mastery_level` nem lista hardcoded: o progresso é a razão entre
 * tópicos concluídos e tópicos existentes.
 */
export async function getEditalTopicsForUser(
  supabase: SupabaseClient,
  userId: string,
): Promise<UserEditalTopicsData> {
  const { data: rawTarget } = await supabase
    .from("user_targets")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle()

  const parsedSource = parseMainStudySource(rawTarget?.main_study_source)
  const customEdital = parsedSource.customEdital

  const [userDisciplines, checked] = await Promise.all([
    getUserDisciplines(supabase, userId, rawTarget?.id),
    (async (): Promise<Record<string, boolean>> => {
      if (!rawTarget?.id) return {}
      try {
        const { data, error } = await supabase
          .from("edital_topic_progress")
          .select("topic_key, checked")
          .eq("user_id", userId)
          .eq("target_id", rawTarget.id)
        if (error || !Array.isArray(data)) return {}
        const map: Record<string, boolean> = {}
        for (const row of data as Array<{ topic_key?: unknown; checked?: unknown }>) {
          if (typeof row.topic_key === "string" && row.topic_key.trim() !== "") {
            map[row.topic_key] = row.checked === true
          }
        }
        return map
      } catch {
        // Tabela ainda não migrada ou indisponível: segue sem progresso
        // persistido (o cliente tem o fallback próprio de storage).
        return {}
      }
    })(),
  ])

  const examTopicsByDiscipline = new Map<string, EditalTopicItem[]>()
  if (rawTarget?.exam_id) {
    try {
      const edital = await getExamEdital(supabase, rawTarget.exam_id)
      for (const disc of edital?.disciplines ?? []) {
        examTopicsByDiscipline.set(
          disc.id,
          (disc.subjects ?? []).map((subject, index) => ({
            id: `subject-${subject.id}`,
            number: index + 1,
            title: subject.name,
            correct: 0,
            wrong: 0,
            questions: 0,
            accuracy: 0,
            lastStudy: null,
            studyCount: 0,
            link: null,
          })),
        )
      }
    } catch {
      // Edital importado indisponível: continua com tópicos próprios.
    }
  }

  const disciplines: UserEditalDiscipline[] = userDisciplines.map((ud, idx) => {
    const discId = ud.discipline_id || `disc-${idx}`
    const display = resolveUserDisciplineDisplay(ud, ud.discipline)
    const hasCustom = Object.prototype.hasOwnProperty.call(customEdital, discId)
    const topics = hasCustom
      ? customEdital[discId] ?? []
      : (examTopicsByDiscipline.get(discId) ?? [])
    return {
      id: ud.id,
      disciplineId: discId,
      name: display.name,
      area: ud.discipline?.area ?? null,
      color: disciplineColorHex(discId, display.colorHex),
      colorHex: display.colorHex,
      status: ud.status,
      masteryLevel: ud.mastery_level ?? 0,
      topics,
    }
  })

  const coverage = computeTopicCoverage(
    disciplines.map((d) => ({ id: d.disciplineId, name: d.name, topics: d.topics })),
    checked,
  )

  const meta = parsedSource.meta
  const target = rawTarget
    ? {
        id: rawTarget.id as string,
        examId: (rawTarget.exam_id as string | null) ?? null,
        name:
          (typeof meta["examName"] === "string" && meta["examName"].trim() !== ""
            ? meta["examName"]
            : rawTarget.target_exam) || "Concurso Alvo",
        role:
          (typeof meta["role"] === "string" && meta["role"].trim() !== "" ? meta["role"] : rawTarget.target_role) ||
          "Concurseiro",
        editalName: typeof meta["banca"] === "string" && meta["banca"].trim() !== "" ? meta["banca"] : "Edital Próprio",
        observations: rawTarget.observations || "Sem informações extras",
        meta,
        sourceValid: parsedSource.valid,
      }
    : null

  return {
    target,
    disciplines,
    completedTopics: checked,
    coverage,
  }
}

export interface DisciplinesPageData {
  target: {
    id: string | null
    name: string
    editalName: string
    role: string
    observations: string
  }
  totalStats: {
    studyTimeFormatted: string
    totalQuestions: number
    accuracyPercentage: number
    disciplinesCount: number
    topicsTotal: number
    topicsConcluded: number
  }
  disciplines: {
    id: string
    disciplineId: string
    name: string
    topicsStudied: number
    topicsTotal: number
    topics: { id: string; title: string }[]
    questionsSolved: number
    accuracy: number | null
    totalMinutes: number
    color: string
    colorHex: string | null
    status: DisciplineStatus
    area: string | null
  }[]
}

/**
 * Tópicos estudados de uma disciplina = total de tópicos do edital × domínio
 * (mastery_level 0-100). Regra única, usada pela página Disciplinas e pela
 * cobertura do edital das Conquistas (Fase H).
 */
export function topicsStudiedFromMastery(topicsTotal: number, masteryLevel: number | null | undefined): number {
  return topicsTotal > 0 ? Math.round((topicsTotal * (masteryLevel ?? 0)) / 100) : 0
}

/**
 * Fase H — cobertura do edital ativo com a MESMA regra da página Disciplinas
 * (tópicos do edital × domínio de cada disciplina). `topicsTotal = 0` quando
 * não há edital com tópicos cadastrados: aí não existe cobertura a medir.
 */
export async function getEditalTopicCoverage(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ topicsTotal: number; topicsStudied: number }> {
  const data = await getEditalTopicsForUser(supabase, userId)
  return { topicsTotal: data.coverage.topicsTotal, topicsStudied: data.coverage.topicsCompleted }
}

export async function getDisciplinesPageData(
  supabase: SupabaseClient,
  userId: string,
): Promise<DisciplinesPageData> {
  const editalData = await getEditalTopicsForUser(supabase, userId)
  const rawTarget = editalData.target
  const exam_name = rawTarget?.name || "Concurso Alvo"
  const editalName = rawTarget?.editalName || "Edital Próprio"
  const role = rawTarget?.role || "Concurseiro"
  const userDisciplines = editalData.disciplines
  const coverageByDiscipline = new Map(
    editalData.coverage.byDiscipline.map((c) => [c.disciplineId, c]),
  )
  const topicsByDiscipline = new Map(
    userDisciplines.map((d) => [d.disciplineId, d.topics]),
  )

  // Fase F.1: leituras paginadas (antes: 1 requisição cada, cortada em 1.000
  // linhas pelo PostgREST — o histórico do usuário principal já passa de
  // 2.700 sessões, então minutos e totais por disciplina saíam subcontados).
  // Erro → lista vazia, como antes (nunca um conjunto parcial).
  const [questionAttemptsResult, studyHistoryResult] = await Promise.all([
    fetchAllRowsPaged<{
      id: string
      correct: boolean
      questions?: { discipline_id?: string } | Array<{ discipline_id?: string }>
    }>(
      (withCount) =>
        supabase
          .from("question_attempts")
          .select("id, correct, questions!inner ( discipline_id )", countOption(withCount))
          .eq("user_id", userId),
      [{ column: "id", ascending: true }],
    ).then(({ data, error }) => ({ data: error ? [] : data })),
    fetchAllRowsPaged<{
      id: string
      discipline_id: string | null
      duration_minutes: number | null
      completed: boolean | null
      metadata: Record<string, unknown> | null
    }>(
      (withCount) =>
        supabase
          .from("study_history")
          .select("id, discipline_id, duration_minutes, completed, metadata", countOption(withCount))
          .eq("user_id", userId),
      [{ column: "id", ascending: true }],
    ).then(({ data, error }) => ({ data: error ? [] : data })),
  ])

  const attempts = (questionAttemptsResult?.data || []).map(
    (a: {
      id: string
      correct: boolean
      questions?: { discipline_id?: string } | Array<{ discipline_id?: string }>
    }) => ({
      id: a.id,
      correct: a.correct,
      discipline_id:
        (Array.isArray(a.questions) ? a.questions[0]?.discipline_id : a.questions?.discipline_id) ??
        null,
    }),
  )
  const history = studyHistoryResult?.data || []

  let grandTotalMinutes = 0
  let grandTotalQuestions = 0
  let grandTotalCorrect = 0
  let grandTotalTopics = 0
  let grandTotalTopicsStudied = 0

  const disciplineCards = userDisciplines.map((ud) => {
    const discId = ud.disciplineId
    const discName = ud.name

    const discAttempts = attempts.filter((a) => a.discipline_id === discId)
    let correctCount = discAttempts.filter((a) => a.correct).length
    let totalCount = discAttempts.length

    // P0-1: tempo do card usa a mesma regra do total do Dashboard
    // (sessões com duration_minutes > 0, concluídas ou não).
    const discHistory = history.filter((h) => h.discipline_id === discId)
    discHistory.forEach((h) => {
      const totals = sessionQuestionTotals(h.metadata)
      totalCount += totals.answered
      correctCount += totals.correct
    })

    const totalMinutes = discHistory.reduce(
      (acc, h) => acc + Math.max(0, Number(h.duration_minutes) || 0),
      0,
    )

    // P0: tópicos e conclusão vêm da fonte única (customEdital/edital importado
    // + edital_topic_progress), nunca de mastery_level.
    const topics = topicsByDiscipline.get(discId) ?? []
    const topicsTotal = coverageByDiscipline.get(discId)?.topicsTotal ?? topics.length
    const topicsStudied = coverageByDiscipline.get(discId)?.topicsCompleted ?? 0

    grandTotalTopics += topicsTotal
    grandTotalTopicsStudied += topicsStudied

    return {
      id: ud.id,
      disciplineId: discId,
      name: discName,
      topicsStudied,
      topicsTotal,
      topics: topics.map((t) => ({ id: t.id, title: t.title })),
      questionsSolved: totalCount,
      accuracy: totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : null,
      totalMinutes,
      color: ud.color,
      colorHex: ud.colorHex,
      status: ud.status,
      area: ud.area || null,
    }
  })

  // P0-1: os totais do topo são do USUÁRIO (mesmo escopo de Dashboard,
  // Histórico e Estatísticas), não só das disciplinas do concurso ativo:
  // sessões sem disciplina ou de outro concurso também contam no total.
  // Os cards continuam escopados por disciplina do concurso ativo.
  grandTotalMinutes = history.reduce(
    (acc, h) => acc + Math.max(0, Number(h.duration_minutes) || 0),
    0,
  )
  grandTotalQuestions = attempts.length
  grandTotalCorrect = attempts.filter((a) => a.correct).length
  for (const h of history) {
    const totals = sessionQuestionTotals(h.metadata)
    grandTotalQuestions += totals.answered
    grandTotalCorrect += totals.correct
  }

  const totalH = Math.floor(grandTotalMinutes / 60)
  const totalM = grandTotalMinutes % 60
  const studyTimeFormatted =
    grandTotalMinutes > 0 ? `${totalH}h${totalM.toString().padStart(2, "0")}min` : "0h00min"
  const accuracyPercentage =
    grandTotalQuestions > 0 ? Math.round((grandTotalCorrect / grandTotalQuestions) * 100) : 0

  return {
    target: {
      id: rawTarget?.id || null,
      name: exam_name,
      editalName: editalName,
      role: role,
      observations: rawTarget?.observations || "Sem informações extras",
    },
    totalStats: {
      studyTimeFormatted,
      totalQuestions: grandTotalQuestions,
      accuracyPercentage,
      disciplinesCount: userDisciplines.length,
      topicsTotal: grandTotalTopics,
      topicsConcluded: grandTotalTopicsStudied,
    },
    disciplines: disciplineCards,
  }
}
