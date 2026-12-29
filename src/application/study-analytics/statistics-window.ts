// ============================================================================
// Janela inicial das Estatísticas (payload enxuto, mesmos números).
//
// A tela abre no período de 90 dias. Antes, o payload inicial carregava o
// histórico inteiro (até 50 mil sessões + 50 mil tentativas) para o
// navegador, mesmo que o primeiro desenho só usasse os últimos 90 dias —
// mais o Planejado × Realizado, que olha a semana atual inteira (inclusive
// os dias futuros dentro dela) e os últimos 28 dias.
//
// Aqui a janela inicial é recortada NO SERVIDOR, a partir das mesmas linhas
// já lidas e com as mesmas definições de dia do motor (dateKeyOf no fuso
// America/Sao_Paulo): sessão/tentativa entra se o dia dela está entre
// (hoje - 89) e o fim da semana atual. É exatamente o conjunto que a tela
// usa nos períodos de 7/30/90 dias e no Planejado × Realizado, então nenhum
// número exibido muda. Período maior (365 dias, Tudo ou personalizado fora
// da janela) pede o histórico completo sob demanda — ver
// rangeNeedsFullHistory e o uso em statistics-center-view.tsx.
//
// Tentativa sem answeredAt continua na janela: filterAttempts a mantém em
// qualquer período (comportamento atual), então cortá-la mudaria números.
// Registro com data inválida sai da janela (nos períodos ele já era
// excluído) e marca a janela como incompleta, para o período "Tudo"
// buscar o histórico completo e incluí-lo como antes.
// ============================================================================

import {
  addDaysToKey,
  dateKeyOf,
  todayKey,
  weekStartKeyOf,
  type DisciplineMeta,
  type QuestionAttemptRecord,
  type SessionRecord,
} from "./engine/stats-engine"

const TIMEZONE = "America/Sao_Paulo"

/** Dias do período padrão da tela ("90 dias", incluindo hoje). */
export const STATISTICS_INITIAL_WINDOW_DAYS = 90

export interface StatisticsWindowInfo {
  /** Primeiro dia da janela ("YYYY-MM-DD", America/Sao_Paulo). */
  startKey: string
  /** Último dia da janela: fim da semana atual (cobre o Planejado). */
  endKey: string
  /**
   * `true` quando a janela contém TODOS os registros carregados — nesse
   * caso nenhum período precisa buscar o histórico completo.
   */
  complete: boolean
}

/** Limites da janela inicial para um "agora" e um início de semana dados. */
export function statisticsInitialWindow(
  now: Date,
  weekStartDay: number,
): { startKey: string; endKey: string } {
  const today = todayKey(now, TIMEZONE)
  const startKey = addDaysToKey(today, -(STATISTICS_INITIAL_WINDOW_DAYS - 1)) ?? today
  const weekStart = weekStartKeyOf(today, weekStartDay) ?? today
  const weekEnd = addDaysToKey(weekStart, 6) ?? today
  return { startKey, endKey: weekEnd > today ? weekEnd : today }
}

/**
 * Recorta sessões e tentativas para a janela inicial. `attempts: null`
 * (leitura falhou) continua `null` — erro não vira lista vazia nem janela.
 */
export function windowStatisticsRecords(
  sessions: SessionRecord[],
  attempts: QuestionAttemptRecord[] | null,
  now: Date,
  weekStartDay: number,
): {
  sessions: SessionRecord[]
  attempts: QuestionAttemptRecord[] | null
  window: StatisticsWindowInfo
} {
  const { startKey, endKey } = statisticsInitialWindow(now, weekStartDay)
  const inWindow = (iso: string | null | undefined): boolean => {
    const key = dateKeyOf(iso, TIMEZONE)
    return key !== null && key >= startKey && key <= endKey
  }
  const windowedSessions = sessions.filter((s) => inWindow(s.startedAt))
  const windowedAttempts =
    attempts === null
      ? null
      : attempts.filter((a) => a.answeredAt === null || inWindow(a.answeredAt))
  const complete =
    windowedSessions.length === sessions.length &&
    (windowedAttempts === null || windowedAttempts.length === (attempts?.length ?? 0))
  return {
    sessions: windowedSessions,
    attempts: windowedAttempts,
    window: { startKey, endKey, complete },
  }
}

/**
 * Agregados do histórico inteiro que a tela usa fora do filtro de período:
 * as opções de disciplina/tipo de estudo e o "tem algum estudo?". Sem
 * eles, a janela inicial encolheria as opções do filtro até o aluno pedir
 * um período maior. Primeira ocorrência vence, como a tela já fazia ao
 * varrer as sessões na ordem recebida.
 */
export function statisticsSessionAggregates(sessions: SessionRecord[]): {
  sessionDisciplines: DisciplineMeta[]
  sessionStudyTypes: string[]
  totalSessions: number
} {
  const byId = new Map<string, DisciplineMeta>()
  const types = new Set<string>()
  for (const s of sessions) {
    if (s.disciplineId && !byId.has(s.disciplineId)) {
      byId.set(s.disciplineId, {
        id: s.disciplineId,
        name: s.disciplineName ?? s.disciplineId,
        area: s.disciplineArea,
      })
    }
    if (s.studyType) types.add(s.studyType)
  }
  return {
    sessionDisciplines: [...byId.values()],
    sessionStudyTypes: [...types].sort(),
    totalSessions: sessions.length,
  }
}

/**
 * O período escolhido precisa de registros fora da janela inicial?
 * Sem janela (histórico completo já carregado) ou janela completa: não.
 */
export function rangeNeedsFullHistory(
  window: StatisticsWindowInfo | null | undefined,
  range: string,
  customStart: string,
  customEnd: string,
): boolean {
  if (!window || window.complete) return false
  if (range === "all" || range === "365") return true
  if (range === "custom" && customStart && customEnd) {
    return customStart < window.startKey || customEnd > window.endKey
  }
  return false
}
