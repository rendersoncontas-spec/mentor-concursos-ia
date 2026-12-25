/**
 * Fase 2 (conquistas confiáveis) — avaliação pura e contrato de fatos.
 *
 * CONTRATO PARA A TELA (src/features/conquistas/** consome; não re-derivar
 * sozinha sem este módulo):
 *
 * 1. FALHA NÃO É ZERO. `getAchievementsAction` só devolve `data` quando
 *    TODAS as fontes de fatos responderam. Se qualquer fonte falhar, o
 *    retorno é `{ data: null, error, unavailableSources: [...] }` — nunca
 *    fatos zerados silenciosos. "Sem dados ainda" (conta nova) é `data`
 *    presente com zeros legítimos e `unavailableSources: []`; "falhou" é
 *    `data: null` com `unavailableSources` não vazio. Com `data: null` a
 *    tela mostra erro/tentar de novo e NÃO marca conquistas como vistas
 *    nem celebra nada (primeira visita com falha não pode marcar vistas
 *    parciais e celebrar errado depois). Use
 *    `achievementsResultAllowsCelebration` como guarda dessa decisão.
 *
 * 2. CONQUISTA PERMANENTE. `facts.unlockedAchievementIds` é a lista
 *    autoritativa de desbloqueadas: união do que os fatos atuais derivam
 *    com os desbloqueios persistidos (`achievement_unlocks`, migração
 *    20261222_fase2_conquistas_desbloqueios_permanentes.sql). Desbloqueio
 *    persistido NÃO volta a cinza quando a sequência quebra, a acurácia
 *    cai ou um simulado é excluído. A tela deve considerar desbloqueada
 *    toda conquista cujo id esteja nessa lista, mesmo que a derivação
 *    pelos fatos atuais, sozinha, dissesse o contrário.
 *    `facts.persistedUnlocks` traz id + `unlockedAt` dos persistidos.
 *
 * 3. DEGRADAÇÃO SEM A MIGRAÇÃO. Enquanto a migração não for aplicada (ou
 *    se a leitura/gravação dos desbloqueios falhar), a action devolve
 *    `facts.unlockPersistence: "unavailable"` e `unlockedAchievementIds`
 *    só com a derivação atual: a tela funciona como antes, mas NÃO deve
 *    prometer permanência nesse estado. Com a migração aplicada e a
 *    gravação ok, `unlockPersistence: "persisted"`.
 *
 * 4. SEQUÊNCIA. `facts.streak` é a sequência ATUAL pela mesma definição
 *    de Dashboard/Estatísticas/Ranking (dia em America/Sao_Paulo, só dia
 *    com tempo de estudo real > 0, "hoje ainda não estudou" não quebra,
 *    sessão futura não conta). `facts.longestStreak` é o RECORDE (maior
 *    sequência já atingida) e é ele que avalia as conquistas STREAK_* e
 *    PLAN_MASTER_4_WEEKS: quebrar a sequência não re-bloqueia medalha de
 *    constância mesmo antes da tabela de desbloqueios existir. Texto de
 *    "sequência atual" usa `streak`; progresso da medalha usa o recorde.
 *
 * 5. VALIDAÇÃO NO BANCO (ideia 7, migração
 *    20261224_conquistas_validacao_fatos.sql, depois da banco_vivo). A RPC
 *    `record_achievement_unlocks` recalcula os fatos no SQL com as mesmas
 *    fórmulas daqui e só grava id que atinge o limiar; id sem fato é
 *    filtrado silenciosamente (não grava nem retorna, sem derrubar o lote)
 *    e id já persistido retorna sem revalidar. REPLAN_* nunca grava (fato
 *    0). Como a lista da tela é derivação ∪ persistidos, um id filtrado
 *    continua aparecendo pela derivação atual — só não ganha permanência
 *    até o fato existir no banco.
 */

import {
  ACHIEVEMENTS_LIST,
  type AchievementDefinition,
} from "./achievements.types"

/** Fontes de fatos das conquistas; qualquer falha torna o resultado indisponível. */
export type AchievementSourceId =
  | "history"
  | "attempts"
  | "reviews"
  | "simulados"
  | "plans"
  | "planItems"
  | "profile"
  | "editalCoverage"

/** Desbloqueio já persistido no banco (permanente). */
export interface PersistedAchievementUnlock {
  achievementId: string
  unlockedAt: string
}

/**
 * "persisted": desbloqueios lidos/gravados em `achievement_unlocks`.
 * "unavailable": migração ainda não aplicada ou leitura/gravação falhou —
 * vale só a derivação atual, sem promessa de permanência.
 */
export type AchievementUnlockPersistence = "persisted" | "unavailable"

/**
 * Fatos mínimos para avaliar desbloqueio. Espelha os campos de
 * `AchievementsFacts` (application) sem importar a Server Action, para o
 * domínio continuar puro e utilizável dos dois lados.
 */
export interface AchievementFactsInput {
  /** Sequência atual (definição única das outras telas). */
  streak: number
  /** Recorde de sequência; ausente em fixtures antigos = usa `streak`. */
  longestStreak?: number
  totalMinutes: number
  totalQuestions: number
  overallAccuracy: number
  reviews: number
  simulados: number
  /**
   * Fase 3B (item 3): média ÚNICA de simulados = acertos totais ÷ questões
   * totais × 100 (inteiro), a mesma de Simulados e do Mentor — nunca a
   * média simples dos percentuais de cada simulado. Ver
   * `simuladoAverageScore`.
   */
  simuladoAvgScore: number
  plans: number
  sessions: number
  onboardingCompleted: boolean
  morningSessions: number
  afternoonSessions: number
  nightSessions: number
  distinctTopicsStudied: number
  bestDisciplineAcc30: number
  bestDisciplineAcc50: number
  planDaysTotal: number
  planDaysDone: number
  adherencePercentage: number
  replanRecoveredCount: number
  editalTopicsTotal: number
  editalTopicsStudied: number
}

/**
 * Fase 3B (item 3) — média de simulados das conquistas, definição única:
 * Σ acertos ÷ Σ questões × 100 (inteiro, como os demais fatos), igual à
 * "Média de acertos" de Simulados (computePanelStats) e à do Mentor.
 * Antes era a média simples dos percentuais (um simulado de 10 questões
 * pesava igual a um de 100: 90% aqui contra 82% em Simulados).
 *
 * `score_percentage` NÃO entra: percentual solto, sem acertos/questões,
 * não tem peso honesto nessa soma. Linha sem questões válidas fica fora
 * da média (a contagem de simulados é fato separado); sem nenhuma linha
 * válida, 0 — o mesmo zero legítimo de "sem simulados" nos fatos.
 */
export function simuladoAverageScore(
  rows: readonly { total_questions: number | null; total_correct: number | null }[],
): number {
  let questions = 0
  let correct = 0
  for (const row of rows) {
    const q = Number(row.total_questions)
    if (!Number.isFinite(q) || q <= 0) continue
    const c = Number(row.total_correct ?? 0)
    questions += q
    correct += Number.isFinite(c) ? Math.min(q, Math.max(0, c)) : 0
  }
  if (questions <= 0) return 0
  return Math.round((correct / questions) * 100)
}

/** Recorde de sequência usado na avaliação (nunca menor que a atual). */
export function achievementStreakRecord(facts: AchievementFactsInput): number {
  const record = facts.longestStreak ?? facts.streak
  return Math.max(record, facts.streak, 0)
}

function accuracyMinSample(id: string): number {
  switch (id) {
    case "ACCURACY_70":
      return 30
    case "ACCURACY_80":
      return 50
    case "ACCURACY_85":
      return 100
    case "ACCURACY_90":
      return 250
    case "ACCURACY_95":
      return 500
    default:
      return 30
  }
}

export interface AchievementEvaluation {
  unlocked: boolean
  currentValue: number
}

/**
 * Avaliação de desbloqueio por fatos (sem texto de tela). Mesmos critérios
 * que a tela aplicava, com uma correção: constância avalia pelo RECORDE
 * de sequência, não pela sequência atual.
 */
export function evaluateAchievementUnlock(
  def: AchievementDefinition,
  facts: AchievementFactsInput,
): AchievementEvaluation {
  const streakRecord = achievementStreakRecord(facts)
  const totalHours = Math.floor(facts.totalMinutes / 60)

  switch (def.id) {
    case "FIRST_ACCOUNT":
      return { unlocked: true, currentValue: 1 }
    case "FIRST_ONBOARDING":
      return {
        unlocked: facts.onboardingCompleted,
        currentValue: facts.onboardingCompleted ? 1 : 0,
      }
    case "FIRST_PLAN":
    case "PLAN_CREATED":
      return { unlocked: facts.plans >= 1, currentValue: facts.plans >= 1 ? 1 : 0 }
    case "FIRST_SESSION":
      return { unlocked: facts.sessions >= 1, currentValue: facts.sessions >= 1 ? 1 : 0 }
    case "FIRST_QUESTION":
      return {
        unlocked: facts.totalQuestions >= 1,
        currentValue: facts.totalQuestions >= 1 ? 1 : 0,
      }
    case "FIRST_REVIEW":
      return { unlocked: facts.reviews >= 1, currentValue: facts.reviews >= 1 ? 1 : 0 }

    case "STREAK_3_DAYS":
    case "STREAK_7_DAYS":
    case "STREAK_14_DAYS":
    case "STREAK_30_DAYS":
    case "STREAK_90_DAYS":
    case "STREAK_180_DAYS":
    case "STREAK_365_DAYS":
      return { unlocked: streakRecord >= def.targetValue, currentValue: streakRecord }

    case "HOURS_10":
    case "HOURS_50":
    case "HOURS_100":
    case "HOURS_250":
    case "HOURS_500":
    case "HOURS_750":
    case "HOURS_1000":
    case "HOURS_2000":
    case "HOURS_3000":
    case "HOURS_5000":
      return { unlocked: totalHours >= def.targetValue, currentValue: totalHours }

    case "QUESTIONS_1":
    case "QUESTIONS_50":
    case "QUESTIONS_250":
    case "QUESTIONS_500":
    case "QUESTIONS_1000":
    case "QUESTIONS_2500":
    case "QUESTIONS_5000":
    case "QUESTIONS_10000":
    case "QUESTIONS_25000":
      return {
        unlocked: facts.totalQuestions >= def.targetValue,
        currentValue: facts.totalQuestions,
      }

    case "ACCURACY_70":
    case "ACCURACY_80":
    case "ACCURACY_85":
    case "ACCURACY_90":
    case "ACCURACY_95":
      return {
        unlocked:
          facts.totalQuestions >= accuracyMinSample(def.id) &&
          facts.overallAccuracy >= def.targetValue,
        currentValue: facts.overallAccuracy,
      }

    case "REVIEWS_1":
    case "REVIEWS_10":
    case "REVIEWS_50":
    case "REVIEWS_100":
    case "REVIEWS_250":
    case "REVIEWS_500":
    case "REVIEWS_1000":
      return { unlocked: facts.reviews >= def.targetValue, currentValue: facts.reviews }

    case "SIMULADOS_1":
    case "SIMULADOS_5":
    case "SIMULADOS_10":
    case "SIMULADOS_25":
    case "SIMULADOS_50":
    case "SIMULADOS_100":
      return { unlocked: facts.simulados >= def.targetValue, currentValue: facts.simulados }

    case "PLAN_DAY_DONE":
      return {
        unlocked: facts.planDaysDone >= 1,
        currentValue: facts.planDaysDone >= 1 ? 1 : 0,
      }
    case "PLAN_WEEK_DONE": {
      const done = facts.planDaysTotal > 0 && facts.planDaysDone >= facts.planDaysTotal
      return { unlocked: done, currentValue: done ? 1 : 0 }
    }
    case "PLAN_ADHERENCE_80":
    case "PLAN_ADHERENCE_90":
      return {
        unlocked: facts.adherencePercentage >= def.targetValue,
        currentValue: facts.adherencePercentage,
      }
    case "PLAN_MASTER_4_WEEKS": {
      const unlocked = facts.adherencePercentage >= 90 && streakRecord >= 28
      const fullWeeks = Math.min(4, Math.floor(streakRecord / 7))
      return { unlocked, currentValue: unlocked ? 4 : Math.min(3, fullWeeks) }
    }
    case "REPLAN_FAST_RECOVERY":
    case "REPLAN_ROUTE_TURN":
      return {
        unlocked: facts.replanRecoveredCount >= 1,
        currentValue: facts.replanRecoveredCount >= 1 ? 1 : 0,
      }

    case "COVERAGE_FIRST_TOPIC":
      return {
        unlocked: facts.distinctTopicsStudied >= 1,
        currentValue: facts.distinctTopicsStudied,
      }
    case "COVERAGE_25_PCT":
    case "COVERAGE_50_PCT":
    case "COVERAGE_75_PCT":
    case "COVERAGE_90_PCT":
    case "COVERAGE_100_PCT": {
      if (facts.editalTopicsTotal <= 0) return { unlocked: false, currentValue: 0 }
      const pct = Math.min(
        100,
        Math.round((facts.editalTopicsStudied / facts.editalTopicsTotal) * 100),
      )
      return { unlocked: pct >= def.targetValue, currentValue: pct }
    }

    case "TIME_MORNING":
      return { unlocked: facts.morningSessions >= 5, currentValue: facts.morningSessions }
    case "TIME_AFTERNOON":
      return { unlocked: facts.afternoonSessions >= 5, currentValue: facts.afternoonSessions }
    case "TIME_NIGHT":
      return { unlocked: facts.nightSessions >= 5, currentValue: facts.nightSessions }
    case "DISCIPLINE_STRONG_POINT":
      return {
        unlocked: facts.bestDisciplineAcc30 >= def.targetValue,
        currentValue: facts.bestDisciplineAcc30,
      }
    case "DISCIPLINE_SPECIALIST":
      return {
        unlocked: facts.bestDisciplineAcc50 >= def.targetValue,
        currentValue: facts.bestDisciplineAcc50,
      }
    case "PERFORMANCE_APPROVAL_RANGE":
      return {
        unlocked: facts.simulados >= 3 && facts.simuladoAvgScore >= def.targetValue,
        currentValue: facts.simuladoAvgScore,
      }

    default:
      return { unlocked: false, currentValue: 0 }
  }
}

const KNOWN_ACHIEVEMENT_IDS = new Set(ACHIEVEMENTS_LIST.map((def) => def.id))

/** Ids desbloqueados só pela derivação dos fatos atuais. */
export function derivedUnlockedAchievementIds(facts: AchievementFactsInput): string[] {
  return ACHIEVEMENTS_LIST.filter((def) => evaluateAchievementUnlock(def, facts).unlocked).map(
    (def) => def.id,
  )
}

/**
 * União autoritativa: derivadas agora + persistidas antes. Persistida
 * continua desbloqueada mesmo se os fatos caírem; id desconhecido (legado
 * ou forjado) é ignorado. Ordem: a do catálogo.
 */
export function mergeUnlockedAchievementIds(
  derivedIds: readonly string[],
  persistedIds: readonly string[],
): string[] {
  const unlocked = new Set<string>()
  for (const id of [...derivedIds, ...persistedIds]) {
    if (KNOWN_ACHIEVEMENT_IDS.has(id)) unlocked.add(id)
  }
  return ACHIEVEMENTS_LIST.map((def) => def.id).filter((id) => unlocked.has(id))
}

/** Derivadas que ainda não estão persistidas (para gravar idempotente). */
export function newlyUnlockedAchievementIds(
  derivedIds: readonly string[],
  persistedIds: readonly string[],
): string[] {
  const persisted = new Set(persistedIds)
  return derivedIds.filter((id) => KNOWN_ACHIEVEMENT_IDS.has(id) && !persisted.has(id))
}

/**
 * Guarda da celebração/marcação de vistas: só com fatos completos.
 * Resultado com falha (data null ou fonte indisponível) nunca marca
 * vistas nem celebra — inclusive na primeira visita.
 */
export function achievementsResultAllowsCelebration(result: {
  data: unknown
  unavailableSources?: readonly AchievementSourceId[]
}): boolean {
  return result.data !== null && result.data !== undefined &&
    (result.unavailableSources === undefined || result.unavailableSources.length === 0)
}
