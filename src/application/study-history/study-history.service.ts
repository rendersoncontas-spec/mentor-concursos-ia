import type { SupabaseClient } from "@supabase/supabase-js"

import type { StudyHistory, StudyHistoryInsert } from "@/domain/study-history/study-history.types"
import { fetchAllPagesInParallel, type PageResult } from "@/lib/parallel-pagination"
import { loadDisciplineIdentity } from "@/application/disciplines/discipline-identity.loader"
import { sessionMinutes, sumSessionMinutes } from "@/application/study-analytics/metrics"
import {
  canonicalIdOf,
  EMPTY_DISCIPLINE_IDENTITY,
  identityDisplayName,
} from "@/domain/disciplines/discipline-identity"

import {
  HISTORY_LIST_SELECT,
  packHistoryList,
  type HistoryListDbRow,
  type HistoryListPayload,
} from "./history-list-payload"

type MonthlyHistoryRow = StudyHistory & {
  disciplines?: {
    id?: string
    name?: string
    area?: string | null
    color_hex?: string | null
  } | null
}

/**
 * Cria ou inicia uma sessão de estudo.
 */
export async function createStudySession(
  supabase: SupabaseClient,
  userId: string,
  data: StudyHistoryInsert,
) {
  const { data: session, error } = await supabase
    .from("study_history")
    .insert({
      user_id: userId,
      discipline_id: data.discipline_id,
      study_plan_item_id: data.study_plan_item_id,
      study_source: data.study_source,
      planned_minutes: data.planned_minutes,
      started_at: new Date().toISOString(),
    })
    .select()
    .single()

  if (error) throw new Error("Erro ao iniciar sessão: " + error.message)
  // Sucesso só com linha afetada conferida (Fase A2).
  if (!session) throw new Error("Erro ao iniciar sessão: nenhum registro retornado.")
  return session
}

/**
 * Finaliza a sessão de estudo calculando a duração no backend para evitar fraudes.
 */
export async function finishStudySession(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string,
  feedback: {
    energy_level?: number
    difficulty?: number
    focus_score?: number
    mood?: string
    notes?: string
    interrupted?: boolean
  },
) {
  // 1. Buscar a sessão para calcular o tempo real
  const { data: session, error: fetchError } = await supabase
    .from("study_history")
    .select("*")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .single()

  if (fetchError || !session) throw new Error("Sessão não encontrada")

  // Fase 2B item 3 — finalizar é idempotente: sessão já finalizada volta
  // como está, sem recalcular a duração até "agora". Antes, um retry
  // (rede caiu depois do UPDATE, clique repetido, outra aba) inflava
  // duration_minutes com todo o tempo desde o início até o retry e
  // sobrescrevia o feedback da primeira finalização.
  if (session.finished_at) return session

  const finishedAt = new Date()
  const startedAt = new Date(session.started_at)
  const durationMinutes = Math.max(
    0,
    Math.floor((finishedAt.getTime() - startedAt.getTime()) / 60000),
  )

  // Opcional: Se for interrompida e tiver menos de 1 minuto, pode ser descartada ou salva como 0
  const isCompleted = feedback.interrupted
    ? false
    : durationMinutes >= (session.planned_minutes || 0) * 0.9

  const { data: updated, error: updateError } = await supabase
    .from("study_history")
    .update({
      finished_at: finishedAt.toISOString(),
      duration_minutes: durationMinutes,
      completed: isCompleted,
      interrupted: feedback.interrupted ?? false,
      energy_level: feedback.energy_level,
      difficulty: feedback.difficulty,
      focus_score: feedback.focus_score,
      mood: feedback.mood,
      notes: feedback.notes,
    })
    .eq("id", sessionId)
    .eq("user_id", userId)
    // Fase 2B item 3: CAS de estado — só finaliza quem ainda está aberto.
    // Duas finalizações simultâneas: uma grava, a outra afeta 0 linhas e
    // devolve a linha já finalizada (duração da primeira, sem inflar).
    .is("finished_at", null)
    .select()
    .maybeSingle()

  if (updateError) throw new Error("Erro ao finalizar sessão: " + updateError.message)
  if (!updated) {
    const { data: current } = await supabase
      .from("study_history")
      .select("*")
      .eq("id", sessionId)
      .eq("user_id", userId)
      .maybeSingle()
    if (current?.finished_at) return current
    // UPDATE sem linha afetada e sem sessão finalizada (sumiu/é de outro
    // usuário entre a busca e a escrita) nunca é sucesso falso (Fase A2).
    throw new Error("Sessão não encontrada ou você não tem permissão para finalizá-la.")
  }
  return updated
}

/**
 * Atualiza uma sessão de estudo existente.
 */
export async function updateStudySession(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string,
  data: Partial<StudyHistoryInsert>,
) {
  // Build update object from allowed fields
  const updateData: Record<string, unknown> = {}
  const allowedFields = [
    "discipline_id",
    "study_plan_item_id",
    "study_source",
    "study_type",
    "technique",
    "started_at",
    "finished_at",
    "duration_minutes",
    "active_minutes",
    "paused_minutes",
    "planned_minutes",
    "completed",
    "interrupted",
    "energy_level",
    "difficulty",
    "focus_score",
    "mood",
    "notes",
    "metadata",
  ] as const

  for (const key of allowedFields) {
    if (data[key as keyof StudyHistoryInsert] !== undefined) {
      updateData[key] = data[key as keyof StudyHistoryInsert]
    }
  }

  if (Object.keys(updateData).length === 0) {
    throw new Error("Nenhum campo para atualizar")
  }

  const { data: updated, error } = await supabase
    .from("study_history")
    .update(updateData)
    .eq("id", sessionId)
    .eq("user_id", userId)
    .select("*, disciplines ( id, name, area )")
    .single()

  // UPDATE sem linha afetada (sessão inexistente ou de outro usuário)
  // nunca é sucesso falso (Fase A2): .single() devolve PGRST116 nesse caso.
  if (error?.code === "PGRST116" || (!error && !updated)) {
    throw new Error("Sessão não encontrada ou você não tem permissão para atualizá-la.")
  }
  if (error) throw new Error("Erro ao atualizar sessão: " + error.message)
  return updated
}

/**
 * Remove uma sessão de estudo.
 */
export async function deleteStudySession(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string,
) {
  const { data, error } = await supabase
    .from("study_history")
    .delete()
    .eq("id", sessionId)
    .eq("user_id", userId)
    .select("id")

  if (error) throw new Error("Erro ao excluir sessão: " + error.message)
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("Sessão não encontrada ou você não tem permissão para excluí-la.")
  }
}

/**
 * Busca o histórico de um usuário com paginação.
 * Retorna os registros da página solicitada + contagem total real.
 */
export async function getUserHistory(
  supabase: SupabaseClient,
  userId: string,
  options: { page: number; pageSize: number } = { page: 1, pageSize: 50 },
) {
  const { page, pageSize } = options
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  const { data, error, count } = await supabase
    .from("study_history")
    .select(
      `
      *,
      disciplines ( id, name, area )
    `,
      { count: "exact" },
    )
    .eq("user_id", userId)
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to)

  if (error) throw new Error("Erro ao buscar histórico: " + error.message)
  return { data: data ?? [], total: count ?? 0 }
}

/**
 * Pagina todos os registros de uma query do Supabase que ultrapassam o
 * limite do PostgREST (geralmente 1000 linhas). Usa múltiplas requisições
 * com .range() para buscar tudo.
 */
async function fetchAllRows<T>(
  supabase: SupabaseClient,
  table: string,
  select: string,
  filters: { column: string; op: "eq" | "not.is"; value: unknown }[],
  pageSize = 1000,
): Promise<T[]> {
  // Fase F: páginas em paralelo depois da primeira (que traz a contagem).
  // Ordenação por id para as páginas serem estáveis entre requisições.
  // Mesma semântica de antes em caso de erro: devolve o que já foi lido.
  const { data } = await fetchAllPagesInParallel<T>(
    (from, to, withCount) => {
      let query = supabase
        .from(table)
        .select(select, withCount ? { count: "exact" } : undefined)
        .order("id", { ascending: true })
        .range(from, to)
      for (const f of filters) {
        if (f.op === "eq") query = query.eq(f.column, f.value)
        else if (f.op === "not.is") query = query.not(f.column, "is", f.value)
      }
      return query as unknown as PromiseLike<PageResult<T>>
    },
    { pageSize },
  )
  return data
}

/**
 * Busca TODAS as sessões do usuário (com disciplina e cor), paginando
 * automaticamente para ultrapassar o limite do PostgREST (~1000 linhas).
 * Necessário para o agrupamento por data no Histórico: a agregação de cada
 * dia deve considerar TODO o histórico do período, nunca só a página atual.
 */
export async function getAllUserHistory(
  supabase: SupabaseClient,
  userId: string,
): Promise<Array<Record<string, unknown>>> {
  // Fase F: antes, páginas de 1000 em sequência (≈2.800 sessões = 3 idas e
  // voltas em fila). Agora a 1ª página traz a contagem e as demais saem juntas.
  // "id" desempata sessões com o mesmo started_at, para nenhuma linha se
  // repetir ou sumir na fronteira entre páginas. Erro continua lançando.
  const { data, error } = await fetchAllPagesInParallel<Record<string, unknown>>((from, to, withCount) =>
    supabase
      .from("study_history")
      .select(
        `
        *,
        disciplines ( id, name, area )
      `,
        withCount ? { count: "exact" } : undefined,
      )
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to) as unknown as PromiseLike<PageResult<Record<string, unknown>>>,
    { perfLabel: "study_history.historico_completo" },
  )
  if (error) throw new Error("Erro ao buscar histórico completo: " + error.message)
  return data
}

/**
 * Fase F.2 — lista do Histórico com payload enxuto (ver history-list-payload.ts).
 * Mesma paginação, mesmo filtro e mesma ordem de getAllUserHistory
 * (started_at desc, id desc); erro continua lançando.
 */
export async function getUserHistoryList(supabase: SupabaseClient, userId: string): Promise<HistoryListPayload> {
  const { data, error } = await fetchAllPagesInParallel<HistoryListDbRow>(
    (from, to, withCount) =>
      supabase
        .from("study_history")
        .select(HISTORY_LIST_SELECT, withCount ? { count: "exact" } : undefined)
        .eq("user_id", userId)
        .order("started_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to) as unknown as PromiseLike<PageResult<HistoryListDbRow>>,
    { perfLabel: "study_history.historico_lista" },
  )
  if (error) throw new Error("Erro ao buscar histórico completo: " + error.message)
  // A1: alias e canônica são uma disciplina só na lista/filtro.
  const identityResult = await loadDisciplineIdentity(
    supabase,
    userId,
    data.map((row) => row.discipline_id).filter((id): id is string => !!id),
  )
  const identity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data
  return packHistoryList(data, identity)
}

/**
 * Fase F.2 — linha COMPLETA de uma sessão, para o modal de edição (que usa
 * notes e espalha o metadata inteiro no update). Mesmo formato que a lista
 * usava antes (`*` + disciplina). Só do próprio usuário.
 */
export async function getUserHistorySession(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from("study_history")
    .select(
      `
        *,
        disciplines ( id, name, area )
      `,
    )
    .eq("user_id", userId)
    .eq("id", sessionId)
    .maybeSingle()
  if (error) throw new Error("Erro ao buscar a sessão: " + error.message)
  return (data as Record<string, unknown> | null) ?? null
}

/**
 * Busca a soma total de duration_minutes de TODAS as sessões do usuário.
 * Pagina a query porque o PostgREST limita o número de linhas retornadas
 * por requisição (geralmente 1000).
 */
export async function getTotalStudyMinutes(
  supabase: SupabaseClient,
  userId: string,
): Promise<number> {
  const rows = await fetchAllRows<{ duration_minutes: number | null }>(
    supabase,
    "study_history",
    "duration_minutes",
    [
      { column: "user_id", op: "eq", value: userId },
      { column: "duration_minutes", op: "not.is", value: null },
    ],
  )
  return sumSessionMinutes(rows)
}

/**
 * Busca as últimas atividades finalizadas formatadas para o Dashboard.
 * Possui limite de itens parametrizável.
 */
export async function getRecentActivities(supabase: SupabaseClient, userId: string, limit = 5) {
  const { data, error } = await supabase
    .from("study_history")
    .select(
      `
      id,
      duration_minutes,
      study_source,
      started_at,
      completed,
      disciplines ( name )
    `,
    )
    .eq("user_id", userId)
    .not("duration_minutes", "is", null)
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit)

  if (error || !data) return []

  return data.map((item) => {
    const disc = Array.isArray(item.disciplines) ? item.disciplines[0] : item.disciplines
    return {
      id: item.id,
      discipline_name: disc?.name || "Estudo Livre",
      duration_minutes: sessionMinutes(item.duration_minutes),
      study_source: item.study_source || "FREE",
      started_at: item.started_at,
      completed: item.completed ?? false,
    }
  })
}

/**
 * Busca todas as sessões de um usuário em um determinado mês e ano.
 * Realiza paginação automática para ultrapassar limites do PostgREST e garantir que
 * todas as sessões daquele mês sejam carregadas.
 * O agrupamento leva em consideração o timezone "America/Sao_Paulo".
 */
export async function getMonthlyHistory(
  supabase: SupabaseClient,
  userId: string,
  year: number,
  month: number, // 1 a 12
): Promise<MonthlyHistoryRow[]> {
  // Construir as datas de início e fim do mês usando offset -03:00 (Brasília padrão)
  const paddedMonth = String(month).padStart(2, "0")
  const startStr = `${year}-${paddedMonth}-01T00:00:00.000-03:00`

  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  const paddedNextMonth = String(nextMonth).padStart(2, "0")
  const nextMonthStartStr = `${nextYear}-${paddedNextMonth}-01T00:00:00.000-03:00`

  const allSessions: MonthlyHistoryRow[] = []
  let offset = 0
  const pageSize = 1000

  while (true) {
    const { data, error } = await supabase
      .from("study_history")
      .select(
        `
        *,
        disciplines ( id, name, area )
      `,
      )
      .eq("user_id", userId)
      .gte("started_at", startStr)
      .lt("started_at", nextMonthStartStr)
      .order("started_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1)

    if (error) throw new Error("Erro ao buscar histórico mensal: " + error.message)
    if (!data || data.length === 0) break

    allSessions.push(...data)

    if (data.length < pageSize) break
    offset += pageSize
  }

  // A1: o filtro do calendário usa o id canônico da lista; sessão gravada
  // no alias precisa casar com ele (nome exibido também é o da canônica).
  // A edição busca a linha completa à parte, então nada aqui altera o banco.
  const identityResult = await loadDisciplineIdentity(
    supabase,
    userId,
    allSessions.map((row) => row.discipline_id).filter((id): id is string => !!id),
  )
  const identity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data
  return allSessions.map((row) => {
    if (!row.discipline_id) return row
    const root = canonicalIdOf(identity, row.discipline_id)
    if (root === row.discipline_id) return row
    return {
      ...row,
      discipline_id: root,
      // Sem disciplina na linha, normaliza para null (nunca undefined:
      // a tela distingue "sem disciplina" de campo ausente).
      disciplines: row.disciplines
        ? { ...row.disciplines, id: root, name: identityDisplayName(identity, root, row.disciplines.name ?? root) }
        : null,
    }
  })
}
