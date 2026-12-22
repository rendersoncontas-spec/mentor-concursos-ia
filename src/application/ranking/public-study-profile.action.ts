"use server"

import * as Sentry from "@sentry/nextjs"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"

import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"
import { logServerError, safeErrorMessage } from "@/lib/safe-error"
import { getDayInSaoPaulo, daysAgoKeyInSaoPaulo, startOfDayInSaoPauloMs } from "@/lib/sao-paulo"
import { getSaoPauloWeekRange } from "@/lib/study-time-calculator"

import {
  computeBgColor,
  computeStreaksFromDates,
  formatMinutesToHours,
  getRelativeDateLabel,
  isPublicProfileEnabled,
  resolvePublicProfileIdentity,
  safeMetadataNumber,
  sanitizePublicStudyProfilePayload,
} from "./public-study-profile.utils"
import { isFutureSession } from "./ranking-period"

export interface PublicStudyDiscipline {
  disciplineId: string
  disciplineName: string
  studiedMinutes: number
  formattedDuration: string
  totalQuestions: number
  correctQuestions: number
  accuracyPercentage: number | null
}

export interface PublicStudyRecentActivity {
  id: string
  disciplineName: string
  studiedMinutes: number
  formattedDuration: string
  relativeDateLabel: string
  dateIso: string
}

export interface PublicStudyProfileStats {
  totalMinutes: number
  formattedHours: string
  currentStreak: number
  longestStreak: number
  totalQuestions: number
  correctQuestions: number
  wrongQuestions: number
  accuracyPercentage: number | null
  averageFocusPercentage: number | null
  thisWeekMinutes: number
  lastWeekMinutes: number
}

export interface PublicStudyProfile {
  id: string
  name: string
  avatarUrl: string | null
  initials: string
  bgColor: string
  targetContest: string | null
  isPrivate: boolean
  isSelf: boolean
  stats: PublicStudyProfileStats | null
  topDisciplines: PublicStudyDiscipline[]
  recentActivities: PublicStudyRecentActivity[]
}

export interface GetPublicStudyProfileResult {
  success: boolean
  data: PublicStudyProfile | null
  error?: string
}

interface RawHistoryRow {
  id: string
  discipline_id: string | null
  started_at: string
  duration_minutes: number | null
  active_minutes: number | null
  focus_percentage?: number | null
  focus_score?: number | null
  metadata?: Record<string, unknown> | null
  disciplines?: { id?: string; name?: string } | { id?: string; name?: string }[] | null
}

export async function getPublicStudyProfileAction(
  targetUserId: string,
  now: Date = new Date(),
): Promise<GetPublicStudyProfileResult> {
  if (!targetUserId || typeof targetUserId !== "string") {
    return { success: false, data: null, error: "Identificador de usuário inválido." }
  }

  if (isMaintenanceMode()) {
    return { success: false, data: null, error: "Sistema temporariamente em manutenção." }
  }

  try {
    const supabase = await createClient()
    const {
      data: { user: currentUser },
    } = await supabase.auth.getUser()

    const currentUserId = currentUser?.id || null
    const isSelf = currentUserId === targetUserId

    // 1. Tentar RPC get_public_study_profile se disponível.
    // Fase 1 (ranking seguro): o payload da RPC NUNCA é repassado cru —
    // versões anteriores devolviam nome/foto reais de perfil privado e
    // não validavam foto/nome/iniciais. sanitizePublicStudyProfilePayload
    // aplica a identidade genérica do privado, validateAvatarUrl com o
    // id do dono, nome padronizado e iniciais da fonte única. Payload
    // de outro usuário ou inválido cai para o fallback estruturado.
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc("get_public_study_profile", {
        p_target_user_id: targetUserId,
        p_current_user_id: currentUserId,
      })

      if (rpcError) {
        logServerError("public-study-profile.rpc", rpcError)
      } else {
        const sanitized = sanitizePublicStudyProfilePayload(rpcData, {
          targetUserId,
          currentUserId,
          supabaseUrl: process.env["NEXT_PUBLIC_SUPABASE_URL"],
        })
        if (sanitized) {
          return { success: true, data: sanitized }
        }
      }
    } catch (rpcErr: unknown) {
      logServerError("public-study-profile.rpc", rpcErr)
      // Segue para a consulta estruturada de fallback
    }

    // 2. Fallback: Buscar dados do perfil
    const { data: profileData, error: profileError } = await supabase
      .from("profiles")
      .select("id, name, full_name, nickname, avatar_url, preferences")
      .eq("id", targetUserId)
      .maybeSingle()

    if (profileError) {
      logServerError("public-study-profile.profile", profileError)
    }
    if (profileError || !profileData) {
      // Fase H: antes montava um perfil "Estudante" marcado como PRIVADO
      // ("Este usuário mantém seu desempenho privado") — uma afirmação falsa:
      // o perfil só não pôde ser lido (RLS de profiles / RPC indisponível).
      return { success: false, data: null, error: "Não foi possível carregar este perfil agora." }
    }

    const preferences = (profileData.preferences as Record<string, unknown>) || {}
    // Fase 1: leitura segura de publicProfile — ausência = público;
    // presente só é público se for o booleano true explícito. Antes
    // `!== false` contava "false" (string legada) como público.
    const isPrivate = !isSelf && !isPublicProfileEnabled(preferences)

    const rawName =
      profileData.nickname && preferences["nameType"] === "apelido"
        ? profileData.nickname
        : profileData.name || profileData.full_name

    // Privado de terceiro: "Estudante"/null/"ES", sem nome/foto reais.
    // Público ou dono: nome padronizado, foto validada com o id do
    // dono (avatarType='iniciais' respeitado) e iniciais da fonte única.
    const identity = resolvePublicProfileIdentity({
      ownerId: targetUserId,
      rawName,
      rawAvatarUrl: profileData.avatar_url,
      avatarType: preferences["avatarType"],
      isPrivate,
      supabaseUrl: process.env["NEXT_PUBLIC_SUPABASE_URL"],
    })

    const baseProfile: PublicStudyProfile = {
      id: targetUserId,
      name: identity.name,
      avatarUrl: identity.avatarUrl,
      initials: identity.initials,
      bgColor: computeBgColor(targetUserId),
      targetContest: "Concurseiro",
      isPrivate,
      isSelf,
      stats: null,
      topDisciplines: [],
      recentActivities: [],
    }

    // Se privado e não é o próprio usuário, retornar só a identidade
    // genérica (sem nome/foto/estatísticas reais)
    if (isPrivate) {
      return { success: true, data: baseProfile }
    }

    // 3. Buscar histórico de estudos para calcular métricas públicas
    // Fase F.1: antes `.limit(1000)` — os totais "de todo o tempo" (minutos,
    // questões, sequência mais longa) saíam só das 1.000 sessões mais
    // recentes. Agora a leitura é paginada até o fim, na mesma ordem.
    const historyResult = await fetchAllRowsPaged<RawHistoryRow>(
      (withCount) =>
        supabase
          .from("study_history")
          .select(
            "id, discipline_id, started_at, duration_minutes, active_minutes, focus_percentage, focus_score, metadata, disciplines(id, name)",
            countOption(withCount),
          )
          .eq("user_id", targetUserId),
      [
        { column: "started_at", ascending: false },
        { column: "id", ascending: false },
      ],
    )
    const historyError = historyResult.error
    const historyRows = historyError ? null : historyResult.data

    if (historyError) {
      logServerError("public-study-profile.history", historyError)
    }

    const rows: RawHistoryRow[] = (historyRows as unknown as RawHistoryRow[]) || []

    // Fase 5 da auditoria de estabilização (timezone — ranking): esta e
    // "semana passada" eram calculadas com accessors de Date no fuso LOCAL
    // DO RUNTIME (UTC em produção: getDay, getDate, setHours(0,0,0,0)), não
    // no fuso de negócio (America/Sao_Paulo). Entre 21h e 23h59 em São
    // Paulo, uma sessão podia ser contada em "semana passada" quando na
    // verdade ainda era "esta semana" para o aluno (ou vice-versa) no
    // perfil PÚBLICO de estudo. Corrigido para usar os helpers de fuso de
    // São Paulo já usados no resto do projeto. O parâmetro `now` da action
    // é opcional e permite testar de forma determinística.
    const todayKey = getDayInSaoPaulo(now)
    const weekRange = getSaoPauloWeekRange(todayKey, 1) // semana começa na Segunda (ISO)
    const thisMondayMs = startOfDayInSaoPauloMs(weekRange.mondayKey)
    const lastMondayMs = startOfDayInSaoPauloMs(daysAgoKeyInSaoPaulo(7, weekRange.mondayKey))

    let totalMinutes = 0
    let totalQuestions = 0
    let correctQuestions = 0
    let thisWeekMinutes = 0
    let lastWeekMinutes = 0

    const validFocusValues: number[] = []
    const datesWithStudy: string[] = []

    const disciplinesMap = new Map<
      string,
      {
        disciplineId: string
        disciplineName: string
        studiedMinutes: number
        totalQuestions: number
        correctQuestions: number
      }
    >()

    const recentActivities: PublicStudyRecentActivity[] = []

    for (const row of rows) {
      // A1: sessão futura não conta no perfil do ranking — nem tempo, nem
      // questões, nem semana, nem sequência, nem atividades recentes.
      if (isFutureSession(row.started_at, now)) continue
      // Cast seguro (A0 item 4): valor inválido vira 0 e cai para a
      // duração; nunca NaN propagando para totais/disciplinas.
      const minutes =
        safeMetadataNumber(row.active_minutes) || safeMetadataNumber(row.duration_minutes)
      const startedAt = row.started_at
      const startDate = startedAt ? new Date(startedAt) : null

      if (minutes > 0 && startedAt) {
        totalMinutes += minutes
      }
      // A1: dia estudado da sequência = mesma definição de
      // Dashboard/Estatísticas (computeStudyTimeFromHistory): sessão com
      // duration_minutes > 0, no dia de São Paulo. Antes valia
      // active||duration, então um dia só com active_minutes contava aqui
      // e não nas outras telas (e vice-versa na leitura do histórico).
      if (safeMetadataNumber(row.duration_minutes) > 0 && startedAt) {
        datesWithStudy.push(startedAt)
      }
      if (minutes > 0 && startedAt) {
        if (startDate) {
          const startMs = startDate.getTime()
          if (startMs >= thisMondayMs) {
            thisWeekMinutes += minutes
          } else if (startMs >= lastMondayMs && startMs < thisMondayMs) {
            lastWeekMinutes += minutes
          }
        }
      }

      // Questões do metadata com cast seguro (A0 item 4): "abc", null,
      // objeto, NaN ou negativo viram 0 (ignorados) em vez de NaN
      // contaminando totalQuestions e o agrupamento por disciplina.
      const qAnswered = safeMetadataNumber(row.metadata?.["questions_answered"])
      const qCorrect = Math.min(
        safeMetadataNumber(row.metadata?.["questions_correct"]),
        qAnswered,
      )
      if (qAnswered > 0) {
        totalQuestions += qAnswered
        correctQuestions += qCorrect
      }

      // Foco médio: aceita SOMENTE valores numéricos válidos (> 0)
      const rawFocus = row.focus_percentage ?? row.focus_score ?? row.metadata?.["focus_percentage"]
      if (
        typeof rawFocus === "number" &&
        Number.isFinite(rawFocus) &&
        rawFocus > 0 &&
        rawFocus <= 100
      ) {
        validFocusValues.push(rawFocus)
      }

      // Agrupamento por disciplina
      const discRaw = Array.isArray(row.disciplines) ? row.disciplines[0] : row.disciplines
      const discName = discRaw?.name || "Estudos Gerais"
      const discId = row.discipline_id || discRaw?.id || discName

      const existing = disciplinesMap.get(discName) || {
        disciplineId: discId,
        disciplineName: discName,
        studiedMinutes: 0,
        totalQuestions: 0,
        correctQuestions: 0,
      }

      existing.studiedMinutes += minutes
      existing.totalQuestions += qAnswered
      existing.correctQuestions += qCorrect
      disciplinesMap.set(discName, existing)

      // Últimos estudos (máximo 5)
      if (recentActivities.length < 5 && minutes > 0 && startedAt) {
        recentActivities.push({
          id: row.id,
          disciplineName: discName,
          studiedMinutes: minutes,
          formattedDuration: formatMinutesToHours(minutes),
          relativeDateLabel: getRelativeDateLabel(startedAt, todayKey),
          dateIso: startedAt,
        })
      }
    }

    // Streaks
    const { currentStreak, longestStreak } = computeStreaksFromDates(datesWithStudy, todayKey)

    // Acurácia de questões
    const accuracyPercentage =
      totalQuestions > 0 ? Math.round((correctQuestions / totalQuestions) * 100) : null

    // Foco médio (null se não houver dados válidos de foco)
    const averageFocusPercentage =
      validFocusValues.length > 0
        ? Math.round(validFocusValues.reduce((a, b) => a + b, 0) / validFocusValues.length)
        : null

    // Top 5 Disciplinas ordenadas por tempo de estudo
    const topDisciplines: PublicStudyDiscipline[] = Array.from(disciplinesMap.values())
      .filter((d) => d.studiedMinutes > 0 || d.totalQuestions > 0)
      .sort((a, b) => b.studiedMinutes - a.studiedMinutes)
      .slice(0, 5)
      .map((d) => ({
        disciplineId: d.disciplineId,
        disciplineName: d.disciplineName,
        studiedMinutes: d.studiedMinutes,
        formattedDuration: formatMinutesToHours(d.studiedMinutes),
        totalQuestions: d.totalQuestions,
        correctQuestions: d.correctQuestions,
        accuracyPercentage:
          d.totalQuestions > 0 ? Math.round((d.correctQuestions / d.totalQuestions) * 100) : null,
      }))

    baseProfile.stats = {
      totalMinutes,
      formattedHours: formatMinutesToHours(totalMinutes),
      currentStreak,
      longestStreak,
      totalQuestions,
      correctQuestions,
      wrongQuestions: Math.max(0, totalQuestions - correctQuestions),
      accuracyPercentage,
      averageFocusPercentage,
      thisWeekMinutes,
      lastWeekMinutes,
    }
    baseProfile.topDisciplines = topDisciplines
    baseProfile.recentActivities = recentActivities

    return { success: true, data: baseProfile }
  } catch (err: unknown) {
    // Fase 1: cliente recebe só a mensagem genérica em português via
    // safe-error; o log do servidor guarda contexto + código seguro,
    // sem mensagem crua nem id do usuário alvo.
    Sentry.captureException(err, {
      tags: { feature: "public-study-profile" },
    })
    logServerError("public-study-profile", err)
    return {
      success: false,
      data: null,
      error: safeErrorMessage(err, "Falha ao carregar o perfil de estudos."),
    }
  }
}
