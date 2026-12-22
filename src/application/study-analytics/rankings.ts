import type { AnalyticsContext, RankingItem } from "./types"
import type { StudyHistory } from "@/domain/study-history/study-history.types"
import { sessionMinutes } from "./metrics"

type SessionWithDiscipline = StudyHistory & {
  disciplines: { name: string; area: string | null } | null
}

// Cast seguro (A0 item 4): duração inválida ("abc", null, objeto, NaN,
// negativa) vira 0 em vez de propagar NaN para somas/tendência/ordenação
// do ranking. String numérica simples passa. A1 (fechamento): o valor
// que passa é o tempo da fonte única (metrics.ts: duration_minutes
// inteiro >= 0) — fração arredonda como nas outras telas.
function safeDurationMinutes(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? sessionMinutes(value) : 0
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) return 0
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) && parsed > 0 ? sessionMinutes(parsed) : 0
  }
  return 0
}

export function getDisciplineRanking(ctx: AnalyticsContext, nowDate: Date = new Date()): RankingItem[] {
  return ctx.getCache('discipline_ranking', () => {
    // Para calcular a tendência, vamos dividir o período no meio
    // Ex: últimos 30 dias -> Compara dias 0-15 vs 16-30
    const now = nowDate.getTime()
    const halfPeriodMs = (ctx.periodDays / 2) * 24 * 60 * 60 * 1000
    const midpoint = now - halfPeriodMs

    const map = new Map<string, {
      name: string
      totalMinutes: number
      recentMinutes: number
      olderMinutes: number
      sessions: number
    }>()

    ctx.history.forEach(session => {
      // Ignora sessões sem disciplina mapeada (ex: estuda avulso sem disciplina ID)
      const withDiscipline = session as SessionWithDiscipline
      if (!session.discipline_id || !withDiscipline.disciplines?.name) return

      const id = session.discipline_id
      const name = withDiscipline.disciplines.name
      const duration = safeDurationMinutes(session.duration_minutes)
      const startedAt = new Date(session.started_at).getTime()
      // A1: sessão futura (ou data inválida) não conta no ranking — nem
      // minutos, nem tendência, nem nº de sessões.
      if (!Number.isFinite(startedAt) || startedAt > now) return

      const current = map.get(id) || { name, totalMinutes: 0, recentMinutes: 0, olderMinutes: 0, sessions: 0 }

      current.totalMinutes += duration
      current.sessions += 1

      if (startedAt >= midpoint) {
        current.recentMinutes += duration
      } else {
        current.olderMinutes += duration
      }

      map.set(id, current)
    })

    const ranking: RankingItem[] = []

    map.forEach((data, id) => {
      // Calcular trend
      let direction: 'UP' | 'DOWN' | 'STABLE' = 'STABLE'
      let percentage = 0

      if (data.olderMinutes > 0) {
        percentage = Math.round(((data.recentMinutes - data.olderMinutes) / data.olderMinutes) * 100)
        if (percentage > 5) direction = 'UP'
        else if (percentage < -5) direction = 'DOWN'
      } else if (data.recentMinutes > 0) {
        // Não estudou na primeira metade, estudou agora
        direction = 'UP'
        percentage = 100
      }

      ranking.push({
        id,
        name: data.name,
        value: data.totalMinutes,
        secondaryValue: data.sessions,
        trend: {
          direction,
          percentage: Math.abs(percentage)
        }
      })
    })

    // Ordenação determinística (regra documentada do ranking de matérias):
    // 1. pontos/minutos totais (desc)
    // 2. nº de sessões (desc) como desempate
    // 3. nome da disciplina (A-Z) como desempate final
    // Isso garante que o ranking nunca apresente ordem aleatória em caso de empate.
    return ranking.sort(
      (a, b) =>
        b.value - a.value ||
        (b.secondaryValue ?? 0) - (a.secondaryValue ?? 0) ||
        a.name.localeCompare(b.name)
    )
  })
}

export function getAreaRanking(ctx: AnalyticsContext, nowDate: Date = new Date()): RankingItem[] {
  return ctx.getCache('area_ranking', () => {
    const map = new Map<string, { totalMinutes: number, sessions: number }>()

    ctx.history.forEach(session => {
      const area = (session as SessionWithDiscipline).disciplines?.area
      if (!area) return
      // A1: sessão futura (ou data inválida) não conta no ranking.
      const startedAt = new Date(session.started_at).getTime()
      if (!Number.isFinite(startedAt) || startedAt > nowDate.getTime()) return

      const duration = safeDurationMinutes(session.duration_minutes)
      const current = map.get(area) || { totalMinutes: 0, sessions: 0 }

      current.totalMinutes += duration
      current.sessions += 1

      map.set(area, current)
    })

    const ranking: RankingItem[] = []
    map.forEach((data, area) => {
      ranking.push({
        id: area,
        name: area,
        value: data.totalMinutes,
        secondaryValue: data.sessions
      })
    })

    return ranking.sort((a, b) => b.value - a.value)
  })
}
