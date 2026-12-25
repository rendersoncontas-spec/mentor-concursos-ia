import { type SupabaseClient } from "@supabase/supabase-js"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"

import { disciplineColorHex } from "@/domain/disciplines/discipline-colors"
import { isDisciplineLinkInScope } from "@/domain/disciplines/discipline-naming"
import { loadDisciplineIdentity } from "@/application/disciplines/discipline-identity.loader"
import {
  combineQuestionTotals,
  groupByCanonicalDiscipline,
  sumSessionMinutes,
} from "@/application/study-analytics/metrics"
import {
  canonicalIdOf,
  EMPTY_DISCIPLINE_IDENTITY,
  identityDisplayName,
} from "@/domain/disciplines/discipline-identity"
import {
  computeTopicCoverage,
  parseMainStudySource,
  type EditalTopicItem,
  type TopicCoverage,
} from "@/application/edital/edital-topics"
import {
  aggregateEditalStudyStats,
  type EditalDisciplineStudyStats,
} from "@/application/edital/edital-study-stats"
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
 *
 * A2: com `scope` informado, a preferência só vale se o vínculo for DO
 * concurso ativo (`target_id` igual; legado sem `target_id` só sem
 * concurso ativo — ver discipline-naming). Fora do escopo vale o global:
 * nome/cor de outro concurso nunca vazam para esta leitura.
 */
export function resolveUserDisciplineDisplay(
  userDiscipline:
    | { custom_name?: string | null; custom_color_hex?: string | null; target_id?: string | null }
    | null
    | undefined,
  discipline: { name: string; color_hex?: string | null } | null | undefined,
  scope?: { activeTargetId: string | null },
): { name: string; colorHex: string | null } {
  const inScope =
    scope === undefined || isDisciplineLinkInScope(userDiscipline?.target_id, scope.activeTargetId)
  const customName = inScope ? (userDiscipline?.custom_name ?? "").trim() : ""
  const customColor = inScope ? (userDiscipline?.custom_color_hex ?? "").trim() : ""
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
  /** Nome pessoal DO VÍNCULO deste concurso (A2); null = vale o global. */
  customName?: string | null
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
    // A2: nome/cor só do vínculo do concurso ativo (legado sem target_id
    // só vale sem concurso ativo); outro concurso não vaza para cá.
    const display = resolveUserDisciplineDisplay(ud, ud.discipline, {
      activeTargetId: rawTarget?.id ?? null,
    })
    const scopedCustomName = isDisciplineLinkInScope(ud.target_id, rawTarget?.id ?? null)
      ? (ud.custom_name ?? "").trim() || null
      : null
    const hasCustom = Object.prototype.hasOwnProperty.call(customEdital, discId)
    const topics = hasCustom
      ? customEdital[discId] ?? []
      : (examTopicsByDiscipline.get(discId) ?? [])
    return {
      id: ud.id,
      disciplineId: discId,
      name: display.name,
      customName: scopedCustomName,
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
    /** Null sem questões (sem base) — "—", nunca 0%. */
    accuracyPercentage: number | null
    disciplinesCount: number
    topicsTotal: number
    topicsConcluded: number
  }
  disciplines: {
    id: string
    disciplineId: string
    /** Linha do vínculo exibido (alias quando só ele está no concurso). */
    linkDisciplineId?: string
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

  // A1: alias e canônica são a mesma disciplina também aqui (antes o
  // histórico gravado no alias sumia do cartão da canônica, e os dois
  // vínculos viravam dois cartões). Falha na identidade não derruba a
  // página: cada id vira a própria identidade, como no Dashboard.
  // A2: custom_name da identidade só do vínculo do concurso ativo (ou do
  // legado sem target_id, sem concurso ativo) — renomear em outro
  // concurso não muda o cartão daqui. Histórico continua global (A1).
  const identityResult = await loadDisciplineIdentity(
    supabase,
    userId,
    [
      ...userDisciplines.map((ud) => ud.disciplineId),
      ...attempts.map((a) => a.discipline_id).filter((id): id is string => !!id),
      ...history.map((h) => h.discipline_id).filter((id): id is string => !!id),
    ],
    { targetId: rawTarget?.id ?? null },
  )
  if (identityResult.error) {
    console.error("[DISCIPLINAS] Identidade indisponível:", identityResult.error)
  }
  const identity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data
  const attemptsByDiscipline = groupByCanonicalDiscipline(
    attempts.map((a) => ({ ...a, disciplineId: a.discipline_id })),
    identity,
  )
  const historyByDiscipline = groupByCanonicalDiscipline(
    history.map((h) => ({ ...h, disciplineId: h.discipline_id })),
    identity,
  )

  // Um cartão por identidade: vínculo da canônica manda (status/cor/nome);
  // tópicos dos vínculos fundidos entram uma vez (união por id), porque o
  // progresso de tópicos continua sendo o do concurso ativo (P0).
  const cardsByRoot = new Map<string, typeof userDisciplines>()
  for (const ud of userDisciplines) {
    const root = canonicalIdOf(identity, ud.disciplineId)
    const list = cardsByRoot.get(root)
    if (list) list.push(ud)
    else cardsByRoot.set(root, [ud])
  }

  let grandTotalTopics = 0
  let grandTotalTopicsStudied = 0

  const disciplineCards = [...cardsByRoot.entries()].flatMap(([discId, members]) => {
    const ud = members.find((m) => m.disciplineId === discId) ?? members[0]
    if (!ud) return []
    const discAttempts = attemptsByDiscipline.get(discId) ?? []
    // P0-1/A1: histórico global da disciplina, concluída ou não; tempo e
    // questões pela conta única (metrics.ts).
    const discHistory = historyByDiscipline.get(discId) ?? []
    const totals = combineQuestionTotals(
      discAttempts,
      discHistory.map((h) => h.metadata),
    )
    const totalMinutes = sumSessionMinutes(discHistory)

    const topicsById = new Map<string, { id: string; title: string }>()
    let topicsStudied = 0
    for (const member of members) {
      for (const topic of topicsByDiscipline.get(member.disciplineId) ?? []) {
        if (!topicsById.has(topic.id)) topicsById.set(topic.id, { id: topic.id, title: topic.title })
      }
      topicsStudied += coverageByDiscipline.get(member.disciplineId)?.topicsCompleted ?? 0
    }
    const topics = [...topicsById.values()]
    const topicsTotal =
      members.length === 1
        ? (coverageByDiscipline.get(ud.disciplineId)?.topicsTotal ?? topics.length)
        : topics.length
    topicsStudied = Math.min(topicsTotal, topicsStudied)

    grandTotalTopics += topicsTotal
    grandTotalTopicsStudied += topicsStudied

    // Nome do cartão: custom_name escopado do vínculo da canônica; se só o
    // alias está vinculado neste concurso, o custom dele (renomear o alias
    // não pode sumir); senão o nome da identidade/global.
    const scopedCustom =
      members.find((m) => m.disciplineId === discId && m.customName)?.customName ??
      members.find((m) => m.customName)?.customName ??
      null

    return [{
      id: ud.id,
      disciplineId: discId,
      linkDisciplineId: ud.disciplineId,
      name: scopedCustom ?? identityDisplayName(identity, discId, ud.name),
      topicsStudied,
      topicsTotal,
      topics,
      questionsSolved: totals.answered,
      accuracy: totals.accuracyPercentage,
      totalMinutes,
      color: ud.color,
      colorHex: ud.colorHex,
      status: ud.status,
      area: ud.area || null,
    }]
  })

  // P0-1: os totais do topo são do USUÁRIO (mesmo escopo de Dashboard,
  // Histórico e Estatísticas), não só das disciplinas do concurso ativo:
  // sessões sem disciplina ou de outro concurso também contam no total.
  // Os cards continuam escopados por disciplina do concurso ativo.
  const grandTotalMinutes = sumSessionMinutes(history)
  const grandTotals = combineQuestionTotals(
    attempts,
    history.map((h) => h.metadata),
  )

  const totalH = Math.floor(grandTotalMinutes / 60)
  const totalM = grandTotalMinutes % 60
  const studyTimeFormatted =
    grandTotalMinutes > 0 ? `${totalH}h${totalM.toString().padStart(2, "0")}min` : "0h00min"
  const accuracyPercentage = grandTotals.accuracyPercentage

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
      totalQuestions: grandTotals.answered,
      accuracyPercentage,
      disciplinesCount: disciplineCards.length,
      topicsTotal: grandTotalTopics,
      topicsConcluded: grandTotalTopicsStudied,
    },
    disciplines: disciplineCards,
  }
}

/**
 * Fase 3C — questões/sessões/último estudo reais de cada disciplina do
 * Edital, do histórico global (mesma fonte e mesma conta dos cartões de
 * Disciplinas: `question_attempts` + metadata de `study_history`, alias
 * e canônica juntos). Os tópicos continuam os do concurso ativo (P0);
 * a linha do tópico só recebe sessões atribuíveis a ele.
 *
 * `null` = a leitura falhou. A tela mostra "indisponível" nesse caso —
 * nunca os zeros gravados no JSON dos tópicos como se fossem o
 * histórico (era o defeito: Edital zerado contra 10 questões em
 * Disciplinas). Sem disciplinas, `{}` sem ir ao banco.
 */
export async function getEditalStudyStatsForUser(
  supabase: SupabaseClient,
  userId: string,
  disciplines: readonly UserEditalDiscipline[],
  targetId?: string | null,
): Promise<Record<string, EditalDisciplineStudyStats> | null> {
  if (disciplines.length === 0) return {}

  // Leituras paginadas como em getDisciplinesPageData (PostgREST corta
  // em 1.000 linhas; o histórico já passa disso).
  const [attemptsResult, historyResult] = await Promise.all([
    fetchAllRowsPaged<{
      id: string
      correct: boolean
      answered_at: string | null
      created_at: string | null
      questions?: { discipline_id?: string } | Array<{ discipline_id?: string }>
    }>(
      (withCount) =>
        supabase
          .from("question_attempts")
          .select(
            "id, correct, answered_at, created_at, questions!inner ( discipline_id )",
            countOption(withCount),
          )
          .eq("user_id", userId),
      [{ column: "id", ascending: true }],
    ),
    fetchAllRowsPaged<{
      id: string
      discipline_id: string | null
      started_at: string | null
      metadata: Record<string, unknown> | null
    }>(
      (withCount) =>
        supabase
          .from("study_history")
          .select("id, discipline_id, started_at, metadata", countOption(withCount))
          .eq("user_id", userId),
      [{ column: "id", ascending: true }],
    ),
  ])

  if (attemptsResult.error || historyResult.error) {
    console.error(
      "[EDITAL] Histórico indisponível para questões/sessões:",
      attemptsResult.error ?? historyResult.error,
    )
    return null
  }

  const attempts = (attemptsResult.data ?? []).map((a) => ({
    disciplineId:
      (Array.isArray(a.questions) ? a.questions[0]?.discipline_id : a.questions?.discipline_id) ??
      null,
    correct: a.correct,
    answeredAt: a.answered_at ?? a.created_at ?? null,
  }))
  const sessions = (historyResult.data ?? []).map((h) => ({
    disciplineId: h.discipline_id,
    startedAt: h.started_at,
    metadata: h.metadata,
  }))

  // A1: alias e canônica são a mesma disciplina também no Edital (o
  // histórico gravado no alias conta na linha da canônica, como no
  // cartão de Disciplinas). Falha na identidade não derruba a página:
  // cada id vira a própria identidade, como nas outras telas.
  const identityResult = await loadDisciplineIdentity(
    supabase,
    userId,
    [
      ...disciplines.map((d) => d.disciplineId),
      ...attempts.map((a) => a.disciplineId).filter((id): id is string => !!id),
      ...sessions.map((s) => s.disciplineId).filter((id): id is string => !!id),
    ],
    { targetId: targetId ?? null },
  )
  if (identityResult.error) {
    console.error("[EDITAL] Identidade indisponível:", identityResult.error)
  }
  const identity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data

  return aggregateEditalStudyStats({
    disciplines: disciplines.map((d) => ({
      disciplineId: d.disciplineId,
      topics: d.topics.map((t) => ({ id: t.id, title: t.title })),
    })),
    attempts,
    sessions,
    canonicalize: (disciplineId) => canonicalIdOf(identity, disciplineId),
  })
}
