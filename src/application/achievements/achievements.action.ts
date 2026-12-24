"use server"

import * as Sentry from "@sentry/nextjs"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"
import { logServerError, safeErrorMessage } from "@/lib/safe-error"

import { createClient } from "@/infrastructure/supabase/server"
import { getEditalTopicCoverage } from "@/application/disciplines/disciplines.service"
import { calculateStreaks } from "@/application/study-analytics/aggregations"
import { sessionMinutes } from "@/application/study-analytics/metrics"
import { computeStudyTimeFromHistory } from "@/lib/study-time-calculator"
import { localDateKey } from "@/utils/study-streak"
import { getDayInSaoPaulo, daysAgoKeyInSaoPaulo, dayOfWeekForDateKey, getHourInSaoPaulo } from "@/lib/sao-paulo"
import {
  derivedUnlockedAchievementIds,
  mergeUnlockedAchievementIds,
  newlyUnlockedAchievementIds,
  type AchievementSourceId,
  type AchievementUnlockPersistence,
  type PersistedAchievementUnlock,
} from "@/domain/achievements/achievements-evaluation"

export type {
  AchievementSourceId,
  AchievementUnlockPersistence,
  PersistedAchievementUnlock,
}

export interface AchievementsFacts {
  /**
   * Id do próprio usuário autenticado. A tela usa só para separar, neste
   * aparelho (localStorage), quais conquistas desbloqueadas já foram
   * celebradas — sem isso, duas contas no mesmo navegador se misturariam.
   * Opcional para os fixtures de teste antigos continuarem válidos.
   */
  userId?: string
  /**
   * Fase 2: sequência ATUAL pela definição única de Dashboard/
   * Estatísticas/Ranking (dia America/Sao_Paulo com tempo real > 0;
   * hoje ainda não estudou não quebra; sessão futura não conta).
   */
  streak: number
  /**
   * Fase 2: RECORDE de sequência (maior já atingida). É ele que avalia
   * STREAK_* e PLAN_MASTER_4_WEEKS — quebrar a sequência não re-bloqueia.
   * Opcional para fixtures antigos; a action sempre preenche.
   */
  longestStreak?: number
  totalMinutes: number
  totalQuestions: number
  totalCorrect: number
  overallAccuracy: number
  reviews: number
  simulados: number
  simuladoAvgScore: number
  plans: number
  sessions: number
  onboardingCompleted: boolean
  firstSessionAt: string | null
  lastSessionAt: string | null
  morningSessions: number
  afternoonSessions: number
  nightSessions: number
  distinctTopicsStudied: number
  bestDisciplineAcc30: number
  bestDisciplineAcc50: number
  planDaysTotal: number
  planDaysDone: number
  adherencePercentage: number
  /**
   * Fase H: sempre 0 — o app não registra se um bloco redistribuído pelo
   * replanejamento foi de fato estudado, então não há como contar
   * "pendências recuperadas". Mantido para as conquistas REPLAN_* ficarem
   * honestamente bloqueadas em vez de desbloquearem pela sequência.
   */
  replanRecoveredCount: number
  /** Fase H: cobertura do edital com a regra da página Disciplinas. */
  editalTopicsTotal: number
  editalTopicsStudied: number
  /**
   * G1.6 (G-42): falha de cobertura não vira "0/0". Fase 2: a falha
   * agora torna o resultado inteiro indisponível (data null +
   * unavailableSources com "editalCoverage"), então em `data` presente
   * este flag vem sempre false; mantido para compatibilidade da tela.
   */
  editalCoverageUnavailable?: boolean
  /**
   * Fase 2: lista AUTORITATIVA de conquistas desbloqueadas (derivação
   * atual ∪ desbloqueios persistidos). Persistida não volta a cinza
   * quando sequência/acurácia caem ou simulado é excluído. A tela usa
   * esta lista; ver contrato em domain/achievements/achievements-
   * evaluation.ts. Opcional para fixtures antigos; a action preenche.
   */
  unlockedAchievementIds?: string[]
  /** Fase 2: desbloqueios persistidos (id + quando), quando disponíveis. */
  persistedUnlocks?: PersistedAchievementUnlock[]
  /**
   * Fase 2: "persisted" = permanência ativa; "unavailable" = migração
   * ainda não aplicada ou leitura/gravação falhou (só derivação atual,
   * sem prometer permanência na tela).
   */
  unlockPersistence?: AchievementUnlockPersistence
}

/**
 * Fase 2 — retorno da action. Contrato completo no topo de
 * src/domain/achievements/achievements-evaluation.ts. Resumo: `data`
 * só vem quando TODAS as fontes responderam; qualquer falha devolve
 * `data: null` + `unavailableSources` (falha nunca vira zero, e a tela
 * não marca vistas nem celebra com `data: null`). Conta nova sem dados
 * é `data` presente com zeros legítimos e `unavailableSources: []`.
 */
export interface AchievementsActionResult {
  data: AchievementsFacts | null
  error: string | null
  unavailableSources?: AchievementSourceId[]
}

/** Percentual de um simulado registrado: `score_percentage` ou acertos ÷ questões. */
function simuladoPercentage(s: {
  total_questions: number | null
  total_correct: number | null
  score_percentage: number | string | null
}): number | null {
  if (s.score_percentage !== null && s.score_percentage !== undefined && s.score_percentage !== "") {
    const v = Number(s.score_percentage)
    if (Number.isFinite(v)) return v
  }
  if (s.total_questions && s.total_questions > 0) {
    return (Number(s.total_correct || 0) / s.total_questions) * 100
  }
  return null
}

/**
 * Fase 2: tabela/RPC de desbloqueios ainda não existe (migração não
 * aplicada) — degradação esperada, sem ruído de erro. PGRST205/PGRST202
 * são os códigos do PostgREST para tabela/função fora do schema cache;
 * 42P01/42883 são os equivalentes do Postgres.
 */
function isUnlockPersistenceMissing(error: { code?: string } | null): boolean {
  return (
    error?.code === "PGRST205" ||
    error?.code === "PGRST202" ||
    error?.code === "42P01" ||
    error?.code === "42883"
  )
}

/** Fase 2: falha de fonte é indisponibilidade explícita, nunca zero. */
function unavailableResult(sources: AchievementSourceId[]): AchievementsActionResult {
  const err = new Error(`Fontes de conquistas indisponíveis: ${sources.join(", ")}`)
  logServerError("getAchievementsAction", err)
  Sentry.captureException(err, {
    tags: { feature: "achievements" },
    extra: { unavailableSources: sources },
  })
  return {
    data: null,
    error: "Não foi possível carregar suas conquistas agora. Tente de novo em instantes.",
    unavailableSources: sources,
  }
}

export async function getAchievementsAction(): Promise<AchievementsActionResult> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return { data: null, error: "Usuário não autenticado" }
    }

    const [historyRes, attemptsRes, reviewsRes, simuladosRes, plansRes, profileRes, coverage] =
      await Promise.all([
        // Fase F.1: paginados (antes 1 requisição cada, cortada em 1.000 linhas
        // → conquistas calculadas sobre um recorte arbitrário do histórico).
        // Mesmo formato { data, error } de antes.
        fetchAllRowsPaged<{
          started_at: string
          duration_minutes: number | null
          study_type: string | null
          discipline_id: string | null
          metadata: Record<string, unknown> | null
        }>(
          (withCount) =>
            supabase
              .from("study_history")
              .select("started_at, duration_minutes, study_type, discipline_id, metadata", countOption(withCount))
              .eq("user_id", user.id),
          [
            { column: "started_at", ascending: true },
            { column: "id", ascending: true },
          ],
        ).then(({ data, error }) => ({ data: error ? null : data, error })),
        // Fase H: a coluna é `correct` (confirmado no banco). Com `is_correct`
        // a consulta falhava em silêncio e as questões respondidas eram ignoradas.
        fetchAllRowsPaged<{ correct: boolean | null }>(
          (withCount) => supabase.from("question_attempts").select("correct", countOption(withCount)).eq("user_id", user.id),
          [{ column: "id", ascending: true }],
        ).then(({ data, error }) => ({ data: error ? null : data, error })),
        // Fonte canônica das revisões (M7): um evento = uma resposta de revisão.
        supabase
          .from("review_history")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id),
        // Fase H: colunas reais da tabela (antes `pontuacao, total_questoes`,
        // que não existem — a consulta falhava, simulados registrados nunca
        // contavam e a média ficava sempre 0).
        supabase
          .from("simulados")
          .select("id, total_questions, total_correct, score_percentage")
          .eq("user_id", user.id)
          // G2.10: só simulados concluídos contam (um simulado em andamento ou
          // descartado não é "simulado realizado").
          .eq("status", "FINISHED"),
        supabase.from("study_plans").select("id, active").eq("user_id", user.id),
        supabase.from("profiles").select("onboarding_completed").eq("id", user.id).maybeSingle(),
        getEditalTopicCoverage(supabase, user.id).then(
          (coverage) => ({ ...coverage, unavailable: false as const }),
          () => ({ topicsTotal: 0, topicsStudied: 0, unavailable: true as const }),
        ),
      ])

    // Fase 2: FALHA DE LEITURA NÃO É ZERO. Antes, erro de qualquer fonte
    // caía nos `?? 0`/`?? []` abaixo: medalhas "re-bloqueavam", a
    // primeira visita marcava vistas parciais e a celebração vinha errada
    // na visita seguinte. Agora, qualquer fonte que falhe (ou volte sem
    // dados sem erro, o que também não é um zero confiável) torna o
    // resultado inteiro indisponível. Cobertura do edital entra na mesma
    // regra: o flag parcial antigo marcava vistas sem as conquistas de
    // cobertura. Zeros legítimos (conta nova) continuam vindo como data.
    const unavailableSources: AchievementSourceId[] = []
    if (historyRes.error || historyRes.data === null) unavailableSources.push("history")
    if (attemptsRes.error || attemptsRes.data === null) unavailableSources.push("attempts")
    if (reviewsRes.error || reviewsRes.count === null) unavailableSources.push("reviews")
    if (simuladosRes.error || simuladosRes.data === null) unavailableSources.push("simulados")
    if (plansRes.error || plansRes.data === null) unavailableSources.push("plans")
    if (profileRes.error) unavailableSources.push("profile")
    if (coverage.unavailable) unavailableSources.push("editalCoverage")
    if (unavailableSources.length > 0) {
      return unavailableResult(unavailableSources)
    }

    const facts: AchievementsFacts = {
      userId: user.id,
      streak: 0,
      longestStreak: 0,
      totalMinutes: 0,
      totalQuestions: 0,
      totalCorrect: 0,
      overallAccuracy: 0,
      reviews: reviewsRes.count ?? 0,
      simulados: simuladosRes.data?.length ?? 0,
      simuladoAvgScore: 0,
      plans: plansRes.data?.length ?? 0,
      sessions: historyRes.data?.length ?? 0,
      onboardingCompleted: profileRes.data?.onboarding_completed === true,
      firstSessionAt: null,
      lastSessionAt: null,
      morningSessions: 0,
      afternoonSessions: 0,
      nightSessions: 0,
      distinctTopicsStudied: 0,
      bestDisciplineAcc30: 0,
      bestDisciplineAcc50: 0,
      planDaysTotal: 0,
      planDaysDone: 0,
      adherencePercentage: 0,
      replanRecoveredCount: 0,
      editalTopicsTotal: coverage.topicsTotal,
      editalTopicsStudied: coverage.topicsStudied,
      editalCoverageUnavailable: coverage.unavailable === true,
    }

    const distinctTopics = new Set<string>()
    const disciplineStats = new Map<string, { answered: number; correct: number }>()

    let firstAt: string | null = null
    let lastAt: string | null = null

    // Fase 5 da auditoria (timezone): todayDow/weekStart eram calculados com
    // accessors de Date no fuso local do runtime (UTC em produção), não no
    // fuso de negócio (America/Sao_Paulo) — o mesmo desvio de ~3h na virada
    // do dia podia fazer o "domingo" da semana e o dia da semana de hoje
    // ficarem errados, afetando facts.planDaysDone/adherencePercentage.
    const now = new Date()
    const todayKey = getDayInSaoPaulo(now)
    const todayDow = dayOfWeekForDateKey(todayKey)
    const weekStartKey = daysAgoKeyInSaoPaulo(todayDow, todayKey)
    const studiedDow = new Set<number>()

    for (const row of historyRes.data ?? []) {
      const startedAt = row.started_at as string | null
      // Fase 2/A1: tempo pela definição única (sessionMinutes: inteiro
      // >= 0). Antes, duração negativa subtraía do total aqui e não nas
      // outras telas.
      const minutes = sessionMinutes(row.duration_minutes)
      facts.totalMinutes += minutes

      const meta = (row.metadata ?? {}) as Record<string, unknown>
      const qAnswered = Number(meta["questions_answered"]) || 0
      const qCorrect = Number(meta["questions_correct"]) || 0
      facts.totalQuestions += qAnswered
      facts.totalCorrect += qCorrect

      // Fase I.6 (achado M7): NÃO existe mais fallback aqui.
      //
      // Quando `review_history` estava vazio, sessões de estudo com
      // `study_type = "REVISAO"` passavam a ser contadas como "revisões
      // concluídas". São duas coisas diferentes: uma é o aluno registrando que
      // estudou revisando; a outra é uma resposta de revisão no motor de
      // repetição espaçada. Misturar as duas fazia o número mudar de base sozinho
      // na primeira resposta real.
      //
      // A fonte canônica passou a ser uma só: os eventos de `review_history`.
      if (row.study_type === "SIMULADO" && (simuladosRes.data?.length ?? 0) === 0) {
        facts.simulados += 1
      }

      const topicName = typeof meta["topic_name"] === "string" ? meta["topic_name"].trim() : ""
      if (topicName) {
        distinctTopics.add(topicName.toLowerCase())
      }

      // Desempenho por disciplina
      const discId = row.discipline_id as string | null
      if (discId && qAnswered > 0) {
        const prev = disciplineStats.get(discId) ?? { answered: 0, correct: 0 }
        disciplineStats.set(discId, {
          answered: prev.answered + qAnswered,
          correct: prev.correct + qCorrect,
        })
      }

      if (startedAt) {
        const date = new Date(startedAt)
        if (!Number.isNaN(date.getTime())) {
          const key = localDateKey(date)

          if (!firstAt || date.getTime() < new Date(firstAt).getTime()) firstAt = startedAt
          if (!lastAt || date.getTime() > new Date(lastAt).getTime()) lastAt = startedAt

          const hour = getHourInSaoPaulo(date)
          if (hour >= 6 && hour < 12) facts.morningSessions += 1
          if (hour >= 12 && hour < 18) facts.afternoonSessions += 1
          if (hour >= 18 && hour <= 22) facts.nightSessions += 1

          // Fase 2: dia só conta como estudado com tempo real > 0, a
          // mesma regra da sequência das outras telas (sessão zerada não
          // cumpre dia do plano nem mantém sequência).
          if (minutes > 0) {
            if (key >= weekStartKey && key <= todayKey) studiedDow.add(dayOfWeekForDateKey(key))
          }
        }
      }
    }

    // Questões de question_attempts
    if (attemptsRes.data && attemptsRes.data.length > 0) {
      const attemptsCount = attemptsRes.data.length
      const correctCount = attemptsRes.data.filter((a) => a.correct).length
      // Se não foram registradas via study_history, somar
      if (facts.totalQuestions < attemptsCount) {
        facts.totalQuestions = Math.max(facts.totalQuestions, attemptsCount)
        facts.totalCorrect = Math.max(facts.totalCorrect, correctCount)
      }
    }

    facts.distinctTopicsStudied = distinctTopics.size
    // Fase 2 — SEQUÊNCIA FONTE ÚNICA. Conquistas montava o próprio
    // conjunto de dias (qualquer sessão, mesmo com 0 minuto) e mostrava
    // 2 dias contra 1 em Dashboard/Estatísticas/Ranking. Agora usa as
    // MESMAS funções das outras telas: uniqueDaysStudied de
    // computeStudyTimeFromHistory (dia em America/Sao_Paulo, só com
    // duration_minutes > 0) + calculateStreaks (hoje ainda não estudou
    // não quebra). Dia futuro é descartado antes (A1: sessão futura não
    // pontua nem desbloqueia). `streak` = atual; `longestStreak` =
    // recorde, que avalia as medalhas de constância.
    const studiedDays = new Set(
      [...computeStudyTimeFromHistory(historyRes.data ?? [], now).uniqueDaysStudied].filter(
        (dayKey) => dayKey <= todayKey,
      ),
    )
    const streaks = calculateStreaks(studiedDays, todayKey)
    facts.streak = streaks.currentStreak
    facts.longestStreak = streaks.longestStreak
    facts.firstSessionAt = firstAt
    facts.lastSessionAt = lastAt

    if (facts.totalQuestions > 0) {
      facts.overallAccuracy = Math.round((facts.totalCorrect / facts.totalQuestions) * 100)
    }

    // Médias de simulados
    if (simuladosRes.data && simuladosRes.data.length > 0) {
      let totalSimPct = 0
      let validSims = 0
      for (const s of simuladosRes.data) {
        const pct = simuladoPercentage(s)
        if (pct !== null) {
          totalSimPct += pct
          validSims += 1
        }
      }
      if (validSims > 0) {
        facts.simuladoAvgScore = Math.round(totalSimPct / validSims)
      }
    }

    // Disciplinas fortes e especialistas
    for (const stats of disciplineStats.values()) {
      if (stats.answered >= 30) {
        const acc = Math.round((stats.correct / stats.answered) * 100)
        if (acc > facts.bestDisciplineAcc30) facts.bestDisciplineAcc30 = acc
      }
      if (stats.answered >= 50) {
        const acc = Math.round((stats.correct / stats.answered) * 100)
        if (acc > facts.bestDisciplineAcc50) facts.bestDisciplineAcc50 = acc
      }
    }

    // Plano ativo e aderência
    const activePlan = plansRes.data?.find((p) => p.active)
    if (activePlan) {
      const { data: planItems, error: planItemsError } = await supabase
        .from("study_plan_items")
        .select("day_of_week")
        .eq("study_plan_id", activePlan.id)

      // Fase 2: erro aqui também não vira "0 dias planejados".
      if (planItemsError || planItems === null) {
        return unavailableResult(["planItems"])
      }

      const plannedDow = new Set(
        (planItems ?? []).map((i) => Number((i as { day_of_week: unknown }).day_of_week)),
      )
      const plannedDays = [...plannedDow].filter((d) => d >= 0 && d <= todayDow)
      facts.planDaysTotal = plannedDays.length
      facts.planDaysDone = plannedDays.filter((d) => studiedDow.has(d)).length

      if (facts.planDaysTotal > 0) {
        facts.adherencePercentage = Math.round((facts.planDaysDone / facts.planDaysTotal) * 100)
      }
    }

    // Fase 2 — CONQUISTA PERMANENTE. Deriva dos fatos, lê os
    // desbloqueios persistidos e grava os novos de forma idempotente
    // (RPC security definer, on conflict do nothing). A lista final é a
    // união: persistida continua desbloqueada mesmo se os fatos caírem
    // depois. ENQUANTO a migração 20261222_fase2_conquistas_
    // desbloqueios_permanentes.sql não for aplicada, a leitura falha
    // com tabela/função inexistente e degradamos honestamente: vale só
    // a derivação atual (com recorde de sequência) e
    // unlockPersistence="unavailable" avisa a tela a não prometer
    // permanência. Falha de leitura/gravação por outro motivo também
    // degrada assim (com registro no Sentry), sem derrubar a tela nem
    // transformar fato bom em zero.
    // Ideia 7: depois de 20261224_conquistas_validacao_fatos.sql a RPC
    // recalcula os fatos no SQL e filtra silenciosamente id sem fato —
    // ele não volta em recordedRows, mas segue na união pela derivação
    // atual e a próxima visita tenta persistir de novo.
    const derivedIds = derivedUnlockedAchievementIds(facts)
    let persistedUnlocks: PersistedAchievementUnlock[] = []
    let unlockPersistence: AchievementUnlockPersistence = "unavailable"

    const { data: unlockRows, error: unlockReadError } = await supabase
      .from("achievement_unlocks")
      .select("achievement_id, unlocked_at")
      .eq("user_id", user.id)

    if (!unlockReadError && unlockRows !== null) {
      persistedUnlocks = (unlockRows as { achievement_id: unknown; unlocked_at: unknown }[])
        .filter(
          (row) => typeof row.achievement_id === "string" && typeof row.unlocked_at === "string",
        )
        .map((row) => ({
          achievementId: row.achievement_id as string,
          unlockedAt: row.unlocked_at as string,
        }))

      const newIds = newlyUnlockedAchievementIds(
        derivedIds,
        persistedUnlocks.map((unlock) => unlock.achievementId),
      )

      if (newIds.length === 0) {
        unlockPersistence = "persisted"
      } else {
        const { data: recordedRows, error: recordError } = await supabase.rpc(
          "record_achievement_unlocks",
          { p_achievement_ids: newIds },
        )
        if (!recordError && recordedRows !== null) {
          unlockPersistence = "persisted"
          const recorded = (
            recordedRows as { achievement_id: unknown; unlocked_at: unknown }[]
          )
            .filter(
              (row) =>
                typeof row.achievement_id === "string" && typeof row.unlocked_at === "string",
            )
            .map((row) => ({
              achievementId: row.achievement_id as string,
              unlockedAt: row.unlocked_at as string,
            }))
          const byId = new Map(persistedUnlocks.map((unlock) => [unlock.achievementId, unlock]))
          for (const unlock of recorded) byId.set(unlock.achievementId, unlock)
          persistedUnlocks = [...byId.values()]
        } else if (!isUnlockPersistenceMissing(recordError)) {
          logServerError("getAchievementsAction.recordUnlocks", recordError)
          Sentry.captureException(
            recordError instanceof Error
              ? recordError
              : new Error("Erro ao persistir desbloqueios de conquistas."),
            { tags: { feature: "achievements" } },
          )
        }
      }
    } else if (!isUnlockPersistenceMissing(unlockReadError)) {
      logServerError("getAchievementsAction.readUnlocks", unlockReadError)
      Sentry.captureException(
        unlockReadError instanceof Error
          ? unlockReadError
          : new Error("Erro ao ler desbloqueios de conquistas."),
        { tags: { feature: "achievements" } },
      )
    }

    facts.persistedUnlocks = persistedUnlocks
    facts.unlockPersistence = unlockPersistence
    facts.unlockedAchievementIds = mergeUnlockedAchievementIds(
      derivedIds,
      persistedUnlocks.map((unlock) => unlock.achievementId),
    )

    return { data: facts, error: null, unavailableSources: [] }
  } catch (err) {
    logServerError("getAchievementsAction", err)
    Sentry.captureException(err instanceof Error ? err : new Error("Erro ao carregar conquistas."), {
      tags: { feature: "achievements" },
    })
    return {
      data: null,
      error: safeErrorMessage(err, "Erro ao carregar conquistas."),
    }
  }
}
