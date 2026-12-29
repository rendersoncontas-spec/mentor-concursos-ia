"use server"

import { activeReviewItemsOnly } from "@/application/review-engine/review.repository"
import { loadDisciplineIdentity } from "@/application/disciplines/discipline-identity.loader"
import { getEditalTopicsForUser } from "@/application/disciplines/disciplines.service"
import { readSimuladoRecords } from "@/application/simulados/simulado-records.read"
import { EMPTY_DISCIPLINE_IDENTITY, type DisciplineIdentitySnapshot } from "@/domain/disciplines/discipline-identity"
import type { SimuladoRecord } from "@/domain/simulados/types"
import { createClient } from "@/infrastructure/supabase/server"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"
import { getEffectiveUserId } from "@/application/admin/auth-guard"
import { isMaintenanceMode } from "@/lib/maintenance"
import { fetchAllPagesInParallel, type PageResult } from "@/lib/parallel-pagination"
import {
  sanitizeAttempt,
  sanitizeDisciplineMeta,
  sanitizeUserDiscipline,
  sanitizeReviewItem,
  type SessionRecord,
  type QuestionAttemptRecord,
  type DisciplineMeta,
  type UserDisciplineInput,
  type ReviewItemRow,
  type ActivePlan,
} from "./engine/stats-engine"
import { canonicalizeStatisticsInput, collectStatisticsDisciplineIds } from "./statistics-identity"
import { isPlanInActiveTargetScope, isUserDisciplineInScope } from "./data-scope"
import { toStudySessions } from "./study-sessions-read"
import {
  statisticsSessionAggregates,
  windowStatisticsRecords,
  type StatisticsWindowInfo,
} from "./statistics-window"
import { resolveWeekStartDay } from "@/lib/study-time-calculator"

// ─── Cache em memória (TTL 5 minutos) ──────────────────────────────────────
// Invalidação explícita via invalidateStatisticsCenterCache() após mutações,
// então 5 min de TTL não serve dado obsoleto em fluxo normal.
// A1 (fechamento): a chave é usuário + concurso ATIVO. O payload depende do
// concurso (disciplinas/edital e o plano ativo dele); chaveado só pelo
// usuário, trocar de concurso servia o payload do anterior por até 5 min
// (Estatísticas e Mentor). Com a chave composta, cada concurso mantém seu
// cache legítimo e nenhum caminho de troca (dashboard, criar/ativar/
// arquivar/excluir concurso) vaza o payload alheio.
interface CacheEntry {
  at: number
  payload: StatisticsCenterPayload
}

const TTL_MS = 5 * 60 * 1000
const cache = new Map<string, CacheEntry>()

function statisticsCacheKey(userId: string, activeTargetId: string | null): string {
  return `${userId}::${activeTargetId ?? "sem-concurso"}`
}

export interface StatisticsCenterPayload {
  sessions: SessionRecord[]
  /**
   * Tentativas de questões. `null` = a leitura FALHOU (Fase I.8). Antes, erro
   * virava `[]` e a página dizia "Sem questões registradas no período" — a mesma
   * tela de quem nunca respondeu questão nenhuma.
   */
  attempts: QuestionAttemptRecord[] | null
  /**
   * Disciplinas do aluno e o status de cada uma no edital. As duas saem da mesma
   * consulta, então falham juntas: `null` = a leitura falhou (Fase I.8); `[]` =
   * o banco respondeu e o aluno não tem disciplinas cadastradas.
   */
  disciplines: DisciplineMeta[] | null
  userDisciplines: UserDisciplineInput[] | null
  /**
   * Itens de revisão ativos. `null` = a leitura FALHOU (Fase I.6, achado M3):
   * antes, erro virava lista vazia e a página dizia "Sem revisões". Lista vazia
   * agora significa só uma coisa: o aluno não tem itens.
   */
  reviewItems: ReviewItemRow[] | null
  /** Revisões respondidas nos últimos 30 dias. `null` = a leitura falhou. */
  reviewsCompletedLast30: number | null
  activePlan: ActivePlan | null
  /**
   * `true` quando a leitura do plano falhou (Fase I.8). Sem isto, `activePlan:
   * null` significava ao mesmo tempo "não tem plano ativo" e "não deu para
   * consultar o plano", e a tela afirmava a primeira das duas.
   */
  activePlanError: boolean
  /**
   * Dia em que a semana começa, por preferência do aluno. `null` = a preferência
   * não pôde ser lida (Fase I.8) — diferente de "nunca configurou", que é o
   * domingo padrão do produto.
   */
  weekStartDay?: number | null
  /**
   * G2.13 — simulados externos registrados (matérias já na identidade
   * canônica). `null` = a leitura falhou; `[]` = nenhum simulado.
   */
  simulados?: SimuladoRecord[] | null
  /**
   * G2.13 — identidade canônica usada para montar o payload (alias → canônica,
   * nome exibido, aliases somados). Todos os `disciplineId` do payload JÁ estão
   * na identidade canônica; a tela usa isto só para rótulos e para resolver um
   * filtro que chegue com id de alias.
   */
  identity?: DisciplineIdentitySnapshot
  /**
   * Fase A1 — truncamento de leitura: `true` quando a leitura bateu no
   * limite de segurança e registros ficaram fora. Sem isto, número parcial
   * era exibido como total. A tela avisa e a exportação carrega o aviso.
   */
  sessionsTruncated?: boolean
  attemptsTruncated?: boolean
  sessionsLimit?: number
  attemptsLimit?: number
  /**
   * Janela inicial (payload enxuto): quando presente, `sessions`/`attempts`
   * trazem só os registros da janela (90 dias + semana atual) e
   * `window.complete` diz se isso já é o histórico inteiro. Ausente/`null`
   * = histórico completo carregado. Ver statistics-window.ts.
   */
  window?: StatisticsWindowInfo | null
  /** Disciplinas distintas de TODAS as sessões (opções de filtro/rótulos). */
  sessionDisciplines?: DisciplineMeta[]
  /** Tipos de estudo distintos de TODAS as sessões (opções de filtro). */
  sessionStudyTypes?: string[]
  /** Total de sessões carregadas, antes de qualquer recorte de janela. */
  totalSessions?: number
}

// Limite de segurança: 50.000 sessões carregadas por usuário (muito acima do
// uso normal; evita que alguém com volumes astronômicos prejudique o servidor).
const SESSIONS_LIMIT = 50_000
// Tentativas de questões: limitamos às mais recentes para manter o payload
// enxuto; a acurácia reflete a janela carregada (documentado na coleção).
const ATTEMPTS_LIMIT = 50000

type Supabase = Awaited<ReturnType<typeof createClient>>

interface UserDisciplineRow {
  discipline_id: string | null
  status: string | null
  target_id?: string | null
  disciplines?: { id: string; name: string; area: string | null } | { id: string; name: string; area: string | null }[] | null
}

// Prioridade de linha: concurso ativo > linha sem concurso (target NULL) > outros.
function rankUserDisciplineRow(row: UserDisciplineRow, activeTargetId: string | null): number {
  const tid = row.target_id ?? null
  if (activeTargetId && tid === activeTargetId) return 2
  if (tid === null) return 1
  return 0
}

// Uma disciplina por usuário no payload: ordena com o concurso ativo em primeiro
// lugar e mantém apenas a primeira ocorrência de cada discipline_id.
function dedupeUserDisciplines(rows: UserDisciplineRow[], activeTargetId: string | null): UserDisciplineRow[] {
  const sorted = activeTargetId
    ? [...rows].sort((a, b) => rankUserDisciplineRow(b, activeTargetId) - rankUserDisciplineRow(a, activeTargetId))
    : [...rows]
  const seen = new Set<string>()
  return sorted.filter((r) => {
    if (!r.discipline_id || seen.has(r.discipline_id)) return false
    seen.add(r.discipline_id)
    return true
  })
}

export async function invalidateStatisticsCenterCache(userId?: string): Promise<void> {
  if (!userId) {
    cache.clear()
    return
  }
  // Apaga TODAS as chaves do usuário (uma por concurso): mutação de dado
  // vale para qualquer concurso que ele venha a ativar em seguida.
  const prefix = `${userId}::`
  for (const key of cache.keys()) {
    if (key === userId || key.startsWith(prefix)) cache.delete(key)
  }
}

/**
 * Plano de estudo ativo.
 *
 * Fase I.8: o retorno passou a ser `{ plan } | null`, com o `null` EXTERNO
 * significando "a consulta falhou". Antes as três leituras aqui dentro
 * descartavam o `error` e qualquer falha saía como `null`, indistinguível de
 * "este aluno não tem plano ativo" — e a tela afirmava justamente isso.
 *
 * As três contam como falha: sem `study_plans` não se sabe se há plano; sem
 * `study_plan_items` não dá para montar a grade; e sem `profiles` a meta semanal
 * cairia silenciosamente na soma dos blocos, exibindo um número diferente do que
 * o aluno configurou sob o rótulo "Meta semanal".
 *
 * A1 (frente planos) — ESCOPO DO CONCURSO ATIVO: o plano exibido em
 * Estatísticas e no Mentor (que consome este mesmo payload) tem que ser o
 * plano ativo DO CONCURSO ATIVO, como o Planejamento já fazia
 * (`fetchActivePlanInScope` em study-plan.service). Antes esta leitura
 * ignorava `target_id`: trocar de concurso mantinha o plano do concurso
 * anterior como se fosse o atual. Plano legado sem vínculo
 * (`target_id` NULL) continua valendo; plano de outro concurso retorna
 * `{ plan: null }` — estado vazio honesto ("sem plano ativo" para o
 * concurso atual), nunca o plano alheio e nunca erro. A leitura do
 * concurso ativo conta como falha: sem ela não dá para saber se o plano
 * é do concurso atual, e exibi-lo mesmo assim seria o vazamento de novo.
 */
async function fetchActivePlan(
  supabase: Supabase,
  userId: string,
): Promise<{ plan: ActivePlan | null } | null> {
  // G1.8: perfil e concurso ativo só dependem de userId — buscam em
  // paralelo com o plano. Ordem de checagem de erro: plano → concurso
  // ativo (escopo) → itens → perfil.
  const [
    { data: plan, error: planError },
    { data: profile, error: profileError },
    { data: activeTarget, error: activeTargetError },
  ] = await Promise.all([
    supabase
      .from("study_plans")
      .select("id, active, target_id")
      .eq("user_id", userId)
      .eq("active", true)
      .order("generated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("profiles")
      .select("weekly_study_hours, weekly_questions_goal, weekly_study_days_goal")
      .eq("id", userId)
      .maybeSingle(),
    supabase
      .from("user_targets")
      .select("id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle(),
  ])

  if (planError) {
    console.error("[ESTATISTICAS] Erro ao carregar o plano ativo:", planError)
    return null
  }
  if (!plan) return { plan: null }
  if (activeTargetError) {
    console.error("[ESTATISTICAS] Erro ao carregar o concurso ativo do plano:", activeTargetError)
    return null
  }
  // A1: plano ativo de outro concurso não é o plano do concurso atual.
  const planTargetId = typeof plan.target_id === "string" ? plan.target_id : null
  if (!isPlanInActiveTargetScope(planTargetId, activeTarget?.id ?? null)) {
    return { plan: null }
  }

  const { data: items, error: itemsError } = await supabase
    .from("study_plan_items")
    .select("day_of_week, duration_minutes, discipline_id")
    .eq("study_plan_id", plan.id)

  if (itemsError) {
    console.error("[ESTATISTICAS] Erro ao carregar os blocos do plano:", itemsError)
    return null
  }

  const planItems = (items ?? [])
    .map((it) => ({
      dayOfWeek: Number(it.day_of_week) || 0,
      durationMinutes: Number(it.duration_minutes) || 0,
      disciplineId: it.discipline_id ?? null,
    }))
    .filter((it) => it.durationMinutes > 0)

  // Plano sem nenhum bloco com duração é, para esta tela, o mesmo que não ter
  // plano: não há grade para comparar com o realizado.
  if (planItems.length === 0) return { plan: null }

  // Metas do perfil (vieram em paralelo com o plano acima — G1.8).
  if (profileError) {
    console.error("[ESTATISTICAS] Erro ao carregar as metas do perfil:", profileError)
    return null
  }

  // Carga semanal em HORAS:
  // Se o usuário tem weekly_study_hours no perfil (ex: 25h), usamos esse valor exato.
  // Caso contrário, calculamos pela soma dos minutos dos blocos convertida para horas (ex: 1260m / 60 = 21h).
  const totalItemMinutes = planItems.reduce((acc, it) => acc + it.durationMinutes, 0)
  const calculatedHours = totalItemMinutes > 0 ? Math.round(totalItemMinutes / 60) : null
  const hasConfiguredHours = (profile?.weekly_study_hours ?? 0) > 0
  const weeklyHours = hasConfiguredHours
    ? profile?.weekly_study_hours
    : calculatedHours

  return {
    plan: {
      weeklyHours: weeklyHours && weeklyHours > 0 ? weeklyHours : null,
      // S1.3 — origem da meta (vocabulário do Planejamento): perfil = configured,
      // derivada dos itens = suggested. Erro de perfil já retornou null acima.
      weeklyHoursSource: hasConfiguredHours ? "configured" : "suggested",
      weeklyQuestions: profile?.weekly_questions_goal ?? null,
      weeklyDays: profile?.weekly_study_days_goal ?? null,
      items: planItems,
    },
  }
}

// ─── Leituras do payload (Fase F: executadas em paralelo) ───────────────────
// O corpo de cada função é o bloco que antes ficava em sequência dentro de
// getStatisticsCenterAction, com o mesmo tratamento de erro.

// Fase F.3 (performance): `mapSessionRow` (study-sessions-read.ts) só usa
// estas 6 chaves de `metadata` para montar um SessionRecord — o restante do
// objeto (ex.: linha bruta de importação) nunca é lido pelo motor de
// estatísticas nem pela tela (conferido: nenhum `.metadata` fora daqui, nenhum
// `.notes` em src/features/statistics ou no motor). O banco devolve cada
// chave pelo caminho JSON (`metadata->chave`), em vez do objeto inteiro, e
// `notes` deixou de ser selecionado — mesmo padrão já usado pelo Dashboard
// (Fase F.2, `getStudyHistoryForAnalytics` com `metadataKeys`). Nenhum número
// muda: as mesmas 6 chaves chegam com os mesmos valores a `sanitizeSession`.
const SESSION_METADATA_KEYS = [
  "pages_read",
  "questions_answered",
  "questions_correct",
  "flashcards_reviewed",
  "topic_name",
  "focus_percentage",
] as const

const SESSION_METADATA_SELECT = SESSION_METADATA_KEYS.map((k) => `meta_${k}:metadata->${k}`).join(", ")

const SESSION_SELECT = `
        id, discipline_id, started_at, finished_at, duration_minutes,
        active_minutes, paused_minutes, planned_minutes,
        completed, interrupted, energy_level, difficulty, focus_score,
        study_type, study_source, origin_source, ${SESSION_METADATA_SELECT},
        disciplines ( id, name, area )
      `

// 1. Sessões de estudo (a fonte primária de dados).
//    Carregamos TODAS as sessões do usuário (sem filtro de data) para
//    permitir o período "Tudo" nas Estatísticas — o filtro acontecerá no
//    cliente. Paginamos porque o PostgREST limita ~1000 linhas por
//    requisição; Fase F: páginas em paralelo após a primeira (que traz a
//    contagem) e "id" desempatando started_at iguais entre páginas.
//
//    Fase I.7: esta leitura devolve `null` quando a consulta FALHA, e nunca uma
//    lista. O motivo é mais forte do que o padrão geral de erro-não-é-zero: a
//    paginação devolve, junto com o erro, as páginas que já tinham chegado. Com
//    o comportamento anterior, uma falha na 3ª de 12 páginas produzia um
//    histórico PARCIAL que a página tratava como completo — total de horas,
//    sequência de dias, mapa de calor e horas por disciplina todos menores do
//    que a realidade, sem nenhum aviso. Lista vazia agora significa uma coisa
//    só: o banco respondeu e o aluno não tem sessões registradas.
async function loadSessions(supabase: Supabase, userId: string, truncation?: { sessionsTruncated: boolean }): Promise<SessionRecord[] | null> {
  try {
    const { data: rows, error } = await fetchAllPagesInParallel<Record<string, unknown>>(
      async (from, to, withCount) => {
        const { data, error, count } = await supabase
          .from("study_history")
          .select(SESSION_SELECT, withCount ? { count: "exact" } : undefined)
          .eq("user_id", userId)
          .order("started_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to)
        const typedRows = data as Array<Record<string, unknown>> | null
        // Fase F.3: remonta `metadata` a partir das chaves `meta_*` que o
        // PostgREST devolveu, no mesmo formato que mapSessionRow já esperava
        // quando a coluna inteira era selecionada.
        if (typedRows) {
          for (const row of typedRows) {
            const metadata: Record<string, unknown> = {}
            for (const k of SESSION_METADATA_KEYS) {
              const value = row[`meta_${k}`]
              if (value !== null && value !== undefined) metadata[k] = value
              delete row[`meta_${k}`]
            }
            row["metadata"] = metadata
          }
        }
        return { data: typedRows, error, count } as PageResult<Record<string, unknown>>
      },
      // Fase A1: uma linha sentinela além do limite detecta o corte com
      // exatidão (exatamente no limite, sem sobra, não é truncamento).
      { pageSize: 1000, maxRows: SESSIONS_LIMIT + 1, perfLabel: "study_history.estatisticas" },
    )
    if (error) console.error("[ESTATISTICAS] Erro ao carregar study_history:", error)
    if (truncation) truncation.sessionsTruncated = !error && rows.length > SESSIONS_LIMIT
    // A decisão erro-não-é-lista mora em toStudySessions (regra única, testada
    // por comportamento): erro → null, inclusive descartando páginas parciais.
    return toStudySessions({ data: rows.slice(0, SESSIONS_LIMIT), error })
  } catch (err) {
    console.error("[ESTATISTICAS] Falha em study_history:", err)
    return null
  }
}

/**
 * 2. Tentativas de questões (disciplina vem do join com questions).
 *
 * Fase I.8: devolve `null` quando a leitura falha. Antes, o erro era registrado
 * no console e a função devolvia `[]` — a página mostrava "Sem questões
 * registradas no período" e a acurácia sumia, exatamente como para quem nunca
 * respondeu questão. `[]` agora significa só: o banco respondeu e não há
 * tentativa registrada.
 */
async function loadAttempts(
  supabase: Supabase,
  effectiveUserId: string,
  truncation?: { attemptsTruncated: boolean },
): Promise<QuestionAttemptRecord[] | null> {
  let attempts: QuestionAttemptRecord[] | null = null
  try {
    // Fase F.1: `.limit(ATTEMPTS_LIMIT)` não passava de 1.000 (corte do
    // PostgREST). Agora paginado até o teto pretendido, mais recentes primeiro.
    const { data: rawAttempts, error: attemptsError } = await fetchAllRowsPaged<{
      id: string
      correct: boolean
      answered_at: string
      attempt_source: string | null
      questions: { discipline_id: string | null } | { discipline_id: string | null }[] | null
    }>(
      (withCount) =>
        supabase
          .from("question_attempts")
          .select("id, correct, answered_at, attempt_source, questions ( discipline_id )", countOption(withCount))
          .eq("user_id", effectiveUserId),
      [
        { column: "answered_at", ascending: false },
        { column: "id", ascending: false },
      ],
      // Fase A1: linha sentinela além do limite, como nas sessões.
      { maxRows: ATTEMPTS_LIMIT + 1 },
    )

    if (!attemptsError) {
      if (truncation) {
        truncation.attemptsTruncated = (rawAttempts ?? []).length > ATTEMPTS_LIMIT
      }
      attempts = (rawAttempts ?? [])
        .slice(0, ATTEMPTS_LIMIT)
        .map((row) => {
          const q = Array.isArray(row.questions) ? row.questions[0] : row.questions
          return sanitizeAttempt({
            id: row.id,
            // S1.3: question_id NÃO é selecionado (nenhum consumidor downstream
            // de estatísticas o utiliza — engine/view usam id/correct/
            // answeredAt/disciplineId/attemptSource). Mantido null por contrato.
            question_id: null,
            discipline_id: q?.discipline_id ?? null,
            correct: row.correct,
            answered_at: row.answered_at,
            attempt_source: row.attempt_source ?? null,
          })
        })
        .filter((a): a is QuestionAttemptRecord => a !== null)
    } else {
      console.error("[ESTATISTICAS] Erro ao carregar question_attempts:", attemptsError)
    }
  } catch (err) {
    console.error("[ESTATISTICAS] Falha em question_attempts:", err)
  }
  return attempts
}

/**
 * 3. Registro de disciplinas + user_disciplines (status do edital).
 *
 * Fase I.8: `null` quando a leitura falha — e as duas listas falham juntas
 * porque saem da mesma consulta. Antes, o erro devolvia duas listas vazias e a
 * cobertura do edital dizia "Adicione um concurso (edital)" a quem já tem
 * edital cadastrado.
 *
 * A falha NÃO derruba a página: os nomes de disciplina exibidos nas demais
 * seções vêm do join das próprias sessões, então só a seção que é sobre o
 * edital fica indisponível.
 */
async function loadDisciplines(
  supabase: Supabase,
  effectiveUserId: string,
): Promise<{ userDisciplines: UserDisciplineInput[]; disciplines: DisciplineMeta[] } | null> {
  let userDisciplines: UserDisciplineInput[] = []
  let disciplines: DisciplineMeta[] = []
  let lida = false
  try {
    // Concurso ativo e user_disciplines são independentes: saem juntos.
    const loadActiveTargetId = async (): Promise<string | null> => {
      try {
        const { data: activeTarget } = await supabase
          .from("user_targets")
          .select("id")
          .eq("user_id", effectiveUserId)
          .eq("is_active", true)
          .limit(1)
          .maybeSingle()
        return activeTarget?.id ?? null
      } catch {
        return null
      }
    }

    const [activeTargetId, { data: userDisciplineRows, error: udError }] = await Promise.all([
      loadActiveTargetId(),
      supabase
        .from("user_disciplines")
        .select("discipline_id, status, target_id, disciplines ( id, name, area )")
        .eq("user_id", effectiveUserId),
    ])

    if (!udError) {
      // P0-1: mesmo escopo de Dashboard/Disciplinas/Edital — com concurso
      // ativo, só disciplinas dele. Linhas legadas sem concurso (target_id
      // nulo) inflavam a contagem aqui (33–34 contra 7 nas outras telas).
      const scopedRows = (userDisciplineRows ?? []).filter((row) =>
        isUserDisciplineInScope(row.target_id, activeTargetId),
      )
      const rows = dedupeUserDisciplines(scopedRows, activeTargetId)
      userDisciplines = rows
        .map((row) => sanitizeUserDiscipline({ discipline_id: row.discipline_id, status: row.status }))
        .filter((u): u is UserDisciplineInput => u !== null)

      // P0-1: cobertura real de tópicos do concurso ativo (fonte única
      // compartilhada com Edital/Disciplinas/Dashboard).
      try {
        const editalData = await getEditalTopicsForUser(supabase, effectiveUserId)
        const coverageByDiscipline = new Map(
          editalData.coverage.byDiscipline.map((item) => [item.disciplineId, item]),
        )
        const topicsTotalByDiscipline = new Map(
          editalData.disciplines.map((item) => [item.disciplineId, item.topics.length]),
        )
        userDisciplines = userDisciplines.map((u) => {
          const coverage = coverageByDiscipline.get(u.disciplineId)
          const topicsTotal = coverage?.topicsTotal ?? topicsTotalByDiscipline.get(u.disciplineId) ?? 0
          if (topicsTotal <= 0) return u
          return {
            ...u,
            topicsTotal,
            topicsCompleted: coverage?.topicsCompleted ?? 0,
          }
        })
      } catch (err) {
        console.error("[ESTATISTICAS] Cobertura de tópicos indisponível:", err)
      }

      disciplines = rows
        .map((row) => {
          const disc = Array.isArray(row.disciplines) ? row.disciplines[0] : row.disciplines
          return sanitizeDisciplineMeta({
            id: disc?.id ?? row.discipline_id,
            name: disc?.name,
            area: disc?.area,
          })
        })
        .filter((d): d is DisciplineMeta => d !== null)
      lida = true
    } else {
      console.error("[ESTATISTICAS] Erro ao carregar user_disciplines:", udError)
    }
  } catch (err) {
    console.error("[ESTATISTICAS] Falha em user_disciplines:", err)
  }
  return lida ? { userDisciplines, disciplines } : null
}

async function loadReviewItems(
  supabase: Supabase,
  effectiveUserId: string,
): Promise<ReviewItemRow[] | null> {
  // 4. Itens de revisão (estágio da memória) e itens concluídos em 30 dias.
  //
  // Fase I.6 (M3): `null` quando a consulta não responde. Erro aqui não pode
  // virar "nenhum item de revisão" — é a mesma regra que a Fase I.5 aplicou na
  // página de Revisões, agora neste módulo, que é independente.
  let reviewItems: ReviewItemRow[] | null = null
  try {
    // Fase F.1: paginado (antes 1 requisição cortada em 1.000 linhas).
    //
    // Fase I.3: só itens ATIVOS, pela mesma regra da fila de Revisões
    // (activeReviewItemsOnly). Antes daqui a consulta trazia tudo, então um
    // tópico suspenso ou arquivado saía da fila de Revisões mas continuava
    // contando como "revisão pendente" nas Estatísticas — dois números
    // diferentes para a mesma pergunta. A regra vive num único lugar
    // (review.repository.ts); aqui ela é aplicada, não repetida.
    const { data: reviewRows, error: reviewError } = await fetchAllRowsPaged<{
      id: string
      discipline_id: string | null
      next_review_at: string | null
    }>(
      (withCount) =>
        activeReviewItemsOnly(
          supabase
            .from("review_items")
            .select("id, discipline_id, next_review_at", countOption(withCount))
            .eq("user_id", effectiveUserId),
        ),
      [{ column: "id", ascending: true }],
    )

    if (!reviewError) {
      reviewItems = (reviewRows ?? [])
        .map((row) =>
          sanitizeReviewItem({
            id: row.id,
            discipline_id: row.discipline_id,
            next_review_at: row.next_review_at,
          })
        )
        .filter((r): r is ReviewItemRow => r !== null)
    } else {
      console.error("[ESTATISTICAS] Erro ao carregar review_items:", reviewError)
    }
  } catch (err) {
    console.error("[ESTATISTICAS] Falha em review_items:", err)
  }
  return reviewItems
}

/**
 * Revisões respondidas nos últimos 30 dias. `null` = a contagem falhou.
 *
 * Fase I.6 (M3): esta função nem conferia o `error` do PostgREST — qualquer falha
 * saía como `0` e a página exibia "Concluídas 30d: 0", indistinguível de um aluno
 * que realmente não revisou nada.
 */
async function loadReviewsCompletedLast30(
  supabase: Supabase,
  effectiveUserId: string,
): Promise<number | null> {
  const last30 = new Date()
  last30.setDate(last30.getDate() - 30)
  try {
    const { count, error } = await supabase
      .from("review_history")
      .select("id", { count: "exact", head: true })
      .eq("user_id", effectiveUserId)
      .gte("review_date", last30.toISOString())
    if (error) {
      console.error("[ESTATISTICAS] Erro ao contar revisões dos últimos 30 dias:", error)
      return null
    }
    return count ?? 0
  } catch (err) {
    console.error("[ESTATISTICAS] Falha ao contar revisões dos últimos 30 dias:", err)
    return null
  }
}

async function loadActivePlan(
  supabase: Supabase,
  effectiveUserId: string,
): Promise<{ plan: ActivePlan | null } | null> {
  // 5. Plano de estudo ativo. `null` externo = não foi possível consultar.
  try {
    return await fetchActivePlan(supabase, effectiveUserId)
  } catch (err) {
    console.error("[ESTATISTICAS] Falha no plano de estudo:", err)
    return null
  }
}

/**
 * Dia em que a semana começa, por preferência do aluno.
 *
 * Fase I.8: `null` quando a preferência não pôde ser CONSULTADA. A regra da
 * semana do produto não mudou — quem nunca configurou continua começando no
 * domingo (0). O que mudou é que esse mesmo 0 deixou de ser usado para
 * representar "a consulta falhou": são coisas diferentes, e a tela avisa quando
 * está exibindo o padrão por falta de leitura, não por escolha do aluno.
 */
async function loadWeekStartDay(
  supabase: Supabase,
  effectiveUserId: string,
): Promise<number | null> {
  let weekStartDay = 0
  try {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("week_start_day, preferences")
      .eq("id", effectiveUserId)
      .maybeSingle()

    if (error) {
      console.error("[ESTATISTICAS] Erro ao carregar a preferência de início de semana:", error)
      return null
    }

    const prefs = profile?.preferences as Record<string, unknown> | null
    // Fase 3C: MESMA resolução do Dashboard (resolveWeekStartDay).
    // Antes esta tela também lia a chave legada `primeiroDia`, que o
    // Dashboard ignora — com ela gravada, a "semana" começava num dia
    // aqui e noutro lá, e as questões da semana não batiam.
    weekStartDay = resolveWeekStartDay(
      prefs?.["firstDayOfWeek"],
      typeof profile?.["week_start_day"] === "number" ? profile["week_start_day"] : null,
    )
  } catch (err) {
    console.error("[ESTATISTICAS] Falha ao carregar perfil:", err)
    return null
  }
  return weekStartDay
}

/**
 * G2.13 — simulados externos (mesma leitura da tela de Simulados). `null` =
 * a leitura falhou: a seção de simulados mostra indisponível, o resto segue.
 */
async function loadSimulados(supabase: Supabase, effectiveUserId: string): Promise<SimuladoRecord[] | null> {
  try {
    const { data, error } = await readSimuladoRecords(supabase, effectiveUserId)
    if (error) {
      console.error("[ESTATISTICAS] Erro ao carregar simulados:", error)
      return null
    }
    return data ?? []
  } catch (err) {
    console.error("[ESTATISTICAS] Falha em simulados:", err)
    return null
  }
}

/**
 * Escopo do payload: "initial" recorta sessões/tentativas para a janela da
 * tela inicial (90 dias + semana atual) no servidor; "full" (padrão, para
 * os demais consumidores como o Mentor) entrega o histórico inteiro. O
 * cache guarda sempre o payload completo — o recorte é só na entrega, com
 * o "agora" da entrega, então uma janela nunca nasce vencida do cache.
 */
export type StatisticsCenterScope = "initial" | "full"

function applyStatisticsScope(
  payload: StatisticsCenterPayload,
  scope: StatisticsCenterScope,
): StatisticsCenterPayload {
  if (scope === "full") return { ...payload, window: null }
  const windowed = windowStatisticsRecords(
    payload.sessions,
    payload.attempts,
    new Date(),
    payload.weekStartDay ?? 0,
  )
  return {
    ...payload,
    sessions: windowed.sessions,
    attempts: windowed.attempts,
    window: windowed.window,
  }
}

export async function getStatisticsCenterAction(
  scope: StatisticsCenterScope = "full",
): Promise<{
  data: StatisticsCenterPayload | null
  error: string | null
  cached: boolean
}> {
  if (isMaintenanceMode()) {
    return { data: null, error: "Sistema temporariamente indisponível.", cached: false }
  }

  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)

    if (!effectiveUserId) {
      return { data: null, error: "Usuário não autenticado.", cached: false }
    }

    // A1 (fechamento): o concurso ativo faz parte da chave (ver topo do
    // arquivo). Sem conseguir lê-lo, não dá para saber de qual concurso um
    // payload guardado seria: o cache é ignorado nesta chamada (nem lê,
    // nem grava) e as leituras do payload tratam o erro como já tratavam.
    const { data: activeTarget, error: activeTargetError } = await supabase
      .from("user_targets")
      .select("id")
      .eq("user_id", effectiveUserId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle()
    const cacheKey = activeTargetError
      ? null
      : statisticsCacheKey(effectiveUserId, activeTarget?.id ?? null)
    const cached = cacheKey ? cache.get(cacheKey) : undefined
    const nowMs = Date.now()
    if (cached && nowMs - cached.at < TTL_MS) {
      return { data: applyStatisticsScope(cached.payload, scope), error: null, cached: true }
    }

    // Fase F (performance): as 5 leituras abaixo são independentes entre si e
    // rodavam uma depois da outra (≈11 idas e voltas ao banco em fila: 3
    // páginas de sessões → tentativas → concurso ativo → disciplinas →
    // revisões → contagem de revisões → plano (2–3) → perfil). Agora saem
    // todas juntas. Cada bloco mantém exatamente o mesmo tratamento de erro de
    // antes (registra e segue com o valor padrão), então o payload é o mesmo.
    const truncation = { sessionsTruncated: false, attemptsTruncated: false }
    const [sessions, attempts, disciplineData, reviewItems, reviewsCompletedLast30, activePlan, weekStartDay, simulados] =
      await Promise.all([
        loadSessions(supabase, effectiveUserId, truncation),
        loadAttempts(supabase, effectiveUserId, truncation),
        loadDisciplines(supabase, effectiveUserId),
        loadReviewItems(supabase, effectiveUserId),
        loadReviewsCompletedLast30(supabase, effectiveUserId),
        loadActivePlan(supabase, effectiveUserId),
        loadWeekStartDay(supabase, effectiveUserId),
        loadSimulados(supabase, effectiveUserId),
      ])
    // Fase I.8: as duas listas de disciplina saem da mesma consulta; `null`
    // externo é falha de leitura, e nesse caso as duas ficam indisponíveis.
    const userDisciplines = disciplineData?.userDisciplines ?? null
    const disciplines = disciplineData?.disciplines ?? null

    // Fase I.7: as sessões de estudo são a fonte primária da página inteira —
    // horas, sequência, disciplinas, evolução e prioridades saem daí. Se essa
    // leitura falhou, não existe página de estatísticas verdadeira para montar:
    // devolvemos erro (a tela já tem o estado "Não foi possível carregar suas
    // estatísticas" com botão de tentar novamente) em vez de uma página cheia de
    // números menores do que a realidade. E, principalmente, NÃO gravamos no
    // cache: um payload de falha ficaria servido por 5 minutos.
    if (sessions === null) {
      return {
        data: null,
        error: "Não foi possível carregar seu histórico de estudos. Tente novamente.",
        cached: false,
      }
    }

    // G2.13: identidade canônica de TODAS as disciplinas do payload numa
    // leitura só (catálogo em lotes + custom_name do aluno), aplicada aqui, na
    // fronteira — o motor e a tela continuam agrupando por `disciplineId`.
    const raw = {
      sessions,
      attempts,
      disciplines,
      userDisciplines,
      reviewItems,
      activePlan: activePlan?.plan ?? null,
      simulados,
    }
    const identityResult = await loadDisciplineIdentity(
      supabase,
      effectiveUserId,
      collectStatisticsDisciplineIds(raw),
    )
    if (identityResult.error) {
      console.error("[ESTATISTICAS] Identidade de disciplinas indisponível:", identityResult.error)
    }
    const identity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data
    const canonical = canonicalizeStatisticsInput(raw, identity)

    const payload: StatisticsCenterPayload = {
      sessions: canonical.sessions,
      attempts: canonical.attempts,
      disciplines: canonical.disciplines,
      userDisciplines: canonical.userDisciplines,
      reviewItems: canonical.reviewItems,
      reviewsCompletedLast30,
      activePlan: canonical.activePlan,
      activePlanError: activePlan === null,
      simulados: canonical.simulados,
      identity,
      weekStartDay,
      sessionsTruncated: truncation.sessionsTruncated,
      attemptsTruncated: truncation.attemptsTruncated,
      sessionsLimit: SESSIONS_LIMIT,
      attemptsLimit: ATTEMPTS_LIMIT,
      // Agregados do histórico inteiro para as opções de filtro da tela
      // não encolherem quando o payload sai recortado na janela inicial.
      ...statisticsSessionAggregates(canonical.sessions),
    }

    // Fase I.8: o cache guarda snapshot ÍNTEGRO, nunca degradado. Um payload em
    // que alguma leitura falhou é entregue ao aluno com os estados de erro
    // corretos, mas não é gravado: se ficasse no cache, o "Tentar novamente"
    // devolveria a mesma falha por 5 minutos, mesmo com o banco já respondendo.
    const integro =
      payload.attempts !== null &&
      payload.disciplines !== null &&
      payload.userDisciplines !== null &&
      payload.reviewItems !== null &&
      payload.reviewsCompletedLast30 !== null &&
      !payload.activePlanError &&
      payload.weekStartDay !== null &&
      payload.simulados !== null &&
      // Sem a identidade, aliases saem separados: entrega, mas não guarda.
      !identityResult.error

    if (integro && cacheKey) cache.set(cacheKey, { at: nowMs, payload })
    return { data: applyStatisticsScope(payload, scope), error: null, cached: false }
  } catch (error) {
    return { data: null, error: (error as { message?: string })?.message ?? "Erro inesperado.", cached: false }
  }
}