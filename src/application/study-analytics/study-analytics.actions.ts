"use server"

import { createClient } from "@/infrastructure/supabase/server"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"
import { getEffectiveUserId } from "@/application/admin/auth-guard"
import { getStudyHistoryForAnalytics, AnalyticsEngine } from "./study-analytics.service"
import { isMaintenanceMode } from "@/lib/maintenance"
import type { StudyHistory } from "@/domain/study-history/study-history.types"
import { resolveWeekStartDay } from "@/lib/study-time-calculator"
import { isFutureSession, rankingPeriodRange } from "@/application/ranking/ranking-period"
import { clampCount, combineQuestionTotals, percentOf, sessionMinutes } from "./metrics"
import { validateAvatarUrl } from "@/application/profile/profile-validation"
import { formatRankingDisplayName } from "@/features/ranking/lib/ranking-display"
import { initialsForName } from "@/lib/initials"
import { UserFacingError, logServerError, safeErrorMessage } from "@/lib/safe-error"
import { isPublicProfileEnabled } from "@/application/ranking/public-study-profile.utils"

type Supabase = Awaited<ReturnType<typeof createClient>>

export type RankingPeriod = 'today' | 'this_week' | 'last_week' | 'this_month' | 'general'

interface RankingEntry {
  rank: number
  id: string
  name: string
  avatar: string
  targetContest: string
  hours: string
  totalMinutes: number
  questions: number
  pages: number
  initials: string
  bgColor: string
  hasActivity: boolean
}

type RankingRowLike = Record<string, unknown>

const bgColors = ['bg-blue-600', 'bg-emerald-600', 'bg-purple-600', 'bg-amber-600', 'bg-rose-600', 'bg-indigo-600']

// Cast seguro de campo numérico do ranking (A0 item 4): valores vindos
// de metadata JSON (questions_answered/pages_read) ou da RPC podem estar
// gravados como "abc", null, objeto, NaN ou negativo. Número finito >= 0
// e string numérica simples passam; qualquer outra coisa vira 0
// (ignorado), sem propagar NaN para ordenação/exibição de todos.
// A1 (fechamento): o valor que passa pelo cast é clampado pela fonte
// única (metrics.ts: contagem inteira >= 0, fracionário arredonda) —
// antes o ranking somava frações que as outras telas arredondavam.
// Todos os usos neste arquivo são contagens/minutos/posições (>= 0).
function toNumber(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? clampCount(value) : 0
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) return 0
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) && parsed > 0 ? clampCount(parsed) : 0
  }
  return 0
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value) return value
  }
  return ''
}

function formatHours(mins: number): string {
  if (!Number.isFinite(mins) || mins <= 0) return '0min'
  const h = Math.floor(mins / 60)
  const m = Math.round(mins % 60)
  if (h === 0) return `${m}min`
  if (m === 0) return `${h}h`
  return `${h}h ${m}min`
}

// Fase 1 (ranking seguro): iniciais SEMPRE recomputadas pela fonte
// única (src/lib/initials.ts — primeira + última palavra) a partir do
// nome exibido. As iniciais da RPC (primeira + segunda palavra) são
// ignoradas: servidor e tela divergiam ("Maria da Silva" virava MD
// num lugar e MS no outro). O sufixo "(Você)" é rótulo, não nome.
function initialsFor(name: string): string {
  const clean = name.replace(/\s*\(você\)\s*$/i, "").trim()
  return initialsForName(formatRankingDisplayName(clean))
}

// Foto do ranking passa pela MESMA validação da A3 (data URL validada,
// bucket avatars no caminho do dono ou Google), com o id do DONO da
// foto — nunca o do espectador. URL legada fora da regra vira iniciais,
// sem afrouxar nada. Causa do avatar sumido (22/12/2026): a RPC
// get_global_ranking devolvia avatar_url sempre NULL e o enriquecimento
// lia profiles direto, onde a RLS só deixa ver o próprio perfil.
function safeRankingAvatar(ownerId: string, value: unknown): string {
  if (!ownerId || typeof value !== 'string' || !value) return ''
  const result = validateAvatarUrl(value, {
    userId: ownerId,
    supabaseUrl: process.env['NEXT_PUBLIC_SUPABASE_URL'],
  })
  return result.ok && result.value ? result.value : ''
}

// Normaliza o retorno da RPC para o shape esperado pelo cliente (RankingStudent).
// A RPC devolve snake_case (user_id, avatar_url, bg_color, questions_count,
// pages_count, hours_formatted) e versões antigas omitem hasActivity.
function normalizeRankingList(rows: unknown): RankingEntry[] {
  if (!Array.isArray(rows)) return []
  return rows
    .filter((row): row is RankingRowLike => !!row && typeof row === 'object')
    .map((row, idx) => {
      const name = formatRankingDisplayName(firstString(row['name'], row['display_name']))
      // Bug: userStats.tempo/questoes/paginas da RPC get_global_ranking vêm
      // com a chave 'totalMinutes' (camelCase), enquanto as listas
      // rankingTempo/rankingQuestions/rankingPages vêm com 'total_minutes'
      // (snake_case, de to_jsonb(r) direto). Sem o fallback, o totalMinutes
      // do PRÓPRIO usuário (userStats.*) sempre virava 0 — o texto "Xh Ymin"
      // continuava certo (vem pronto do backend em 'hours'), mas qualquer
      // cálculo numérico com esse valor (vantagem sobre o 2º, % de progresso
      // nos cards de posição) ficava zerado/errado.
      const totalMinutes = toNumber(row['total_minutes'] ?? row['totalMinutes'])
      const rawHours = row['hours'] ?? row['hours_formatted']

      return {
        rank: toNumber(row['rank'] ?? row['rank_tempo']),
        id: firstString(row['id'], row['user_id']),
        name,
        avatar: safeRankingAvatar(firstString(row['id'], row['user_id']), firstString(row['avatar'], row['avatar_url'])),
        targetContest: firstString(row['targetContest']) || 'Global',
        hours: typeof rawHours === 'string' ? rawHours : formatHours(totalMinutes),
        totalMinutes,
        questions: toNumber(row['questions'] ?? row['questions_count']),
        pages: toNumber(row['pages'] ?? row['pages_count']),
        initials: initialsFor(name),
        bgColor: firstString(row['bgColor'], row['bg_color']) || bgColors[idx % bgColors.length] || 'bg-blue-600',
        hasActivity: typeof row['hasActivity'] === 'boolean' ? row['hasActivity'] : totalMinutes > 0,
      }
    })
}

export async function getUserStatisticsAction(periodDays: number = 365) {
  if (isMaintenanceMode()) return { data: null, error: "Sistema temporariamente indisponível." }
  
  try {
    const supabase = await createClient()
    // S1.3 (caso B): função estritamente pessoal, sem suporte a moderator/admin
    // — usa o usuário efetivo como o restante do domínio.
    const effectiveUserId = await getEffectiveUserId(supabase)

    if (!effectiveUserId) {
      throw new UserFacingError("Usuário não autenticado.")
    }

    const history = await getStudyHistoryForAnalytics(supabase, effectiveUserId, periodDays)
    
    // Calcula agregações
    const context = AnalyticsEngine.createContext(history as unknown as StudyHistory[])
    const baseAggregations = AnalyticsEngine.aggregations.getBase(context)
    const disciplineRanking = AnalyticsEngine.rankings.getDisciplineRanking(context)
    const evolution = AnalyticsEngine.visuals.getEvolutionTimeSeries(context, 7) // Ultimos 7 dias
    
    // Acertos/erros reais (question_attempts) — S1.1: paginação explícita com
    // ORDER BY determinístico (answered_at + id) e erro != vazio. Sem limite
    // bruto: PostgREST cortaria ~1000 e o corte viraria estatística incompleta.
    const attemptsResult = await fetchAllRowsPaged<{ id: string; correct: boolean | null }>(
      (withCount) =>
        supabase
          .from("question_attempts")
          .select("id, correct", countOption(withCount))
          .eq("user_id", effectiveUserId),
      [
        { column: "answered_at", ascending: true },
        { column: "id", ascending: true },
      ],
      { maxRows: 50_000, perfLabel: "question_attempts.user_statistics" },
    )
    if (attemptsResult.error) {
      return { data: null, error: "Não foi possível carregar suas tentativas de questões. Tente novamente." }
    }
    const attempts = attemptsResult.data
    // A1 (fechamento): acertos/erros pela soma única (metrics.ts) —
    // attempts + metadata das sessões, acertos limitados às respondidas
    // em cada sessão. Antes só attempts contavam aqui, e o total divergia
    // de Estatísticas/Dashboard para quem registra questão manual.
    const questionTotals = combineQuestionTotals(
      attempts,
      history.map((session) => session.metadata),
    )
    const totalCorrect = questionTotals.correct
    const totalWrong = questionTotals.wrong
    
    return {
      data: {
        totalMinutes: baseAggregations.totalMinutes,
        totalSessions: baseAggregations.totalSessions,
        disciplineRanking,
        evolution,
        totalCorrect,
        totalWrong,
      },
      error: null
    }
  } catch (error) {
    // Fase 1: erro cru (Postgres/PostgREST/rede) nunca vai ao cliente.
    logServerError("study-analytics.user-statistics", error)
    return {
      data: null,
      error: safeErrorMessage(
        error,
        "Não foi possível carregar suas estatísticas. Tente novamente.",
      ),
    }
  }
}

export async function getGlobalRankingAction(period: RankingPeriod = 'this_week', weekOffset: number = 0) {
  if (isMaintenanceMode()) return { data: null, error: "Sistema temporariamente indisponível." }
  
  try {
    const supabase = await createClient()
    // S1.3 (caso A — mantido de propósito): a identidade aqui é a do OPERADOR
    // real ("Você" no placar + p_current_user_id da RPC). Em modo suporte, o
    // moderador continua se vendo, não o alvo; os dados vêm da RPC/RLS própria.
    const { data: { user: currentUser } } = await supabase.auth.getUser()

    // 1. Usar a RPC que bypassa RLS via SECURITY DEFINER
    const { data: rpcData, error: rpcError } = await supabase
      .rpc('get_global_ranking', {
        p_period: period,
        p_current_user_id: currentUser?.id || null,
        p_week_offset: weekOffset,
      })

    let rankingData: {
      totalParticipants: number
      rankingTempo: RankingEntry[]
      rankingQuestions: RankingEntry[]
      rankingPages: RankingEntry[]
      userStats: {
        tempo: RankingEntry | null
        questoes: RankingEntry | null
        paginas: RankingEntry | null
      }
    } | null = null

    if (!rpcError && rpcData) {
      const rawPayload = Array.isArray(rpcData) ? rpcData[0] : rpcData
      const nestedPayload =
        rawPayload && typeof rawPayload === 'object' && 'result' in rawPayload
          ? (rawPayload as RankingRowLike)['result']
          : rawPayload
      const payload = Array.isArray(nestedPayload) ? nestedPayload[0] : nestedPayload

      if (payload && typeof payload === 'object') {
        const typedPayload = payload as RankingRowLike
        const hasRankingData =
          typedPayload['totalParticipants'] !== undefined ||
          Array.isArray(typedPayload['rankingTempo']) ||
          Array.isArray(typedPayload['rankingQuestions']) ||
          Array.isArray(typedPayload['rankingPages'])

        if (hasRankingData) {
          const rankingTempo = normalizeRankingList(typedPayload['rankingTempo'])
          const rawUserStats =
            typedPayload['userStats'] && typeof typedPayload['userStats'] === 'object'
              ? (typedPayload['userStats'] as RankingRowLike)
              : {}

          rankingData = {
            totalParticipants: toNumber(typedPayload['totalParticipants']) || rankingTempo.length,
            rankingTempo,
            rankingQuestions: normalizeRankingList(typedPayload['rankingQuestions']),
            rankingPages: normalizeRankingList(typedPayload['rankingPages']),
            userStats: {
              tempo: normalizeRankingList(rawUserStats['tempo'] ? [rawUserStats['tempo']] : [])[0] ?? null,
              questoes: normalizeRankingList(rawUserStats['questoes'] ? [rawUserStats['questoes']] : [])[0] ?? null,
              paginas: normalizeRankingList(rawUserStats['paginas'] ? [rawUserStats['paginas']] : [])[0] ?? null,
            },
          }
        }
      }
    }

    if (!rankingData) {
      const fallbackResult = await getRankingViaDirectQuery(supabase, period, currentUser?.id, weekOffset)
      if (fallbackResult.error || !fallbackResult.data) {
        return fallbackResult
      }
      rankingData = fallbackResult.data
    }

    // 2. ENRIQUECER com profiles reais (avatar_url, nickname e preferências de foto/iniciais)
    const allStudentIds = [
      ...rankingData.rankingTempo.map((r) => r.id),
      ...rankingData.rankingQuestions.map((r) => r.id),
      ...rankingData.rankingPages.map((r) => r.id),
      currentUser?.id || '',
    ].filter(Boolean)

    const uniqueUserIds = Array.from(new Set(allStudentIds))

    if (uniqueUserIds.length > 0) {
      const { data: profilesList } = await supabase
        .from('profiles')
        .select('id, name, full_name, nickname, avatar_url, preferences')
        .in('id', uniqueUserIds)

      const profileMap = new Map<
        string,
        {
          id: string
          name: string | null
          full_name: string | null
          nickname: string | null
          avatar_url: string | null
          preferences: Record<string, unknown>
        }
      >()

      profilesList?.forEach((p) => {
        profileMap.set(p.id, {
          id: p.id,
          name: p.name,
          full_name: p.full_name,
          nickname: p.nickname,
          avatar_url: p.avatar_url,
          preferences: (p.preferences as Record<string, unknown>) || {},
        })
      })

      const enrichStudent = (student: RankingEntry | null): RankingEntry | null => {
        if (!student) return null
        const prof = profileMap.get(student.id)
        if (!prof) {
          // Sem perfil legível (RLS), a identidade vem da RPC/fallback,
          // mas as iniciais são sempre recomputadas do nome exibido.
          return { ...student, initials: initialsFor(student.name) }
        }

        const prefs = prof.preferences || {}
        const isUserSelf = currentUser?.id && student.id === currentUser.id
        // Fase 1: perfil privado de terceiro nunca é enriquecido com
        // nome/foto reais (degradação até a migração endurecer a RPC:
        // legado "true"/"yes" ainda entra pela RPC antiga, mas sai
        // daqui genérico). O dono vê o próprio nome/foto.
        if (!isUserSelf && !isPublicProfileEnabled(prefs)) {
          return { ...student, name: "Estudante", avatar: "", initials: "ES" }
        }
        const avatarType = (prefs['avatarType'] as string) || 'foto'
        const nameType = (prefs['nameType'] as string) || 'nome'

        const chosenName = formatRankingDisplayName(
          nameType === 'apelido' && prof.nickname
            ? prof.nickname
            : prof.name || prof.full_name || student.name,
        )

        const displayName = isUserSelf ? `${chosenName} (Você)` : chosenName

        const avatarUrl =
          avatarType === 'iniciais' ? '' : safeRankingAvatar(student.id, prof.avatar_url || student.avatar)

        return {
          ...student,
          name: displayName,
          avatar: avatarUrl,
          initials: initialsFor(chosenName),
        }
      }

      rankingData.rankingTempo = rankingData.rankingTempo.map(enrichStudent) as RankingEntry[]
      rankingData.rankingQuestions = rankingData.rankingQuestions.map(enrichStudent) as RankingEntry[]
      rankingData.rankingPages = rankingData.rankingPages.map(enrichStudent) as RankingEntry[]
      rankingData.userStats = {
        tempo: enrichStudent(rankingData.userStats.tempo),
        questoes: enrichStudent(rankingData.userStats.questoes),
        paginas: enrichStudent(rankingData.userStats.paginas),
      }
    }

    return { data: rankingData, error: null }
  } catch (error) {
    logServerError("study-analytics.global-ranking", error)
    return {
      data: null,
      error: safeErrorMessage(
        error,
        "Não foi possível carregar o ranking agora. Tente novamente em instantes.",
      ),
    }
  }
}

// Fallback: query direta (caso a RPC não esteja disponível no banco).
async function getRankingViaDirectQuery(supabase: Supabase, period: RankingPeriod, currentUserId?: string, weekOffset: number = 0, now: Date = new Date()) {
  // A1 frente ranking: janela única em rankingPeriodRange — semana FIXA
  // segunda–domingo em America/Sao_Paulo (placar global igual para todos;
  // antes este fallback usava a preferência pessoal de primeiro dia da
  // semana e divergia da RPC date_trunc('week')) e fim nunca depois de
  // `now`, então sessão futura não pontua em nenhum período (antes
  // hoje/semana/mês/geral não tinham limite superior). O parâmetro `now`
  // é opcional e permite testar de forma determinística.
  const { startIso: startDate, endIso: endDate } = rankingPeriodRange(period, weekOffset, now)

  // Fase F.1: paginado (antes 1 requisição cortada em 1.000 linhas → no
  // período "geral" o total do próprio usuário saía subcontado).
  //
  // Fase I.8: erro NÃO é mais "sem linhas". Sem o histórico, todo mundo entrava
  // no ranking com 0 minutos e o aluno via a si mesmo zerado, em posição de
  // último — um dado falso, e ainda por cima comparativo. Agora a leitura que
  // falha devolve erro controlado, e a tela mostra o estado de erro que ela já
  // tem, com "Tentar novamente". A fórmula, a ordenação e os desempates do
  // ranking continuam exatamente os mesmos.
  const historyResult = await fetchAllRowsPaged<{
    user_id: string
    duration_minutes: number | null
    started_at: string
    metadata: Record<string, unknown> | null
  }>(
    (withCount) => {
      let query = supabase
        .from('study_history')
        .select('user_id, duration_minutes, started_at, metadata', countOption(withCount))
      if (startDate) query = query.gte('started_at', startDate)
      if (endDate) query = query.lte('started_at', endDate)
      return query
    },
    [{ column: 'id', ascending: true }],
  )
  if (historyResult.error) {
    logServerError("study-analytics.ranking-fallback.history", historyResult.error)
    return {
      data: null,
      error: "Não foi possível calcular o ranking agora. Tente novamente em instantes.",
    }
  }
  const historyData = historyResult.data

  const activeUserIds = new Set<string>()
  historyData?.forEach((h) => { if (h.user_id) activeUserIds.add(h.user_id) })
  if (currentUserId) activeUserIds.add(currentUserId)

  const totalsByUser = new Map<string, { totalMinutes: number; questionsCount: number; pagesCount: number }>()

  const periodTotals = new Map<string, { totalMinutes: number; questionsCount: number; pagesCount: number }>()
  historyData?.forEach((h) => {
    const entry = periodTotals.get(h.user_id) || { totalMinutes: 0, questionsCount: 0, pagesCount: 0 }
    // Cast seguro (A0 item 4): antes, questions_answered="abc" (ou objeto)
    // virava NaN via Number(...) e quebrava a ordenação/exibição do
    // ranking inteiro; agora o campo inválido é ignorado (0) e o
    // restante do usuário e dos demais fica intacto.
    // A1 (fechamento): tempo é só duration_minutes (metrics.ts) —
    // active_minutes NÃO substitui a duração; era a divergência do
    // fallback contra Estatísticas/Dashboard e contra a RPC.
    entry.totalMinutes += sessionMinutes(toNumber(h.duration_minutes))
    const meta = h.metadata || {}
    entry.pagesCount += toNumber(meta['pages_read'])
    entry.questionsCount += toNumber(meta['questions_answered'])
    periodTotals.set(h.user_id, entry)
  })

  const rlsLimited = activeUserIds.size <= 1
  const publicInfoMap = new Map<string, { name: string; avatar: string }>()
  if (rlsLimited) {
    interface PublicStudyStatsRow {
      user_id: string
      display_name: string | null
      total_minutes: number
      questions_count: number
      pages_count: number
      avatar_url?: string | null
    }
    // avatar_url na view veio com a migração do pódio (22/12/2026);
    // antes dela a coluna não existe e o select falha — nesse caso
    // repete sem a coluna e o ranking degrada para iniciais, sem quebrar.
    let statsResult = await supabase
      .from('public_study_stats')
      .select('user_id, display_name, total_minutes, questions_count, pages_count, avatar_url')
      .returns<PublicStudyStatsRow[]>()
    if (statsResult.error) {
      statsResult = await supabase
        .from('public_study_stats')
        .select('user_id, display_name, total_minutes, questions_count, pages_count')
        .returns<PublicStudyStatsRow[]>()
    }
    const { data: statsRows, error: statsError } = statsResult

    // Fase I.8: neste caminho (RLS limitando o histórico a um usuário) a visão
    // pública É o ranking. Se ela falha, não existe ranking para mostrar — e
    // seguir em frente deixaria o aluno sozinho no quadro, com 0 minutos.
    if (statsError) {
      logServerError("study-analytics.ranking-fallback.public-stats", statsError)
      return {
        data: null,
        error: "Não foi possível calcular o ranking agora. Tente novamente em instantes.",
      }
    }

    statsRows?.forEach((row) => {
      totalsByUser.set(row.user_id, {
        totalMinutes: toNumber(row.total_minutes),
        questionsCount: toNumber(row.questions_count),
        pagesCount: toNumber(row.pages_count),
      })
      if (row.user_id) {
        publicInfoMap.set(row.user_id, {
          name: row.display_name || '',
          avatar: row.avatar_url || '',
        })
      }
      activeUserIds.add(row.user_id)
    })
    if (currentUserId) activeUserIds.add(currentUserId)
  }

  activeUserIds.forEach((uid) => {
    if (!totalsByUser.has(uid)) {
      totalsByUser.set(uid, { totalMinutes: 0, questionsCount: 0, pagesCount: 0 })
    }
  })

  if (!rlsLimited) {
    periodTotals.forEach((totals, uid) => {
      if (totalsByUser.has(uid)) totalsByUser.set(uid, totals)
    })
  } else if (currentUserId) {
    const ownTotals = periodTotals.get(currentUserId)
    if (ownTotals) totalsByUser.set(currentUserId, ownTotals)
  }

  const userIdsArray = Array.from(activeUserIds)

  const profilesMap = new Map<string, { name: string; full_name?: string; nickname?: string; avatar_url?: string; preferences?: Record<string, unknown> }>()
  if (userIdsArray.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, name, full_name, nickname, avatar_url, preferences')
      .in('id', userIdsArray)

    profiles?.forEach((p) => {
      profilesMap.set(p.id, {
        name: p.name || 'Estudante',
        full_name: p.full_name,
        nickname: p.nickname,
        avatar_url: p.avatar_url,
        preferences: (p.preferences as Record<string, unknown>) || {},
      })
    })
  }

  // Fase 1: o fallback direto filtra perfil privado de terceiro —
  // antes ele não lia publicProfile e um privado com histórico legível
  // entrava no ranking com nome/foto. Regra segura compartilhada
  // (ausência = público; presente só `true` booleano é público) e o
  // próprio usuário sempre permanece. Quem veio só da view
  // public_study_stats (já filtrada no banco) e cujo perfil a RLS não
  // deixa ler não é removido por falta de prova de privacidade.
  const visibleUserIds = userIdsArray.filter((uid) => {
    if (currentUserId && uid === currentUserId) return true
    const profile = profilesMap.get(uid)
    if (!profile) return true
    return isPublicProfileEnabled(profile.preferences)
  })

  const userMap = new Map<string, {
    id: string; name: string; avatar: string; initials: string; bgColor: string;
    totalMinutes: number; questionsCount: number; pagesCount: number;
  }>()

  visibleUserIds.forEach((uid, idx) => {
    const profile = profilesMap.get(uid)
    const publicInfo = publicInfoMap.get(uid)
    const pPrefs = (profile?.preferences as Record<string, unknown>) || {}
    const avatarType = (pPrefs['avatarType'] as string) || 'foto'
    const nameType = (pPrefs['nameType'] as string) || 'nome'

    const chosenName = formatRankingDisplayName(
      nameType === 'apelido' && profile?.nickname
        ? profile.nickname
        : profile?.name || profile?.full_name || publicInfo?.name || (currentUserId && uid === currentUserId ? 'Você' : 'Estudante'),
    )

    const initials = initialsFor(chosenName)
    const avatar = avatarType === 'iniciais' ? '' : safeRankingAvatar(uid, profile?.avatar_url || publicInfo?.avatar)
    const totals = totalsByUser.get(uid) || { totalMinutes: 0, questionsCount: 0, pagesCount: 0 }

    userMap.set(uid, {
      id: uid, name: chosenName, avatar, initials,
      bgColor: bgColors[idx % bgColors.length] || 'bg-blue-600',
      ...totals,
    })
  })

  const allUsers = Array.from(userMap.values())
  const sortByTempo = [...allUsers].sort((a, b) => b.totalMinutes - a.totalMinutes || b.questionsCount - a.questionsCount || b.pagesCount - a.pagesCount)
  const sortByQuestions = [...allUsers].sort((a, b) => b.questionsCount - a.questionsCount || b.totalMinutes - a.totalMinutes)
  const sortByPages = [...allUsers].sort((a, b) => b.pagesCount - a.pagesCount || b.totalMinutes - a.totalMinutes)

  const mapToList = (list: typeof allUsers): RankingEntry[] => list.map((item, idx) => ({
    rank: idx + 1, id: item.id,
    name: item.id === currentUserId ? `${item.name} (Você)` : item.name,
    avatar: item.avatar, targetContest: 'Global',
    hours: formatHours(item.totalMinutes), totalMinutes: item.totalMinutes,
    questions: item.questionsCount,
    pages: item.pagesCount, initials: item.initials,
    bgColor: item.bgColor, hasActivity: item.totalMinutes > 0,
  }))

  const rankingTempo = mapToList(sortByTempo)
  const rankingQuestions = mapToList(sortByQuestions)
  const rankingPages = mapToList(sortByPages)

  const findUserStats = (ranking: RankingEntry[]) => {
    if (!currentUserId) return null
    const found = ranking.find(r => r.id === currentUserId)
    const ownProf = profilesMap.get(currentUserId)
    const ownAvatar = (ownProf?.preferences?.['avatarType'] === 'iniciais') ? '' : safeRankingAvatar(currentUserId, ownProf?.avatar_url)
    return found || {
      rank: ranking.length + 1, id: currentUserId, name: 'Você', avatar: ownAvatar,
      targetContest: 'Global', hours: '0min', totalMinutes: 0, questions: 0, pages: 0,
      initials: 'VC', bgColor: 'bg-blue-600', hasActivity: false,
    }
  }

  return {
    data: {
      totalParticipants: allUsers.length,
      rankingTempo, rankingQuestions, rankingPages,
      userStats: { tempo: findUserStats(rankingTempo), questoes: findUserStats(rankingQuestions), paginas: findUserStats(rankingPages) }
    },
    error: null
  }
}

// Contexto pessoal do Ranking (dados reais, mínimas queries):
// meta semanal (profiles.weekly_study_hours + minutos da semana) e constância
// (sequência atual e recorde). Reutiliza o AnalyticsEngine e o histórico do usuário.
export interface RankingPersonalContext {
  /** Fase H: target/percentage/remaining = null quando o aluno não definiu meta. */
  weeklyGoal: {
    targetMinutes: number | null
    achievedMinutes: number
    percentage: number | null
    remainingMinutes: number | null
  }
  streak: {
    consecutiveDays: number
    longestDays: number
  }
  /** Quantos dias e quantas semanas o usuário já terminou em 1º no ranking
   * global de TEMPO (via get_ranking_top1_counts, retroativo e sempre
   * recalculado a partir do histórico real — não é um contador acumulado
   * salvo). */
  top1Counts: {
    daysAtTop: number
    weeksAtTop: number
  }
}

export async function getRankingPersonalContextAction(now: Date = new Date()): Promise<{
  data: RankingPersonalContext | null
  error: string | null
}> {
  if (isMaintenanceMode()) return { data: null, error: "Sistema temporariamente indisponível." }

  try {
    const supabase = await createClient()
    // S1.3 (caso B): contexto estritamente pessoal (metas + histórico próprios),
    // sem suporte a moderator/admin — usuário efetivo, como o restante do domínio.
    const effectiveUserId = await getEffectiveUserId(supabase)

    if (!effectiveUserId) {
      throw new UserFacingError("Usuário não autenticado.")
    }

    const [profileResult, history, top1Result] = await Promise.all([
      supabase
        .from("profiles")
        .select("weekly_study_hours, week_start_day, preferences")
        .eq("id", effectiveUserId)
        .maybeSingle(),
      // A1: todo o histórico (0), igual ao Dashboard — com 365 dias o
      // recorde de sequência do ranking podia ficar menor que o das
      // outras telas para o mesmo aluno.
      getStudyHistoryForAnalytics(supabase, effectiveUserId, 0),
      supabase.rpc("get_ranking_top1_counts", { p_user_id: effectiveUserId }),
    ])

    const profile = profileResult?.data
    // A1: sessão futura não conta na sequência nem na meta semanal do
    // ranking. A definição de dia estudado/sequência continua sendo a
    // compartilhada das outras telas (aggregations/computeStudyTimeFromHistory,
    // dia em SP) — aqui só sai o que ainda não aconteceu.
    const pastHistory = history.filter((session) => !isFutureSession(session.started_at, now))
    const ctx = AnalyticsEngine.createContext(
      pastHistory as unknown as StudyHistory[],
      365,
      "America/Sao_Paulo",
      // Fase H: mesma regra de início de semana do resto do app (preferência
      // firstDayOfWeek > coluna week_start_day > Domingo).
      resolveWeekStartDay(
        (profile?.preferences as Record<string, unknown> | null)?.["firstDayOfWeek"],
        profile?.week_start_day,
      ),
    )
    const base = AnalyticsEngine.aggregations.getBase(ctx)

    // Fase H: sem meta definida, não inventar uma ("|| 10" mostrava 10h como
    // se fosse a meta do aluno).
    const goalHours = profile?.weekly_study_hours
    const targetMinutes =
      goalHours && Number.isFinite(goalHours) && goalHours > 0 ? goalHours * 60 : null
    const achievedMinutes = base.weeklyMinutes
    const remainingMinutes = targetMinutes !== null ? Math.max(0, targetMinutes - achievedMinutes) : null
    // A1: percentual inteiro com clamp da fonte única (sem base = null).
    const percentage = targetMinutes !== null ? percentOf(achievedMinutes, targetMinutes) : null

    return {
      data: {
        weeklyGoal: {
          targetMinutes,
          achievedMinutes,
          percentage,
          remainingMinutes,
        },
        streak: {
          consecutiveDays: base.consecutiveStreak,
          longestDays: base.longestStreak,
        },
        top1Counts: {
          daysAtTop: toNumber((top1Result?.data as Record<string, unknown> | null)?.["daysAtTop"]),
          weeksAtTop: toNumber((top1Result?.data as Record<string, unknown> | null)?.["weeksAtTop"]),
        },
      },
      error: null,
    }
  } catch (error) {
    logServerError("study-analytics.ranking-personal-context", error)
    return {
      data: null,
      error: safeErrorMessage(
        error,
        "Não foi possível carregar seu contexto no ranking. Tente novamente.",
      ),
    }
  }
}

export interface RecentHistoryEntry {
  date: string
  disciplineId: string
  minutes: number
  studyPlanItemId: string | null
}

// Histórico recente de estudo (por dia) para o widget "Estudos de Hoje": dados
// reais de study_history, sem valores inventados.
export async function getRecentStudyHistoryAction(
  days = 14
): Promise<{ data: RecentHistoryEntry[] | null; error: string | null }> {
  if (isMaintenanceMode()) return { data: null, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    // BUG CORRIGIDO (Fase 13, decisao aprovada na Fase 12): esta action
    // alimenta o widget de "atividades recentes" do Dashboard
    // (dashboard-widget-catalog.tsx). O restante do Dashboard nesse mesmo
    // domínio (dashboard-layout.action.ts, statistics-center.action.ts) ja
    // usa getEffectiveUserId - antes desta correção, um admin em modo
    // suporte veria as estatisticas do usuario-alvo, mas este widget
    // especifico mostraria o HISTORICO DO PROPRIO ADMIN, misturando dados
    // de duas contas na mesma tela.
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { data: [], error: null }

    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    // S1.1: sem .limit(500) bruto — o widget "Estudos de Hoje" distribui os
    // minutos por bloco/dia e precisa do histórico completo da janela. Mesma
    // disciplina do statistics-center: paginação explícita, ORDER BY
    // determinístico (started_at desc + id desc, preservando a ordem atual).
    const historyResult = await fetchAllRowsPaged<{
      discipline_id: string | null
      duration_minutes: number | null
      started_at: string | null
      study_plan_item_id: string | null
    }>(
      (withCount) =>
        supabase
          .from("study_history")
          .select("discipline_id, duration_minutes, started_at, study_plan_item_id", countOption(withCount))
          .eq("user_id", effectiveUserId)
          .gte("started_at", since),
      [
        { column: "started_at", ascending: false },
        { column: "id", ascending: false },
      ],
      { maxRows: 50_000, perfLabel: "study_history.recent_14d" },
    )

    if (historyResult.error) {
      logServerError("study-analytics.recent-history", historyResult.error)
      return {
        data: null,
        error: "Não foi possível carregar seu histórico recente. Tente novamente.",
      }
    }

    const entries: RecentHistoryEntry[] = []
    for (const r of historyResult.data) {
      const startedAt = r.started_at
      if (startedAt === null || startedAt === undefined) continue
      const minutes = sessionMinutes(r.duration_minutes)
      if (minutes <= 0) continue
      const disciplineId = typeof r.discipline_id === "string" ? r.discipline_id : ""
      if (!disciplineId) continue
      entries.push({
        date: new Date(startedAt).toISOString(),
        disciplineId,
        minutes,
        studyPlanItemId: typeof r.study_plan_item_id === "string" ? r.study_plan_item_id : null,
      })
    }

    return { data: entries, error: null }
  } catch (error) {
    logServerError("study-analytics.recent-history", error)
    return {
      data: null,
      error: safeErrorMessage(
        error,
        "Não foi possível carregar seu histórico recente. Tente novamente.",
      ),
    }
  }
}
