/**
 * Fase 3a (números honestos 2) — regras puras compartilhadas por
 * Planejamento, Dashboard/home, Planos e topo. Fonte única para:
 *
 * 1. Minutos por disciplina no card de metas: a meta do período é rateada
 *    pela participação da disciplina no ciclo e o estudado do período é
 *    rateado pela participação da disciplina no ESTUDADO dos blocos
 *    (denominador = soma do estudado, nunca o total do ciclo). Antes o
 *    estudado usava o total do ciclo como denominador: disciplina com
 *    50% do ciclo e 50% da meta cumprida virava 25% na linha. O rateio
 *    usa maior resto (desempate determinístico pela ordem), então a soma
 *    das linhas fecha exatamente com o cabeçalho (meta e estudado).
 *
 * 2. Teto de meta na home: o NÚMERO percentual é sem teto em todos os
 *    widgets (90 de 50 = 180% em Questões, Metas e horas); só a BARRA
 *    satura em 100%. Os widgets rotulam "da meta (sem teto)".
 *
 * 4. Escopo do plano: plano legado sem vínculo (`target_id` NULL) continua
 *    valendo (regra P0), mas é rotulado como legado — nunca como "plano
 *    do concurso atual". Pendência tem uma fonte única de cálculo (a
 *    soma de `pendingByDiscipline`); banner, botão/métrica e painel leem
 *    o mesmo valor, nunca o `pending_minutes` histórico do último evento
 *    nem o campo `totalPendingMinutes` solto. Bloco pendente agendado
 *    pelo servidor para o dia vence o rótulo de descanso/plantão.
 */

/** Rótulo único do plano legado sem vínculo, usado em todas as telas. */
export const LEGACY_PLAN_LABEL = "Plano legado (sem vínculo com concurso)"

export const LEGACY_PLAN_NOTE =
  "Plano legado sem vínculo com concurso: continua valendo, mas não é o plano do concurso atual."

/** `true` quando o plano não tem vínculo com concurso (legado, regra P0). */
export function isLegacyPlanTarget(
  targetId: string | null | undefined,
): boolean {
  return !targetId
}

/**
 * Percentual da meta SEM teto (90/50 = 180). `null` sem meta válida —
 * a tela mostra "—", nunca um percentual inventado.
 */
export function goalPercentUncapped(
  achieved: number | null | undefined,
  target: number | null | undefined,
): number | null {
  if (achieved === null || achieved === undefined) return null
  if (target === null || target === undefined || !(target > 0)) return null
  if (!Number.isFinite(achieved) || !Number.isFinite(target)) return null
  return Math.round((Math.max(0, achieved) / target) * 100)
}

/** Largura da barra: é o único lugar onde o teto de 100% se aplica. */
export function goalBarWidthPercent(
  percent: number | null | undefined,
): number {
  if (percent === null || percent === undefined) return 0
  if (!Number.isFinite(percent)) return 0
  return Math.max(0, Math.min(100, percent))
}

/**
 * Rateia `total` (inteiro, minutos) proporcionalmente aos pesos, com
 * maior resto e desempate pela ordem de entrada. A soma do resultado é
 * exatamente `round(total)` quando há ao menos uma linha — é isso que
 * faz as linhas fecharem com o cabeçalho. Pesos todos zerados: rateio
 * igual (sem inventar peso por disciplina, mas sem perder minutos).
 */
export function allocateProportional(
  total: number,
  weights: readonly number[],
): number[] {
  const roundedTotal = Math.max(0, Math.round(total) || 0)
  if (weights.length === 0) return []
  const cleanWeights = weights.map((w) => Math.max(0, Number(w) || 0))
  const weightSum = cleanWeights.reduce((acc, w) => acc + w, 0)
  const effectiveWeights =
    weightSum > 0 ? cleanWeights : cleanWeights.map(() => 1)
  const effectiveSum = effectiveWeights.reduce((acc, w) => acc + w, 0)
  const exact = effectiveWeights.map(
    (w) => (w / effectiveSum) * roundedTotal,
  )
  const floors = exact.map((value) => Math.floor(value))
  let remainder = roundedTotal - floors.reduce((acc, v) => acc + v, 0)
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index)
  const result = [...floors]
  for (const entry of order) {
    if (remainder <= 0) break
    result[entry.index] = (result[entry.index] ?? 0) + 1
    remainder -= 1
  }
  return result
}

export interface DisciplineGoalInput {
  id: string
  name: string
  color: string
  /** Minutos planejados da disciplina no ciclo (soma dos blocos). */
  totalDuration: number
  /** Minutos estudados registrados nos blocos da disciplina. */
  totalStudied: number
}

export interface DisciplineGoalRow {
  id: string
  name: string
  color: string
  targetMinutes: number
  studiedMinutes: number
  missingMinutes: number
  /** Percentual da meta da disciplina, sem teto (barra satura à parte). */
  percentage: number
}

/**
 * Linhas do card "Metas e progresso". Com meta do período, meta e
 * estudado do cabeçalho são rateados entre as disciplinas (meta pelo
 * peso no ciclo; estudado pela participação no estudado dos blocos, ou
 * pelo peso no ciclo quando nenhum bloco tem estudado registrado) e a
 * soma das linhas fecha com o cabeçalho. Sem meta do período, as linhas
 * são os próprios blocos agregados.
 */
export function buildDisciplineGoalRows(
  disciplines: readonly DisciplineGoalInput[],
  periodGoal: { goalMinutes: number; studiedMinutes: number } | null,
): DisciplineGoalRow[] {
  if (!periodGoal) {
    return disciplines.map((d) => {
      const targetMinutes = Math.max(0, Math.round(d.totalDuration) || 0)
      const studiedMinutes = Math.max(0, Math.round(d.totalStudied) || 0)
      return {
        id: d.id,
        name: d.name,
        color: d.color,
        targetMinutes,
        studiedMinutes,
        missingMinutes: Math.max(0, targetMinutes - studiedMinutes),
        percentage: goalPercentUncapped(studiedMinutes, targetMinutes) ?? 0,
      }
    })
  }
  const targets = allocateProportional(
    periodGoal.goalMinutes,
    disciplines.map((d) => d.totalDuration),
  )
  const studiedSum = disciplines.reduce(
    (acc, d) => acc + Math.max(0, d.totalStudied || 0),
    0,
  )
  const studiedWeights =
    studiedSum > 0
      ? disciplines.map((d) => d.totalStudied)
      : disciplines.map((d) => d.totalDuration)
  const studied = allocateProportional(
    periodGoal.studiedMinutes,
    studiedWeights,
  )
  return disciplines.map((d, index) => {
    const targetMinutes = targets[index] ?? 0
    const studiedMinutes = studied[index] ?? 0
    return {
      id: d.id,
      name: d.name,
      color: d.color,
      targetMinutes,
      studiedMinutes,
      missingMinutes: Math.max(0, targetMinutes - studiedMinutes),
      percentage: goalPercentUncapped(studiedMinutes, targetMinutes) ?? 0,
    }
  })
}

export interface PendingByDiscipline {
  disciplineId: string
  disciplineName: string
  pendingMinutes: number
}

/**
 * Fonte única da pendência exibida: soma de `pendingByDiscipline`.
 * Banner, métrica/botão e painel chamam esta função com o mesmo payload
 * — o valor é o mesmo em todos, em qualquer visita. O
 * `totalPendingMinutes` do payload e o `pending_minutes` do último
 * evento de replanejamento NÃO são lidos aqui de propósito: o primeiro
 * duplicaria a conta e o segundo é histórico (valor da época do
 * reajuste, não a pendência atual).
 */
export function pendingMinutesTotal(
  pendingByDiscipline: readonly PendingByDiscipline[] | null | undefined,
): number {
  if (!pendingByDiscipline) return 0
  return pendingByDiscipline.reduce(
    (acc, entry) => acc + Math.max(0, Math.round(entry.pendingMinutes) || 0),
    0,
  )
}

/** Chave YYYY-MM-DD de hoje em America/Sao_Paulo (fuso do servidor). */
export function saoPauloTodayKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now)
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

/**
 * Cache de ReplanInfo só vale no mesmo dia (America/Sao_Paulo) em que foi
 * gravado: cache de ontem/outra visita não semeia pendência nem blocos
 * de hoje. Payload sem `todayStr` (formato antigo) é descartado.
 */
export function isReplanCacheCurrent(
  cached: { todayStr?: unknown } | null | undefined,
  todayKey: string,
): boolean {
  return Boolean(cached) && cached?.todayStr === todayKey
}

export type DailyEmptyKind = "plantao" | "descanso" | "sem-plano" | null

/**
 * Estado do dia no Planejamento/Dashboard. Bloco agendado pelo servidor
 * para o dia (inclusive pendência redistribuída) sempre aparece — o dia
 * não pode ser ao mesmo tempo "descanso programado" e ter bloco
 * pendente. Descanso/plantão só quando o servidor não agendou nada.
 */
export function resolveDailyEmptyKind(input: {
  serverBlockCount: number
  isDutyDay: boolean
  isStudyDay: boolean
  hasCycleBlocks: boolean
}): DailyEmptyKind {
  if (input.serverBlockCount > 0) return null
  if (!input.hasCycleBlocks) return "sem-plano"
  if (input.isDutyDay) return "plantao"
  if (!input.isStudyDay) return "descanso"
  return "descanso"
}
