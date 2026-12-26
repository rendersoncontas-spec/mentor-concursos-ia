import { type SupabaseClient } from "@supabase/supabase-js"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"
import { readOrFlag, resolveMaybeSingle } from "@/application/dashboard/dashboard-read-outcome"
import { type DashboardDataIssues, type DashboardSnapshot } from "@/domain/dashboard/dashboard.types"
import { parseDailyGoalAvailableMinutes } from "@/domain/dashboard/daily-goal"
import { getTodayStudyItems, getCycleOverviewData } from "@/application/study-plan/study-plan.service"
import { getEditalTopicsForUser, getUserDisciplines, resolveUserDisciplineDisplay } from "@/application/disciplines/disciplines.service"
import { getStudyHistoryForAnalytics, AnalyticsEngine } from "@/application/study-analytics/study-analytics.service"
import { loadDisciplineIdentity } from "@/application/disciplines/discipline-identity.loader"
import {
  canonicalizeAttemptRows,
  canonicalizeHistoryRows,
  collectDashboardDisciplineIds,
  mergeUserDisciplinesByIdentity,
} from "@/application/dashboard/dashboard-identity"
import { resolveTargetFields } from "@/application/dashboard/active-target"
import { canonicalIdOf, EMPTY_DISCIPLINE_IDENTITY, identityDisplayName } from "@/domain/disciplines/discipline-identity"
import { getRecentActivities } from "@/application/study-history/study-history.service"
import { getDayInSaoPaulo, startOfDayInSaoPauloMs } from "@/lib/sao-paulo"
import { getSaoPauloWeekRange, resolveWeekStartDay } from "@/lib/study-time-calculator"
import { formatDurationMinutes } from "@/lib/format-duration"
import {
  combineQuestionTotals,
  sessionMinutes,
  sumSessionMinutes,
} from "@/application/study-analytics/metrics"

/** Fase F.2: únicas chaves do metadata das sessões que o Dashboard usa. */
export const DASHBOARD_METADATA_KEYS = ["questions_answered", "questions_correct"] as const

export async function getDashboardData(supabase: SupabaseClient, userId: string): Promise<DashboardSnapshot> {
  try {
    const [
      profileResult,
      targetResult,
      cycleOverviewOutcome,
      todayPlanItemsOutcome,
      rawHistoryOutcome,
      recentActivitiesOutcome,
      questionAttemptsResult
    ] = await Promise.all([
      supabase
        .from("profiles")
        .select("name, weekly_study_hours, weekly_questions_goal, weekly_revisions_goal, weekly_study_days_goal, week_start_day, work_regime, experience_level, preferences")
        .eq("id", userId)
        .maybeSingle(),

      supabase
        .from("user_targets")
        .select("*")
        .eq("user_id", userId)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle(),

      readOrFlag(getCycleOverviewData(supabase, userId), null),
      readOrFlag(getTodayStudyItems(supabase, userId), []),
      // Fase F.2: o Dashboard só lê questions_answered/questions_correct do
      // metadata (acertos por período e por disciplina) — pede só essas chaves.
      readOrFlag(
        getStudyHistoryForAnalytics(supabase, userId, 0, { metadataKeys: DASHBOARD_METADATA_KEYS }),
        [],
      ),
      readOrFlag(getRecentActivities(supabase, userId, 5), []),
      // Fase F.1: paginado (question_attempts cresce 1 linha por questão
      // respondida; 1 requisição era cortada em 1.000). Mesmo formato
      // { data } de antes; erro → data null, como antes.
      fetchAllRowsPaged<{
        id: string
        correct: boolean
        question_id: string
        created_at: string
        answered_at: string
        questions?: { discipline_id?: string } | Array<{ discipline_id?: string }>
      }>(
        (withCount) =>
          supabase
            .from("question_attempts")
            .select("id, correct, question_id, created_at, answered_at, questions!inner ( discipline_id )", countOption(withCount))
            .eq("user_id", userId),
        [{ column: "id", ascending: true }],
      ).then(({ data, error }) => ({ data: error ? null : data })),
    ])

    // Fase I.8: `profiles`/`user_targets` usam `.maybeSingle()`, que nunca
    // lança — PostgREST devolve `{ data: null, error }` em erro de leitura.
    // Antes, esse `error` não era checado: uma falha virava silenciosamente
    // "sem perfil"/"sem meta ativa" (exatamente o mesmo shape de quando a
    // linha genuinamente não existe). `resolveMaybeSingle` separa os casos.
    const profileOutcome = resolveMaybeSingle(profileResult)
    const profile = profileOutcome.value
    const profileError = profileOutcome.failed

    const targetOutcome = resolveMaybeSingle(targetResult)
    const rawTarget = targetOutcome.value
    const targetError = targetOutcome.failed

    const cycleOverview = cycleOverviewOutcome.value
    const cycleError = cycleOverviewOutcome.failed
    const todayPlanItems = todayPlanItemsOutcome.value
    const todayPlanError = todayPlanItemsOutcome.failed
    const rawHistoryRead = rawHistoryOutcome.value
    const historyError = rawHistoryOutcome.failed
    const recentActivities = recentActivitiesOutcome.value
    const activitiesError = recentActivitiesOutcome.failed
    // A leitura paginada de question_attempts já devolve `data: null` em
    // erro (Fase F.1) — só precisamos preservar essa informação em vez de
    // colapsar `null` em `[]` sem registrar que a leitura falhou.
    const attemptsError = questionAttemptsResult?.data === null

    // Fetch disciplines now that rawTarget is known
    const disciplinesOutcome = await readOrFlag(getUserDisciplines(supabase, userId, rawTarget?.id), [])
    const disciplinesError = disciplinesOutcome.failed

    // G2.14: identidade canônica de TODAS as disciplinas desta carga, numa
    // leitura só (loader da G2.12, em lotes), aplicada aqui: ranking por
    // matéria, desempenho por matéria, cobertura do edital e contexto
    // plano/ciclo passam a juntar alias + canônica. Falha na identidade não
    // derruba o Dashboard: cada id vira a própria identidade (como antes).
    const attemptsForIdentity = (questionAttemptsResult?.data || []).map((a) => ({
      discipline_id: (Array.isArray(a.questions) ? a.questions[0]?.discipline_id : a.questions?.discipline_id) ?? null,
    }))
    const identityResult = await loadDisciplineIdentity(
      supabase,
      userId,
      collectDashboardDisciplineIds({
        history: rawHistoryRead,
        attempts: attemptsForIdentity,
        userDisciplines: disciplinesOutcome.value,
        planItems: (todayPlanItemsOutcome.value || []) as { discipline_id?: string | null }[],
        cycleBlocks: (cycleOverviewOutcome.value?.blocks || []) as { disciplineId?: string | null }[],
      }),
    )
    if (identityResult.error) console.error("[DASHBOARD] Identidade de disciplinas indisponível:", identityResult.error)
    const disciplineIdentity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data
    const rawHistory = canonicalizeHistoryRows(rawHistoryRead, disciplineIdentity)
    const disciplines = mergeUserDisciplinesByIdentity(disciplinesOutcome.value || [], disciplineIdentity)

    // P0-1 (fonte única): progresso do edital é a cobertura REAL de tópicos do
    // concurso ativo (mesma regra de Edital, Disciplinas e Estatísticas), nunca
    // a contagem de disciplinas por status.
    const editalTopicsOutcome = await readOrFlag(getEditalTopicsForUser(supabase, userId), null)
    const editalTopicCoverage = editalTopicsOutcome.value?.coverage ?? null

    const dataIssues: DashboardDataIssues = {
      profile: profileError,
      target: targetError,
      cycle: cycleError,
      todayPlan: todayPlanError,
      history: historyError,
      activities: activitiesError,
      attempts: attemptsError,
      disciplines: disciplinesError,
    }

    // G2.15: mesma leitura do alvo usada pelo contexto do Mentor.
    const resolvedTarget = resolveTargetFields(rawTarget)
    const exam_date = resolvedTarget.examDate
    const exam_time = resolvedTarget.examTime
    const exam_location = resolvedTarget.examLocation
    let exam_name = resolvedTarget.examName

    if (!exam_name) {
      exam_name = rawTarget?.target_exam || "Concurso Alvo"
    }

    const activeTarget = rawTarget ? {
      id: rawTarget.id,
      target_exam: rawTarget.target_exam || "Concurso Alvo",
      target_role: rawTarget.target_role || "Concurseiro",
      main_study_source: rawTarget.main_study_source,
      exam_date,
      exam_time,
      exam_location,
      exam_name,
    } : null

    const attemptsRaw = questionAttemptsResult?.data || []
    const attempts = canonicalizeAttemptRows(attemptsRaw.map((a: {
      id: string
      correct: boolean
      question_id: string
      created_at: string
      answered_at: string
      questions?: { discipline_id?: string } | Array<{ discipline_id?: string }>
    }) => ({
      id: a.id,
      correct: a.correct,
      question_id: a.question_id,
      created_at: a.created_at,
      answered_at: a.answered_at,
      discipline_id: (Array.isArray(a.questions) ? a.questions[0]?.discipline_id : a.questions?.discipline_id) ?? null,
    })), disciplineIdentity)

    // Determinar primeiro dia da semana do perfil (0 = Domingo, 1 = Segunda)
    const prefsFirstDay = (profile?.preferences as Record<string, unknown> | null)?.["firstDayOfWeek"]
    const weekStartDay = resolveWeekStartDay(prefsFirstDay, profile?.week_start_day)

    // Calcular desempenho por período (Hoje, Semana, Mês, Ano, Total)
    // Fase 5 da auditoria: os limites eram calculados com Date local do
    // runtime do servidor (UTC em produção), não com o fuso de São Paulo,
    // causando um desvio de até ~3h na virada do dia/semana/mês/ano.
    const now = new Date()
    const todayKey = getDayInSaoPaulo(now)
    const weekRange = getSaoPauloWeekRange(todayKey, weekStartDay)
    const startOfTodayMs = startOfDayInSaoPauloMs(todayKey)
    const startOfWeekMs = startOfDayInSaoPauloMs(weekRange.mondayKey)
    const startOfMonthMs = startOfDayInSaoPauloMs(`${todayKey.slice(0, 7)}-01`)
    const startOfYearMs = startOfDayInSaoPauloMs(`${todayKey.slice(0, 4)}-01-01`)

    // Fase 3 (fechamento): a SEMANA é a janela fechada início..início+6
    // (mondayKey..sundayKey), igual a Estatísticas (weekStart..weekStart+6)
    // e às revisões/dias ativos abaixo. Antes era só ">= início": sessão
    // depois do fim da semana (ex.: importada/agendada) entrava na semana
    // do Dashboard e divergia de Estatísticas. Futuro DENTRO da semana
    // continua contando, como lá.
    const periodThresholds = [
      { key: "HOJE" as const, minMs: startOfTodayMs, weekWindow: false },
      { key: "SEMANA" as const, minMs: startOfWeekMs, weekWindow: true },
      { key: "MES" as const, minMs: startOfMonthMs, weekWindow: false },
      { key: "ANO" as const, minMs: startOfYearMs, weekWindow: false },
      { key: "TOTAL" as const, minMs: 0, weekWindow: false },
    ]
    const inWeekWindow = (iso: string | null | undefined) => {
      if (!iso) return false
      const dateKey = getDayInSaoPaulo(iso)
      return dateKey >= weekRange.mondayKey && dateKey <= weekRange.sundayKey
    }

    const performanceByPeriod = {
      HOJE: { totalQuestions: 0, correctQuestions: 0, wrongQuestions: 0, accuracyPercentage: null as number | null },
      SEMANA: { totalQuestions: 0, correctQuestions: 0, wrongQuestions: 0, accuracyPercentage: null as number | null },
      MES: { totalQuestions: 0, correctQuestions: 0, wrongQuestions: 0, accuracyPercentage: null as number | null },
      ANO: { totalQuestions: 0, correctQuestions: 0, wrongQuestions: 0, accuracyPercentage: null as number | null },
      TOTAL: { totalQuestions: 0, correctQuestions: 0, wrongQuestions: 0, accuracyPercentage: null as number | null },
    }

    for (const p of periodThresholds) {
      // A1: attempts + metadata pela conta única (metrics.ts), com clamp
      // por sessão e acurácia null sem base — igual às outras telas.
      const periodAttempts = attempts.filter((a) =>
        p.weekWindow
          ? inWeekWindow(a.answered_at || a.created_at)
          : new Date(a.answered_at || a.created_at).getTime() >= p.minMs,
      )
      const periodMetadatas = rawHistory
        .filter((session) =>
          p.weekWindow
            ? inWeekWindow(session.started_at)
            : new Date(session.started_at).getTime() >= p.minMs,
        )
        .map((session) => (session.metadata || {}) as Record<string, unknown>)
      const totals = combineQuestionTotals(periodAttempts, periodMetadatas)

      performanceByPeriod[p.key] = {
        totalQuestions: totals.answered,
        correctQuestions: totals.correct,
        wrongQuestions: totals.wrong,
        accuracyPercentage: totals.accuracyPercentage,
      }
    }

    const totalQuestions = performanceByPeriod.TOTAL.totalQuestions
    const correctQuestions = performanceByPeriod.TOTAL.correctQuestions
    const wrongQuestions = performanceByPeriod.TOTAL.wrongQuestions
    const accuracyPercentage = performanceByPeriod.TOTAL.accuracyPercentage

    const typedDisciplines = (disciplines || []) as Array<{ status: string }>
    const disciplinesStats = {
      total: typedDisciplines.length,
      completed: typedDisciplines.filter((d) => d.status === "COMPLETED").length,
      revising: typedDisciplines.filter((d) => d.status === "REVISING").length,
      studying: typedDisciplines.filter((d) => d.status === "STUDYING").length,
    }

    const completedTopics = editalTopicCoverage?.topicsCompleted ?? 0
    const pendingTopics = Math.max(0, (editalTopicCoverage?.topicsTotal ?? 0) - completedTopics)
    // A1: sem tópicos cadastrados não há base — null ("—"), nunca 0%.
    const editalProgress =
      editalTopicCoverage && editalTopicCoverage.topicsTotal > 0
        ? editalTopicCoverage.percentage
        : null

    const ctx = AnalyticsEngine.createContext(rawHistory as unknown as Parameters<typeof AnalyticsEngine.createContext>[0], 30, "America/Sao_Paulo", weekStartDay)
    const baseStats = AnalyticsEngine.aggregations.getBase(ctx)
    const targetHours = profile?.weekly_study_hours ?? null
    const targetQuestions = profile?.weekly_questions_goal ?? null
    const targetRevisions = profile?.weekly_revisions_goal ?? null
    const targetDays = profile?.weekly_study_days_goal ?? null
    
    // Calcular metas adicionais não presentes na base
    const weeklyQuestions = performanceByPeriod.SEMANA.totalQuestions

    // Revisões concluídas na semana = sessões registradas como revisão no histórico (Segunda a Domingo)
    const weeklyRevisions = rawHistory.filter((h) => {
      if (!h.completed || !h.started_at) return false
      const dateKey = getDayInSaoPaulo(h.started_at)
      return (
        dateKey >= weekRange.mondayKey &&
        dateKey <= weekRange.sundayKey &&
        (h.study_type === "REVISAO" || h.study_source === "REVIEW")
      )
    }).length || 0
    
    // Dias ativos na semana (Segunda a Domingo)
    const uniqueDaysThisWeek = new Set(
      rawHistory
        .filter((h) => {
          if (!h.started_at) return false
          const dateKey = getDayInSaoPaulo(h.started_at)
          return (
            dateKey >= weekRange.mondayKey &&
            dateKey <= weekRange.sundayKey &&
            sessionMinutes(h.duration_minutes) > 0
          )
        })
        .map((h) => getDayInSaoPaulo(h.started_at))
    )
    const weeklyStudyDays = uniqueDaysThisWeek.size

    // ── CONTEXTO PLANO + CICLO + 30D (consolidação em memória, sem novas queries) ──
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
    const thirtyDaysAgoMs = now.getTime() - THIRTY_DAYS_MS

    const plannedById = new Map<string, { name: string }>()
    for (const item of todayPlanItems || []) {
      const rawId = (item as { discipline_id?: string }).discipline_id
      const discId = rawId ? canonicalIdOf(disciplineIdentity, rawId) : rawId
      const discName = (item as { discipline?: { name?: string } }).discipline?.name
      if (discId && !plannedById.has(discId)) {
        plannedById.set(discId, { name: identityDisplayName(disciplineIdentity, discId, discName || "Desconhecida") })
      }
    }

    const cycleBlocks = cycleOverview?.blocks || []
    const cycleById = new Map<string, { name: string; order: number; isCurrent: boolean }>()
    cycleBlocks.forEach((block, index) => {
      const rawId = (block as { disciplineId?: string }).disciplineId
      const discId = rawId ? canonicalIdOf(disciplineIdentity, rawId) : rawId
      const discName = (block as { disciplineName?: string }).disciplineName
      if (discId && !cycleById.has(discId)) {
        cycleById.set(discId, {
          name: identityDisplayName(disciplineIdentity, discId, discName || "Desconhecida"),
          order: index,
          isCurrent: index === (cycleOverview?.currentBlockIndex ?? -1),
        })
      }
    })

    const recentById = new Map<string, string>()
    for (const h of rawHistory || []) {
      const discId = (h as { discipline_id?: string | null }).discipline_id
      const startedAt = (h as { started_at?: string }).started_at
      if (!discId || !startedAt) continue
      const ms = new Date(startedAt).getTime()
      if (isNaN(ms) || ms < thirtyDaysAgoMs) continue
      const prev = recentById.get(discId)
      if (!prev || startedAt > prev) recentById.set(discId, startedAt)
    }

    const knownDisciplines = new Map<string, string>()
    for (const ud of disciplines || []) {
      const rawDiscId = (ud as { discipline?: { id?: string; name?: string } }).discipline?.id
      const discId = rawDiscId ? canonicalIdOf(disciplineIdentity, rawDiscId) : rawDiscId
      const display = resolveUserDisciplineDisplay(
        ud as { custom_name?: string | null; custom_color_hex?: string | null },
        (ud as { discipline?: { name: string; color_hex?: string | null } | null }).discipline ?? null,
      )
      const discName = display.name
      if (discId && discName && !knownDisciplines.has(discId)) {
        knownDisciplines.set(discId, discName)
      }
    }
    for (const [id, v] of plannedById) {
      if (!knownDisciplines.has(id)) knownDisciplines.set(id, v.name)
    }
    for (const [id, v] of cycleById) {
      if (!knownDisciplines.has(id)) knownDisciplines.set(id, v.name)
    }

    const subjectContexts = Array.from(knownDisciplines.entries()).map(([discipline_id, name]) => {
      const planned = plannedById.has(discipline_id)
      const cycleInfo = cycleById.get(discipline_id)
      const recentAt = recentById.get(discipline_id) ?? null
      return {
        discipline_id,
        name,
        planned,
        inCycle: !!cycleInfo,
        cycleOrder: cycleInfo ? cycleInfo.order : null,
        isCurrentInCycle: cycleInfo ? cycleInfo.isCurrent : false,
        recent30d: recentAt !== null,
        lastStudiedAt: recentAt,
      }
    })

    return {
      // Meta do dia: tempo configurado mora em profiles.preferences
      // (jsonb já existente, sem migração); inválido/ausente = null.
      user: profile
        ? {
            ...profile,
            daily_goal_available_minutes: parseDailyGoalAvailableMinutes(
              (profile.preferences as Record<string, unknown> | null)?.[
                "dailyGoalAvailableMinutes"
              ],
            ),
          }
        : null,
      activeTarget,
      stats: {
        dailyMinutes: baseStats.dailyMinutes,
        weeklyMinutes: baseStats.weeklyMinutes,
        monthlyMinutes: baseStats.monthlyMinutes,
        longestSession: baseStats.longestSession,
        consecutiveStreak: baseStats.consecutiveStreak,
        longestStreak: baseStats.longestStreak,
        averageFocus: baseStats.averageFocus,
        averageEnergy: baseStats.averageEnergy,
        averageDifficulty: baseStats.averageDifficulty,
        // Fase H: total real (todo o histórico), usado pelo widget Conquistas &
        // marcos — antes ele usava os minutos da semana e "retrancava".
        totalMinutes: baseStats.totalMinutes,
        totalQuestions,
        correctQuestions,
        wrongQuestions,
        accuracyPercentage,
        performanceByPeriod,
        completedTopics,
        pendingTopics,
        editalProgress
      },
      disciplinesStats,
      todayPlanItems,
      cycleBlocks: cycleOverview?.blocks || [],
      // Fase 3a item 4: legado rotulado na home, sem misturar com o
      // concurso atual (o plano já vem no escopo P0 de getCycleOverviewData).
      planScope: cycleOverview
        ? {
            planTargetId: cycleOverview.planTargetId ?? null,
            isLegacyPlan: cycleOverview.isLegacyPlan === true,
          }
        : null,
      subjectContexts,
      rawDisciplines: (disciplines || []).map((ud) => {
        const rawDiscId = ud.discipline?.id
        const discId = rawDiscId ? canonicalIdOf(disciplineIdentity, rawDiscId) : rawDiscId
        const discAttempts = attempts.filter((a) => a.discipline_id === discId)
        // A1: histórico global da disciplina (concluída ou não, como em
        // Disciplinas/Estatísticas) e attempts + metadata com clamp —
        // antes só sessões concluídas e sem clamp (acurácia podia passar
        // de 100% e erros ficar negativos).
        const discHistory = rawHistory.filter((h) => h.discipline_id === discId)
        const totals = combineQuestionTotals(
          discAttempts,
          discHistory.map((h) => (h.metadata || {}) as Record<string, unknown>),
        )
        const correctCount = totals.correct
        const wrongCount = totals.wrong
        const accuracyPercentage = totals.accuracyPercentage
        const totalMinutes = sumSessionMinutes(discHistory)
        
        const tempoFormatted = totalMinutes > 0 ? formatDurationMinutes(totalMinutes) : "-"
        const display = resolveUserDisciplineDisplay(
          ud as { custom_name?: string | null; custom_color_hex?: string | null },
          ud.discipline ?? null,
        )

        return {
          id: ud.id,
          discipline_id: discId,
          name: display.name || "Desconhecida",
          tempoFormatted,
          correctCount,
          wrongCount,
          notebookCount: 0,
          accuracyPercentage,
        }
      }),
      disciplineIdentity,
      recentActivities,
      dataIssues,
      analytics: {
        stats: {
          dailyMinutes: baseStats.dailyMinutes,
          weeklyMinutes: baseStats.weeklyMinutes,
          monthlyMinutes: baseStats.monthlyMinutes,
          longestSession: baseStats.longestSession,
          consecutiveStreak: baseStats.consecutiveStreak,
          longestStreak: baseStats.longestStreak,
          averageFocus: baseStats.averageFocus,
          averageEnergy: baseStats.averageEnergy,
          averageDifficulty: baseStats.averageDifficulty
        },
        heatmap: AnalyticsEngine.visuals.getHeatmap(ctx),
        evolution: AnalyticsEngine.visuals.getEvolutionTimeSeries(ctx, 7),
        rankings: {
          disciplines: AnalyticsEngine.rankings.getDisciplineRanking(ctx),
          areas: AnalyticsEngine.rankings.getAreaRanking(ctx)
        },
        goals: {
          weekly: AnalyticsEngine.goals.getWeeklyGoalProgress(ctx, targetHours),
          daily: AnalyticsEngine.goals.getDailyGoalProgress(ctx, targetHours),
          questions: {
            target: targetQuestions,
            achieved: weeklyQuestions,
            // Fase 3 (fechamento): percentual SEM teto na fonte (regra única
            // da fase 3a: número sem teto rotulado, só a barra satura em
            // 100%) — igual a weekly/daily acima, que já não tinham teto.
            percentage: targetQuestions && targetQuestions > 0 ? Math.round((weeklyQuestions / targetQuestions) * 100) : null,
            remaining: targetQuestions && targetQuestions > 0 ? Math.max(0, targetQuestions - weeklyQuestions) : null,
          },
          revisions: {
            target: targetRevisions,
            achieved: weeklyRevisions,
            percentage: targetRevisions && targetRevisions > 0 ? Math.round((weeklyRevisions / targetRevisions) * 100) : null,
            remaining: targetRevisions && targetRevisions > 0 ? Math.max(0, targetRevisions - weeklyRevisions) : null,
          },
          studyDays: {
            target: targetDays,
            achieved: weeklyStudyDays,
            percentage: targetDays && targetDays > 0 ? Math.round((weeklyStudyDays / targetDays) * 100) : null,
            remaining: targetDays && targetDays > 0 ? Math.max(0, targetDays - weeklyStudyDays) : null,
          }
        },
        // Fase H: "insights" (AnalyticsEngine.ai) saiu — eram calculados a cada
        // carga com scores fixos (95/85/60…) e nenhum widget os exibia.
      }
    }
  } catch (error) {
    // Fase I.8: cada leitura individual (perfil, meta, ciclo, plano de hoje,
    // histórico, atividades recentes, tentativas, disciplinas) já tem seu
    // próprio tratamento de erro acima (`resolveMaybeSingle`/`readOrFlag`) e
    // não deveria mais chegar aqui. Este catch agora cobre só uma falha
    // verdadeiramente inesperada (ex.: um bug no processamento síncrono) — daí
    // marcar as 8 leituras como indisponíveis: não é uma leitura isolada que
    // falhou, é o processamento inteiro que não pôde ser concluído.
    console.error("Erro ao carregar Dashboard:", error)
    return {
      user: null,
      activeTarget: null,
      stats: {
        dailyMinutes: 0,
        weeklyMinutes: 0,
        monthlyMinutes: 0,
        longestSession: 0,
        consecutiveStreak: 0,
        longestStreak: 0,
        averageFocus: null,
        averageEnergy: null,
        averageDifficulty: null,
        totalMinutes: 0,
        totalQuestions: 0,
        correctQuestions: 0,
        wrongQuestions: 0,
        accuracyPercentage: null,
        completedTopics: 0,
        pendingTopics: 0,
        editalProgress: null
      },
      disciplinesStats: { total: 0, completed: 0, revising: 0, studying: 0 },
      todayPlanItems: [],
      rawDisciplines: [],
      recentActivities: [],
      dataIssues: {
        profile: true,
        target: true,
        cycle: true,
        todayPlan: true,
        history: true,
        activities: true,
        attempts: true,
        disciplines: true,
      },
      analytics: {
        stats: {
          dailyMinutes: 0,
          weeklyMinutes: 0,
          monthlyMinutes: 0,
          longestSession: 0,
          consecutiveStreak: 0,
          longestStreak: 0,
          averageFocus: null,
          averageEnergy: null,
          averageDifficulty: null
        },
        heatmap: [],
        evolution: [],
        rankings: { disciplines: [], areas: [] },
        goals: {
          weekly: { target: null, achieved: 0, percentage: null, remaining: null },
          daily: { target: null, achieved: 0, percentage: null, remaining: null },
          questions: { target: null, achieved: 0, percentage: null, remaining: null },
          revisions: { target: null, achieved: 0, percentage: null, remaining: null },
          studyDays: { target: null, achieved: 0, percentage: null, remaining: null }
        },
      }
    }
  }
}
