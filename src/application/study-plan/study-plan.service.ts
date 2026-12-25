import { type SupabaseClient } from "@supabase/supabase-js"
import {
  type StudyPlan,
  type StudyPlanItemWithDetails,
  type StudyPlanWeek,
  type StudyPlanDisciplineSummary,
  type DayOfWeek,
  type AlgorithmInput,
  type BlockRhythm,
  type CycleOverviewData,
  type CycleBlock,
  type BlockStatus,
  DAY_LABELS,
  DAY_SHORT,
} from "@/domain/study-plan/study-plan.types"
import { calculateWeeklyDistribution, calculateCycleDistribution, calcDisciplineSummary } from "@/application/study-plan/study-plan.algorithm"
import { getDayInSaoPaulo, todayKeyInSaoPaulo } from "@/lib/sao-paulo"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"
import { isPlanInActiveTargetScope } from "@/application/study-analytics/data-scope"

/**
 * Gera e persiste um novo cronograma para o usuário.
 * 1. Busca perfil + concurso ativo + disciplinas
 * 2. Chama o algoritmo puro
 * 3. Desativa planos anteriores
 * 4. Persiste o novo plano
 *
 * P1.1 — PRODUCT_SUGGESTED_WEEKLY_HOURS (25h) é default legítimo de produto,
 * usado SOMENTE quando o usuário não possui meta configurada. Erro de leitura
 * do perfil retorna null (indisponível), nunca cai no default.
 */
export const PRODUCT_SUGGESTED_WEEKLY_HOURS = 25

export interface StudyPlanDraftDiscipline {
  id: string
  name: string
  area: string
}

export interface StudyPlanDraftItem {
  disciplineId: string
  dayOfWeek: number
  durationMinutes: number
  priority: number
  priorityScore: number
  recommendedSessions: number
}

export interface StudyPlanDraft {
  targetId: string | null
  weeklyMinutes: number
  targetExamName: string
  items: StudyPlanDraftItem[]
}

export interface ComputeStudyPlanDraftOptions {
  reason?: string
  targetId?: string | undefined
  overrideWeeklyHours?: number | undefined
  /**
   * G1.3 (G-21): conjunto fresco de disciplinas (wizard). Quando presente, o
   * algoritmo usa EXATAMENTE este conjunto (status STUDYING, peso 5 — igual
   * ao estado pós-replace que o fluxo antigo lia do banco). Quando ausente,
   * lê user_disciplines/exam como antes. Nenhum write aqui.
   */
  disciplinePool?: StudyPlanDraftDiscipline[] | undefined
  /**
   * G2.1 (Opção A) — ritmo do wizard. Molda o tamanho dos blocos gerados.
   * Ausente = legado (30–60). Segue memória-only (sem coluna/RPC): vale
   * para esta geração; replan futuro refatia genericamente.
   */
  rhythm?: BlockRhythm | undefined
}

/**
 * G1.3 (G-21): metade leitora da geração — perfil, target, disciplinas,
 * algoritmo puro. ZERO writes: pode falhar sem destruir nada. A persistência
 * atômica vive em persistStudyPlanDraftAtomic (RPC transacional).
 */
export async function computeStudyPlanDraft(
  supabase: SupabaseClient,
  userId: string,
  opts: ComputeStudyPlanDraftOptions = {},
): Promise<StudyPlanDraft | null> {
  // 1a. Buscar perfil — P1.1: distinguir erro de leitura vs ausência real.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("weekly_study_hours, experience_level")
    .eq("id", userId)
    .maybeSingle()

  if (profileError) {
    console.error("generateStudyPlan: profile read error", profileError)
    return null
  }

  const targetHours = opts.overrideWeeklyHours || profile?.weekly_study_hours || PRODUCT_SUGGESTED_WEEKLY_HOURS

  // 1b. Buscar concurso ativo (exam_id pode ser null para concursos customizados)
  const { data: target } = await supabase
    .from("user_targets")
    .select("id, exam_id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle()

  const targetId = opts.targetId || target?.id || null

  let examDisciplines: Array<{
    id: string
    exam_id: string | null
    discipline_id: string
    weight: number
    display_order: number | null
    active: boolean | null
    created_at: string
    discipline: { id: string; name: string; area: string; created_at: string } | null
  }> = []

  // 1c. Buscar disciplinas do usuário (user_disciplines)
  const { data: userDiscs } = await supabase
    .from("user_disciplines")
    .select(`
      id,
      discipline_id,
      status,
      discipline:disciplines(
        id,
        name,
        area,
        created_at
      )
    `)
    .eq("user_id", userId)
    .eq("target_id", targetId || target?.id)
    .limit(30)

  if (opts.disciplinePool && opts.disciplinePool.length > 0) {
    examDisciplines = opts.disciplinePool.map((p, idx) => ({
      id: `pool:${p.id}`,
      exam_id: target?.exam_id || null,
      discipline_id: p.id,
      weight: 5,
      display_order: idx,
      active: true,
      created_at: new Date().toISOString(),
      discipline: { id: p.id, name: p.name, area: p.area, created_at: new Date().toISOString() },
    }))
  } else if (userDiscs && userDiscs.length > 0) {
    examDisciplines = userDiscs
      .filter(ud => ud.discipline)
      .map((ud, idx) => ({
        id: ud.id as string,
        exam_id: target?.exam_id || null,
        discipline_id: ud.discipline_id as string,
        weight: 5,
        display_order: idx,
        active: true,
        created_at: new Date().toISOString(),
        discipline: ((Array.isArray(ud.discipline) ? ud.discipline[0] : ud.discipline) ?? null)
      }))
  } else if (target?.exam_id) {
    // 1c-Fallback. Se tiver exam_id mas não tiver user_disciplines, buscar do edital
    const { data: rawExamDisciplines } = await supabase
      .from("exam_disciplines")
      .select(`
        id,
        exam_id,
        discipline_id,
        weight,
        display_order,
        active,
        created_at,
        discipline:disciplines(
          id,
          name,
          area,
          created_at
        )
      `)
      .eq("exam_id", target.exam_id)

    examDisciplines = (rawExamDisciplines || [])
      .filter(ed => ed.active !== false && ed.discipline)
      .map(row => ({
        id: row.id as string,
        exam_id: row.exam_id as string | null,
        discipline_id: row.discipline_id as string,
        weight: (row.weight ?? 5) as number,
        display_order: row.display_order as number | null,
        active: row.active as boolean | null,
        created_at: row.created_at as string,
        discipline: (Array.isArray(row.discipline) ? row.discipline[0] : row.discipline) ?? null
      }))
  }
  if (examDisciplines.length === 0) {
    console.error("generateStudyPlan: no disciplines found (neither exam nor user_disciplines)")
    return null
  }

  // 1d. Buscar status das disciplinas do usuário
  const { data: userDisciplines } = await supabase
    .from("user_disciplines")
    .select("discipline_id, status")
    .eq("user_id", userId)

  const statusMap = new Map<string, string>(
    (userDisciplines ?? []).map((ud) => [ud.discipline_id, ud.status as string])
  )

  // Fase H: aqui existia um "contexto do Motor Adaptativo" com valores FIXOS
  // (energia 3, sequência 5; desempenho 50/60 quando a disciplina não tinha
  // questões; retenção = acerto) que alimentava generateAdaptiveDecisions e
  // gravava o resultado em adaptive_history. Com a versão atual do motor
  // (histerese de 2 janelas e risco de burnout só com energia < 40) esse
  // contexto de janela única nunca produzia decisão — o bloco só custava uma
  // leitura paginada de 90 dias de study_history. Removido sem mudar o
  // cronograma gerado (ver adaptive-learning.test.ts: "contexto antigo do
  // gerador de plano nunca produz decisão").

  // 2. Montar input e chamar algoritmo puro
  const weeklyMinutes = targetHours * 60
  const availableDays: DayOfWeek[] = [0, 1, 2, 3, 4, 5, 6]  // Futuro: virá do perfil

  const algorithmInput: AlgorithmInput = {
    weeklyMinutes,
    availableDays,
    rhythm: opts.rhythm,
    disciplines: examDisciplines.map((ed) => ({
      disciplineId: ed.discipline_id,
      name: ed.discipline?.name || "Desconhecido",
      area: ed.discipline?.area || "Desconhecida",
      weight: ed.weight,
      // G1.3 (G-21): no modo pool (wizard), as linhas seriam recém-criadas
      // como STUDYING (o fluxo antigo lia pós-replace); fora dele, lê o mapa.
      status: opts.disciplinePool ? "STUDYING" : (statusMap.get(ed.discipline_id) ?? "NOT_STARTED"),
    })),
  }

  const algorithmItems = calculateWeeklyDistribution(algorithmInput)

  if (algorithmItems.length === 0) {
    return null
  }

  const { data: activeTarget } = await supabase
    .from("user_targets")
    .select("target_exam")
    .eq("user_id", userId)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle()

  return {
    targetId,
    weeklyMinutes,
    targetExamName: activeTarget?.target_exam || "Plano de Estudos",
    items: algorithmItems.map((item) => ({
      disciplineId: item.disciplineId,
      dayOfWeek: item.dayOfWeek,
      durationMinutes: item.durationMinutes,
      priority: item.priority,
      priorityScore: item.priorityScore,
      recommendedSessions: item.recommendedSessions,
    })),
  }
}

/**
 * G1.3 (G-21): persiste o draft em UMA transação (RPC `generate_study_plan_atomic`).
 * Falha → nada foi escrito (sem meio-plano, sem archive prematuro).
 */
export async function persistStudyPlanDraftAtomic(
  supabase: SupabaseClient,
  userId: string,
  draft: StudyPlanDraft,
  opts: {
    reason?: string
    profile?: { weekly_study_hours?: number | null; experience_level?: string | null } | null
    replaceDisciplines?: string[] | null
    /**
     * Fase 2B item 8: vínculos que existiam quando o wizard foi lido. A RPC
     * só desvincula esses; disciplina vinculada DEPOIS da leitura (outra
     * aba) não some em silêncio no replace. Ausente/null = legado (troca
     * todos os vínculos do concurso).
     */
    expectedCurrentDisciplineIds?: string[] | null
  } = {},
): Promise<{ id: string; version: number } | null> {
  // G1.5 (G-33): data de início no calendário do aluno (America/Sao_Paulo).
  // `toISOString` usa UTC e virava o dia errado entre 21h-00h (horário de Brasília).
  const today = todayKeyInSaoPaulo()
  const { data, error } = await supabase.rpc("generate_study_plan_atomic", {
    p_payload: {
      target_id: draft.targetId,
      profile: opts.profile ?? null,
      replace_disciplines: opts.replaceDisciplines
        ? opts.replaceDisciplines.map((discipline_id) => ({ discipline_id }))
        : null,
      expected_current_discipline_ids: opts.expectedCurrentDisciplineIds ?? null,
      plan: {
        reason: opts.reason || "manual",
        weekly_minutes: draft.weeklyMinutes,
        plan_type: "CRONOGRAMA_SEMANAL",
        start_date: today,
      },
      items: draft.items,
    },
  })

  if (error || !data) {
    console.error("persistStudyPlanDraftAtomic: rpc error", error)
    return null
  }
  const result = data as { plan_id?: string; version?: number } | null
  if (!result?.plan_id || typeof result.version !== "number") {
    console.error("persistStudyPlanDraftAtomic: unexpected rpc result", data)
    return null
  }
  // A0 item 1: dentro da RPC, o plano ativo anterior é arquivado ANTES
  // do INSERT do novo (archive-first, mesma transação) — sem isso o
  // índice uq_study_plans_single_active quebra toda geração com um plano
  // já ativo. Ver migration 20261222_a0_single_active_plan_archive_first.sql.
  // P0-1: o vínculo com o concurso (target_id) é gravado DENTRO da RPC,
  // na mesma transação do plano+itens (migration
  // 20261222_p0_rpc_target_id.sql). Nada de UPDATE posterior fora da
  // transação: geração escreve só via RPC atômica.
  return { id: result.plan_id, version: result.version }
}

export async function generateStudyPlan(
  supabase: SupabaseClient,
  userId: string,
  reason: string = "manual",
  targetId?: string,
  overrideWeeklyHours?: number,
  disciplinePool?: StudyPlanDraftDiscipline[],
): Promise<{ id: string; version: number } | null> {
  const draft = await computeStudyPlanDraft(supabase, userId, {
    reason,
    targetId,
    overrideWeeklyHours,
    disciplinePool,
  })
  if (!draft) return null
  return persistStudyPlanDraftAtomic(supabase, userId, draft, { reason })
}

/**
 * Busca o plano ativo do usuário com todos os itens e detalhes das disciplinas.
 */

/**
 * P0-1: plano ativo DO CONCURSO ATIVO. Um plano ativo vinculado a outro
 * concurso não pode aparecer no Planejamento/itens de hoje como se fosse do
 * concurso atual (era o "plano antigo" da auditoria). Plano legado sem
 * `target_id` continua valendo. Retorna null quando não há plano no escopo
 * — a tela mostra o estado vazio com "Criar planejamento".
 */
interface ActivePlanRow {
  id: string
  version: number
  generated_at?: string | null
  created_at?: string | null
  target_id?: string | null
  [key: string]: unknown
}

/**
 * Mapeia a linha crua de `study_plans` (select "*") para o tipo de domínio,
 * campo a campo, com fallback seguro para colunas ausentes/nulas em planos
 * legados. Sem cast direto: ActivePlanRow e StudyPlan não têm overlap
 * suficiente para conversão segura (TS2352).
 */
function toStudyPlan(row: ActivePlanRow, userId: string): StudyPlan {
  const str = (value: unknown): string | null => (typeof value === "string" ? value : null)
  const num = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null
  const statusRaw = row["status"]
  const totalCycleMinutes = num(row["total_cycle_minutes"])
  return {
    id: row.id,
    user_id: str(row["user_id"]) ?? userId,
    version: row.version,
    plan_type: row["plan_type"] === "CICLO_ROTATIVO" ? "CICLO_ROTATIVO" : "CRONOGRAMA_SEMANAL",
    status:
      statusRaw === "PAUSED" || statusRaw === "ARCHIVED" || statusRaw === "COMPLETED"
        ? statusRaw
        : "ACTIVE",
    name: str(row["name"]),
    description: str(row["description"]),
    ...(totalCycleMinutes !== null ? { total_cycle_minutes: totalCycleMinutes } : {}),
    weekly_minutes: num(row["weekly_minutes"]),
    start_date: str(row["start_date"]),
    end_date: str(row["end_date"]),
    parent_plan_id: str(row["parent_plan_id"]),
    plan_group_id: str(row["plan_group_id"]),
    paused_at: str(row["paused_at"]),
    archived_at: str(row["archived_at"]),
    generated_reason: str(row["generated_reason"]) ?? "",
    active: row["active"] === true,
    generated_at: row.generated_at ?? row.created_at ?? "",
    created_at: row.created_at ?? row.generated_at ?? "",
  }
}

async function fetchActivePlanInScope(
  supabase: SupabaseClient,
  userId: string,
): Promise<ActivePlanRow | null> {
  const [{ data: plan, error: planError }, { data: activeTarget }] = await Promise.all([
    supabase
      .from("study_plans")
      .select("*")
      .eq("user_id", userId)
      .eq("active", true)
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("user_targets")
      .select("id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle(),
  ])
  if (planError || !plan) return null
  const planTargetId = typeof plan.target_id === "string" ? plan.target_id : null
  if (!isPlanInActiveTargetScope(planTargetId, activeTarget?.id ?? null)) return null
  return plan as ActivePlanRow
}

export async function getActiveStudyPlan(
  supabase: SupabaseClient,
  userId: string
): Promise<StudyPlanWeek | null> {
  const plan = await fetchActivePlanInScope(supabase, userId)
  if (!plan) return null

  const { data: items, error: itemsError } = await supabase
    .from("study_plan_items")
    .select(`
      id, study_plan_id, discipline_id, day_of_week,
      duration_minutes, priority, priority_score, recommended_sessions, created_at,
      disciplines ( id, name, area )
    `)
    .eq("study_plan_id", plan.id)
    .order("day_of_week")
    .order("priority")

  if (itemsError || !items) return null

  type RawItem = {
    id: string
    study_plan_id: string
    discipline_id: string
    day_of_week: number
    duration_minutes: number
    priority: number
    priority_score: number
    recommended_sessions: number
    created_at: string
    disciplines: { id: string; name: string; area: string | null }
  }

  const typedItems: StudyPlanItemWithDetails[] = (items as unknown as RawItem[]).map((row) => ({
    id: row.id,
    study_plan_id: row.study_plan_id,
    discipline_id: row.discipline_id,
    day_of_week: row.day_of_week as DayOfWeek,
    duration_minutes: row.duration_minutes,
    priority: row.priority,
    priority_score: row.priority_score,
    recommended_sessions: row.recommended_sessions,
    created_at: row.created_at,
    discipline: row.disciplines,
  }))

  // Agrupar por dia
  const daysMap = new Map<DayOfWeek, StudyPlanItemWithDetails[]>()
  typedItems.forEach((item) => {
    const existing = daysMap.get(item.day_of_week) ?? []
    existing.push(item)
    daysMap.set(item.day_of_week, existing)
  })

  const days = (Array.from(daysMap.entries()) as [DayOfWeek, StudyPlanItemWithDetails[]][])
    .sort(([a], [b]) => a - b)
    .map(([dayOfWeek, dayItems]) => ({
      dayOfWeek,
      label: DAY_LABELS[dayOfWeek],
      shortLabel: DAY_SHORT[dayOfWeek],
      totalMinutes: dayItems.reduce((s, i) => s + i.duration_minutes, 0),
      items: dayItems,
    }))

  const totalWeeklyMinutes = typedItems.reduce((s, i) => s + i.duration_minutes, 0)

  return {
    plan: toStudyPlan(plan, userId),
    days,
    totalWeeklyMinutes,
  }
}

/**
 * Dia da semana atual (0-6) no fuso America/Sao_Paulo.
 * Extraído como função pura para permitir teste de borda de meia-noite.
 */
export function getTodayDayOfWeekInSaoPaulo(now: Date = new Date()): DayOfWeek {
  const spKey = getDayInSaoPaulo(now)
  if (!spKey) return now.getDay() as DayOfWeek
  const parts = spKey.split("-").map(Number)
  const y = parts[0] ?? now.getFullYear()
  const m = parts[1] ?? now.getMonth() + 1
  const d = parts[2] ?? now.getDate()
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay() as DayOfWeek
}

/**
 * Busca itens do plano ativo para o dia atual (hoje, em America/Sao_Paulo).
 */
export async function getTodayStudyItems(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date()
): Promise<StudyPlanItemWithDetails[]> {
  const todayDow = getTodayDayOfWeekInSaoPaulo(now)

  const plan = await fetchActivePlanInScope(supabase, userId)
  if (!plan) return []

  const { data: items, error } = await supabase
    .from("study_plan_items")
    .select(`
      id, study_plan_id, discipline_id, day_of_week,
      duration_minutes, priority, priority_score, recommended_sessions, created_at,
      disciplines ( id, name, area )
    `)
    .eq("study_plan_id", plan.id)
    .eq("day_of_week", todayDow)
    .order("priority")

  if (error || !items) return []

  type RawItem = {
    id: string
    study_plan_id: string
    discipline_id: string
    day_of_week: number
    duration_minutes: number
    priority: number
    priority_score: number
    recommended_sessions: number
    created_at: string
    disciplines: { id: string; name: string; area: string | null }
  }

  return (items as unknown as RawItem[]).map((row) => ({
    id: row.id,
    study_plan_id: row.study_plan_id,
    discipline_id: row.discipline_id,
    day_of_week: row.day_of_week as DayOfWeek,
    duration_minutes: row.duration_minutes,
    priority: row.priority,
    priority_score: row.priority_score,
    recommended_sessions: row.recommended_sessions,
    created_at: row.created_at,
    discipline: row.disciplines,
  }))
}

/**
 * Calcula resumo semanal por disciplina a partir do plano ativo.
 */
export async function getStudyPlanDisciplineSummary(
  supabase: SupabaseClient,
  userId: string
): Promise<StudyPlanDisciplineSummary[]> {
  const plan = await getActiveStudyPlan(supabase, userId)
  if (!plan) return []

  const allItems = plan.days.flatMap((d) => d.items)

  return calcDisciplineSummary(
    allItems.map((item) => ({
      disciplineId: item.discipline_id,
      disciplineName: item.discipline.name,
      disciplineArea: item.discipline.area,
      dayOfWeek: item.day_of_week,
      durationMinutes: item.duration_minutes,
      priority: item.priority,
      priorityScore: item.priority_score,
      recommendedSessions: item.recommended_sessions,
    }))
  )
}

/**
 * Cores bonitas para os cards das disciplinas do ciclo.
 */
const DISCIPLINE_COLORS = [
  "#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#ec4899",
  "#06b6d4", "#ef4444", "#6366f1", "#2563EB", "#f97316"
]

type StudyHistoryRecord = {
  discipline_id: string
  duration_minutes: number | null
  started_at: string | null
}

type CyclePlanItemRecord = {
  id: string
  study_plan_id: string
  discipline_id: string
  duration_minutes: number
  priority_score: number
  disciplines: { id?: string; name: string; area: string | null }[] | { id?: string; name: string; area: string | null } | null
}

/**
 * Cria e persiste um novo Ciclo Rotativo Contínuo para o usuário.
 */
export async function createCycleStudyPlan(
  supabase: SupabaseClient,
  userId: string,
  config: {
    totalCycleHours: number
    disciplines: {
      disciplineId: string
      name: string
      area: string | null
      weight: number
      difficulty: number
    }[]
  }
): Promise<StudyPlan | null> {
  const totalCycleMinutes = (config.totalCycleHours || 20) * 60

  const algorithmItems = calculateCycleDistribution({
    totalCycleMinutes,
    disciplines: config.disciplines
  })

  if (algorithmItems.length === 0) {
    return null
  }

  // 1. A0 item 1 — arquivar o anterior ANTES de inserir o novo (ordem
  // exigida pelo índice uq_study_plans_single_active). Antes o erro deste
  // arquivamento era ignorado: se ele falhasse, o INSERT ACTIVE abaixo
  // recebia 23505 sem explicação. Agora falha aqui aborta sem inserir, e
  // os ids anteriores ficam guardados para restauração se o INSERT falhar
  // (nunca deixar o usuário com zero planos ativos por falha nossa).
  const { data: previousActive, error: previousError } = await supabase
    .from("study_plans")
    .select("id")
    .eq("user_id", userId)
    .eq("active", true)
  if (previousError) {
    console.error("createCycleStudyPlan: previous active read error", previousError)
    return null
  }
  const previousActiveIds = (previousActive ?? []).map((row: { id: string }) => row.id)

  const { error: archiveError } = await supabase
    .from("study_plans")
    .update({ active: false, status: "ARCHIVED", archived_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("active", true)
  if (archiveError) {
    console.error("createCycleStudyPlan: archive previous error", archiveError)
    return null
  }

  // 2. Determinar versão e nome
  const { count } = await supabase
    .from("study_plans")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)

  const { data: activeTarget } = await supabase
    .from("user_targets")
    .select("id, target_exam")
    .eq("user_id", userId)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle()

  const targetExamName = activeTarget?.target_exam || "Ciclo de Estudos"
  const newVersion = (count ?? 0) + 1
  const planName = `${targetExamName} — v${newVersion}`

  // 3. Inserir novo plano
  const planInsert = {
    user_id: userId,
    version: newVersion,
    name: planName,
    plan_type: "CICLO_ROTATIVO",
    status: "ACTIVE",
    weekly_minutes: totalCycleMinutes,
    generated_reason: "cycle_wizard",
    active: true,
    start_date: todayKeyInSaoPaulo(),
  }
  // P0-1: vincula ao concurso ativo para o plano não vazar para outro
  // concurso quando o usuário trocar o alvo. Antes da migration 20261222 a
  // coluna pode não existir: nesse caso repete sem o vínculo (legado).
  let { data: newPlan, error: planError } = await supabase
    .from("study_plans")
    .insert({ ...planInsert, target_id: activeTarget?.id ?? null })
    .select()
    .single()
  if (planError && /target_id/.test(planError.message)) {
    ;({ data: newPlan, error: planError } = await supabase
      .from("study_plans")
      .insert(planInsert)
      .select()
      .single())
  }

  if (planError || !newPlan) {
    console.error("createCycleStudyPlan: insert plan error", planError)
    // A0: o anterior já foi arquivado — restaura para não deixar zero
    // planos ativos (best-effort; o índice único barra restauração em
    // corrida com outra ativação vencedora).
    if (previousActiveIds.length > 0) {
      await supabase
        .from("study_plans")
        .update({ active: true, status: "ACTIVE", archived_at: null })
        .eq("user_id", userId)
        .in("id", previousActiveIds)
    }
    return null
  }

  // 4. Inserir itens/blocos do ciclo
  const itemsToInsert = algorithmItems.map((item, idx: number) => ({
    study_plan_id: newPlan.id,
    discipline_id: item.disciplineId,
    day_of_week: 0,
    duration_minutes: item.durationMinutes,
    priority: idx + 1,
    priority_score: item.priorityScore,
    recommended_sessions: 1
  }))

  const { error: itemsError } = await supabase
    .from("study_plan_items")
    .insert(itemsToInsert)

  if (itemsError) {
    // Fase 2B item 8 — caminho legado do ciclo: antes o erro dos itens era
    // só logado e o ciclo NOVO (vazio) voltava como sucesso, com o plano
    // anterior já arquivado: o aluno ficava com um ciclo ativo sem nenhum
    // bloco. Agora compensa: neutraliza o plano novo (apaga; se não der,
    // arquiva) e só então restaura o anterior — nunca ciclo vazio ativo,
    // nunca dois ativos. Falha aqui devolve null (erro honesto ao aluno).
    console.error("createCycleStudyPlan: insert items error", itemsError)
    const { error: deleteNewError } = await supabase
      .from("study_plans")
      .delete()
      .eq("id", newPlan.id)
      .eq("user_id", userId)
    let neutralized = !deleteNewError
    if (deleteNewError) {
      const { error: archiveNewError } = await supabase
        .from("study_plans")
        .update({ active: false, status: "ARCHIVED", archived_at: new Date().toISOString() })
        .eq("id", newPlan.id)
        .eq("user_id", userId)
      neutralized = !archiveNewError
      if (archiveNewError) {
        console.error("createCycleStudyPlan: archive empty cycle error", archiveNewError)
      }
    }
    if (neutralized && previousActiveIds.length > 0) {
      await supabase
        .from("study_plans")
        .update({ active: true, status: "ACTIVE", archived_at: null })
        .eq("user_id", userId)
        .in("id", previousActiveIds)
    }
    return null
  }

  return newPlan as StudyPlan
}

/**
 * Busca a visão completa e progresso da rodada atual do Ciclo Rotativo.
 */
export async function getCycleOverviewData(
  supabase: SupabaseClient,
  userId: string
): Promise<CycleOverviewData | null> {
  const plan = await fetchActivePlanInScope(supabase, userId)
  if (!plan) return null

  // Fase F (performance): itens do plano e histórico desde a criação do plano
  // dependem só do plano — saem juntos (antes: um depois do outro).
  // 1. Fetch study history since plan creation to allocate studied minutes
  const planDate = plan.generated_at || plan.created_at
  const [{ data: rawItems, error: itemsError }, { data: historyData }] = await Promise.all([
    supabase
      .from("study_plan_items")
      .select(`
      id, study_plan_id, discipline_id, day_of_week,
      duration_minutes, priority, priority_score, recommended_sessions, created_at,
      disciplines ( id, name, area )
    `)
      .eq("study_plan_id", plan.id)
      .order("priority", { ascending: true }),
    // Fase F.1: leitura paginada (antes 1 requisição, cortada em 1.000 linhas:
    // com plano antigo o "estudado" ficava subcontado). Ordem determinística
    // started_at + id. Erro → sem histórico, como antes (nunca parcial).
    fetchAllRowsPaged<StudyHistoryRecord>(
      (withCount) =>
        supabase
          .from("study_history")
          .select("discipline_id, duration_minutes, started_at", countOption(withCount))
          .eq("user_id", userId)
          .gte("started_at", planDate),
      [
        { column: "started_at", ascending: true },
        { column: "id", ascending: true },
      ],
      { perfLabel: "study_history.desde_o_plano" },
    ).then(({ data, error }) => ({ data: error ? null : data })),
  ])

  if (itemsError || !rawItems) return null

  // Mapear cores fixas por disciplina
  const disciplineColorMap = new Map<string, string>()
  let colorIndex = 0

  const studiedMap = new Map<string, number>()
  const history = ((historyData as StudyHistoryRecord[] | null)?.map((h) => ({
    disciplineId: h.discipline_id,
    minutes: h.duration_minutes || 0,
    // Use started_at split as YYYY-MM-DD (calendar date, not timezone-converted)
    date: h.started_at ? h.started_at.split("T")[0] : null
  })) || []).filter((h): h is { disciplineId: string; minutes: number; date: string } => h.date !== null)

  if (historyData) {
    (historyData as StudyHistoryRecord[]).forEach((h) => {
      const current = studiedMap.get(h.discipline_id) || 0
      studiedMap.set(h.discipline_id, current + (h.duration_minutes || 0))
    })
  }

  const blocks: CycleBlock[] = (rawItems as unknown as CyclePlanItemRecord[]).map((item, idx: number) => {
    const discId = item.discipline_id
    if (!disciplineColorMap.has(discId)) {
      const color = DISCIPLINE_COLORS[colorIndex % DISCIPLINE_COLORS.length]
      if (color) disciplineColorMap.set(discId, color)
      colorIndex++
    }

    const disc = Array.isArray(item.disciplines) ? item.disciplines[0] : item.disciplines
    const requiredMins = item.duration_minutes
    // Note: We do NOT set status to "CONCLUIDO" here based on global history.
    // Status per day is calculated by DailyPlanningView / WeeklyPlanningView
    // using history filtered by the selected date.
    const status: BlockStatus = "PENDENTE"
    const studied = studiedMap.get(discId) || 0

    return {
      id: item.id,
      studyPlanId: item.study_plan_id,
      disciplineId: item.discipline_id,
      disciplineName: disc?.name || "Disciplina",
      disciplineArea: disc?.area || null,
      color: disciplineColorMap.get(discId) || "#3b82f6",
      executionOrder: idx + 1,
      durationMinutes: requiredMins,
      studiedMinutes: studied,
      status,
      priorityScore: item.priority_score
    }
  })

  // Set the first PENDENTE or EM_ANDAMENTO block as the current one, if none is found, all are CONCLUIDO
  const firstIncompleteIndex = blocks.findIndex(b => b.status !== "CONCLUIDO")
  const currentBlockIndex = firstIncompleteIndex >= 0 ? firstIncompleteIndex : blocks.length - 1

  // If the very first incomplete block is still PENDENTE and hasn't received any studied minutes, it's EM_ANDAMENTO implicitly for UI purposes
  const firstIncompleteBlock = firstIncompleteIndex >= 0 ? blocks[firstIncompleteIndex] : undefined
  if (firstIncompleteBlock?.status === "PENDENTE") {
    firstIncompleteBlock.status = "EM_ANDAMENTO"
  }

  const totalCycleMinutes = blocks.reduce((acc, b) => acc + b.durationMinutes, 0)
  // Progresso = minutos REAIS estudados (study_history) sobre o total planejado.
  // Status nunca é CONCLUIDO aqui por desenho (ver comentário acima), então
  // derivar de completedBlocks resultaria sempre em 0%.
  const studiedAllTime = blocks.reduce((acc, b) => acc + (b.studiedMinutes || 0), 0)
  const completedMinutes = totalCycleMinutes > 0
    ? Math.min(studiedAllTime, totalCycleMinutes)
    : 0
  const completedBlocks = blocks.filter(b => b.status === "CONCLUIDO")


  const progressPercentage = totalCycleMinutes > 0
    ? Math.min(100, Math.round((completedMinutes / totalCycleMinutes) * 100))
    : 0

  return {
    planId: plan.id,
    // Fase 3a item 4: escopo do plano para rotulagem honesta. Legado sem
    // target_id vale no escopo (P0), mas não é "plano do concurso atual".
    planTargetId: typeof plan.target_id === "string" ? plan.target_id : null,
    isLegacyPlan: typeof plan.target_id !== "string" || !plan.target_id,
    version: plan.version,
    planType: "CICLO_ROTATIVO",
    totalCycleMinutes,
    completedMinutes,
    progressPercentage,
    currentBlockIndex: currentBlockIndex >= 0 ? currentBlockIndex : 0,
    totalBlocksCount: blocks.length,
    completedBlocksCount: completedBlocks.length,
    blocks,
    history
  }
}

/**
 * Desativa o plano de estudos ativo do usuário.
 */
export async function deactivateUserStudyPlan(
  supabase: SupabaseClient,
  userId: string
): Promise<boolean> {
  const { error } = await supabase
    .from("study_plans")
    .update({ active: false, status: "ARCHIVED", archived_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("active", true)

  return !error
}


