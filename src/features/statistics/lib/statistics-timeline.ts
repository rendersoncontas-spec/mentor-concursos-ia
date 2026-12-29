// ============================================================================
// Linha do tempo / Tempo de estudo (gráficos por matéria, estilo Aprovado
// melhorado) — agregação pura a partir das sessões já carregadas.
//
// Períodos: Semana (barras por dia), Mês (por semana), Ano (por mês),
// Total (por ano) e Customizar (granularidade pelo tamanho do intervalo).
// Dia/semana seguem as definições existentes do motor: dateKeyOf no fuso
// America/Sao_Paulo e semana começando no dia configurado pelo aluno.
// Minutos = durationMinutes da sessão, a mesma definição dos buckets das
// Estatísticas — nenhum número novo é inventado aqui, só reagrupado.
//
// Séries: matérias (disciplina), conteúdos (tópicos de uma matéria) ou
// tipos de estudo. No máximo 8 séries + "Outros" somando o restante, para
// o gráfico continuar legível no celular; o total continua sendo o total
// do período, com ou sem o agrupamento em "Outros".
// ============================================================================

import {
  addDaysToKey,
  dateKeyOf,
  daysBetweenKeys,
  todayKey,
  weekStartKeyOf,
  type SessionRecord,
} from "@/application/study-analytics/engine/stats-engine"
import { typeLabel } from "@/features/statistics/components/statistics-center-format"

const TIMEZONE = "America/Sao_Paulo"
export const TIMELINE_MAX_SERIES = 8

export type TimelineMode = "week" | "month" | "year" | "total" | "custom"
export type TimelineDimension = "discipline" | "topic" | "studyType"
export type TimelineGranularity = "day" | "week" | "month" | "year"

export interface TimelinePeriod {
  startKey: string
  endKey: string
  label: string
  granularity: TimelineGranularity
  /** Dias corridos do período (denominador da média por dia do período). */
  periodDays: number
}

export interface TimelineSeries {
  id: string
  name: string
  minutes: number
  /** Participação no total do período, 0–100 (0 quando não há total). */
  sharePct: number
}

export interface TimelineBucket {
  key: string
  label: string
  totalMinutes: number
  /** Minutos por id de série (só séries presentes no bucket). */
  values: Record<string, number>
}

export interface TimelineData {
  period: TimelinePeriod
  buckets: TimelineBucket[]
  series: TimelineSeries[]
  totalMinutes: number
  /** Dias do período com pelo menos 1 minuto estudado. */
  studiedDays: number
}

const MONTH_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
const MONTH_LONG = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
]

function shortKeyLabel(key: string): string {
  const [, month, day] = key.split("-")
  return `${Number(day)} ${MONTH_SHORT[Number(month) - 1] ?? ""}`
}

function monthStartKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}-01`
}

function monthEndKey(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`
}

function shiftMonth(year: number, month: number, offset: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + offset
  return { year: Math.floor(total / 12), month: (total % 12) + 1 }
}

/**
 * Resolve o período exibido. `offset` navega para trás/frente na unidade
 * do modo (semanas, meses ou anos); Total e Customizar ignoram o offset.
 * `sessionKeys` (dias com sessão) só é usado no Total, para o período ir
 * do primeiro ao último ano estudado.
 */
export function resolveTimelinePeriod(
  mode: TimelineMode,
  offset: number,
  now: Date,
  weekStartDay: number,
  customStart: string,
  customEnd: string,
  sessionKeys: string[] = [],
): TimelinePeriod {
  const today = todayKey(now, TIMEZONE)
  const [todayYear, todayMonth] = today.split("-").map(Number) as [number, number, number]

  if (mode === "week") {
    const base = weekStartKeyOf(today, weekStartDay) ?? today
    const startKey = addDaysToKey(base, offset * 7) ?? base
    const endKey = addDaysToKey(startKey, 6) ?? startKey
    return {
      startKey,
      endKey,
      label: `${shortKeyLabel(startKey)} – ${shortKeyLabel(endKey)}`,
      granularity: "day",
      periodDays: 7,
    }
  }

  if (mode === "month") {
    const { year, month } = shiftMonth(todayYear, todayMonth, offset)
    const startKey = monthStartKey(year, month)
    const endKey = monthEndKey(year, month)
    return {
      startKey,
      endKey,
      label: `${MONTH_LONG[month - 1]} de ${year}`,
      granularity: "week",
      periodDays: daysBetweenKeys(startKey, endKey) + 1,
    }
  }

  if (mode === "year") {
    const year = todayYear + offset
    return {
      startKey: `${year}-01-01`,
      endKey: `${year}-12-31`,
      label: String(year),
      granularity: "month",
      periodDays: daysBetweenKeys(`${year}-01-01`, `${year}-12-31`) + 1,
    }
  }

  if (mode === "total") {
    const years = sessionKeys.map((k) => Number(k.slice(0, 4))).filter((y) => y > 0)
    const firstYear = years.length > 0 ? Math.min(...years) : todayYear
    const lastYear = years.length > 0 ? Math.max(...years) : todayYear
    const startKey = `${firstYear}-01-01`
    const endKey = `${lastYear}-12-31`
    return {
      startKey,
      endKey,
      label: firstYear === lastYear ? String(firstYear) : `${firstYear} – ${lastYear}`,
      granularity: "year",
      periodDays: daysBetweenKeys(startKey, endKey) + 1,
    }
  }

  // Customizar: sem as duas datas (ou invertidas), últimos 30 dias.
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(customStart) &&
    /^\d{4}-\d{2}-\d{2}$/.test(customEnd) &&
    customStart <= customEnd
  const startKey = valid ? customStart : (addDaysToKey(today, -29) ?? today)
  const endKey = valid ? customEnd : today
  const periodDays = daysBetweenKeys(startKey, endKey) + 1
  let granularity: TimelineGranularity = "month"
  if (periodDays <= 31) granularity = "day"
  else if (periodDays <= 183) granularity = "week" 
  return {
    startKey,
    endKey,
    label: `${shortKeyLabel(startKey)} – ${shortKeyLabel(endKey)}`,
    granularity,
    periodDays,
  }
}

function bucketKeyOf(dateKey: string, granularity: TimelineGranularity, weekStartDay: number): string {
  if (granularity === "day") return dateKey
  if (granularity === "week") return weekStartKeyOf(dateKey, weekStartDay) ?? dateKey
  if (granularity === "month") return dateKey.slice(0, 7)
  return dateKey.slice(0, 4)
}

function bucketLabelOf(key: string, granularity: TimelineGranularity, period: TimelinePeriod): string {
  if (granularity === "day") return shortKeyLabel(key)
  if (granularity === "week") {
    // A primeira semana do mês pode começar no mês anterior; o rótulo usa
    // o primeiro dia dentro do período para não parecer semana de outro mês.
    return shortKeyLabel(key < period.startKey ? period.startKey : key)
  }
  if (granularity === "month") return MONTH_SHORT[Number(key.slice(5, 7)) - 1] ?? key
  return key
}

/** Chaves de bucket do período, em ordem, incluindo buckets vazios. */
function periodBucketKeys(period: TimelinePeriod, weekStartDay: number): string[] {
  const keys: string[] = []
  if (period.granularity === "day") {
    for (let key: string | null = period.startKey; key && key <= period.endKey; key = addDaysToKey(key, 1)) {
      keys.push(key)
    }
    return keys
  }
  if (period.granularity === "week") {
    let key = weekStartKeyOf(period.startKey, weekStartDay) ?? period.startKey
    while (key <= period.endKey) {
      keys.push(key)
      const next = addDaysToKey(key, 7)
      if (!next) break
      key = next
    }
    return keys
  }
  if (period.granularity === "month") {
    let [year, month] = period.startKey.split("-").map(Number) as [number, number, number]
    const endMonth = period.endKey.slice(0, 7)
    for (;;) {
      const key = `${year}-${String(month).padStart(2, "0")}`
      keys.push(key)
      if (key >= endMonth) break
      ;({ year, month } = shiftMonth(year, month, 1))
    }
    return keys
  }
  const firstYear = Number(period.startKey.slice(0, 4))
  const lastYear = Number(period.endKey.slice(0, 4))
  for (let year = firstYear; year <= lastYear; year++) keys.push(String(year))
  return keys
}

function seriesOf(
  session: SessionRecord,
  dimension: TimelineDimension,
  disciplineNames: ReadonlyMap<string, string>,
): { id: string; name: string } {
  if (dimension === "topic") {
    const topic = session.topicName?.trim()
    return topic ? { id: topic, name: topic } : { id: "__sem_topico", name: "Sem tópico" }
  }
  if (dimension === "studyType") {
    const type = session.studyType?.trim()
    return type ? { id: type, name: typeLabel(type) } : { id: "__sem_tipo", name: "Sem tipo" }
  }
  if (!session.disciplineId) return { id: "__sem_disciplina", name: "Sem disciplina" }
  return {
    id: session.disciplineId,
    name: disciplineNames.get(session.disciplineId) ?? session.disciplineName ?? session.disciplineId,
  }
}

/**
 * Agrega as sessões do período em buckets empilháveis por série.
 * `topicDisciplineId` só vale na dimensão "topic" (conteúdos daquela
 * matéria); sem ele, conteúdos de todas as matérias.
 */
export function buildTimelineData(
  sessions: SessionRecord[],
  period: TimelinePeriod,
  dimension: TimelineDimension,
  weekStartDay: number,
  disciplineNames: ReadonlyMap<string, string> = new Map(),
  topicDisciplineId: string | null = null,
): TimelineData {
  const bucketKeys = periodBucketKeys(period, weekStartDay)
  const buckets = new Map<string, TimelineBucket>(
    bucketKeys.map((key) => [
      key,
      { key, label: bucketLabelOf(key, period.granularity, period), totalMinutes: 0, values: {} },
    ]),
  )
  const seriesTotals = new Map<string, { name: string; minutes: number }>()
  const studiedDayKeys = new Set<string>()
  let totalMinutes = 0

  for (const session of sessions) {
    if (dimension === "topic" && topicDisciplineId && session.disciplineId !== topicDisciplineId) {
      continue
    }
    const dateKey = dateKeyOf(session.startedAt, TIMEZONE)
    if (!dateKey || dateKey < period.startKey || dateKey > period.endKey) continue
    const minutes = Math.max(0, session.durationMinutes || 0)
    if (minutes <= 0) continue
    const bucket = buckets.get(bucketKeyOf(dateKey, period.granularity, weekStartDay))
    if (!bucket) continue
    const series = seriesOf(session, dimension, disciplineNames)
    bucket.values[series.id] = (bucket.values[series.id] ?? 0) + minutes
    bucket.totalMinutes += minutes
    const total = seriesTotals.get(series.id) ?? { name: series.name, minutes: 0 }
    total.minutes += minutes
    seriesTotals.set(series.id, total)
    studiedDayKeys.add(dateKey)
    totalMinutes += minutes
  }

  const ranked = [...seriesTotals.entries()]
    .map(([id, value]) => ({ id, name: value.name, minutes: value.minutes }))
    .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name))

  // Acima do teto, o restante vira "Outros" também dentro dos buckets,
  // para a pilha continuar somando o total do período.
  let series: TimelineSeries[]
  if (ranked.length > TIMELINE_MAX_SERIES) {
    const kept = ranked.slice(0, TIMELINE_MAX_SERIES)
    const rest = ranked.slice(TIMELINE_MAX_SERIES)
    const restIds = new Set(rest.map((s) => s.id))
    for (const bucket of buckets.values()) {
      let others = 0
      for (const id of restIds) {
        others += bucket.values[id] ?? 0
        delete bucket.values[id]
      }
      if (others > 0) bucket.values["__outros"] = others
    }
    series = [
      ...kept,
      {
        id: "__outros",
        name: "Outros",
        minutes: rest.reduce((acc, s) => acc + s.minutes, 0),
      },
    ].map((s) => ({
      ...s,
      sharePct: totalMinutes > 0 ? (s.minutes / totalMinutes) * 100 : 0,
    }))
  } else {
    series = ranked.map((s) => ({
      ...s,
      sharePct: totalMinutes > 0 ? (s.minutes / totalMinutes) * 100 : 0,
    }))
  }

  return {
    period,
    buckets: [...buckets.values()],
    series,
    totalMinutes,
    studiedDays: studiedDayKeys.size,
  }
}
