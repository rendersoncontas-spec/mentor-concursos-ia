/**
 * Cálculos de tempo do cronômetro de estudo — fonte ÚNICA (sem React/DOM).
 *
 * Extraído do StudyProvider para permitir teste comportamental direto
 * (o provider importa a Server Action real e não pode ser importado pela
 * suíte node:test). Nenhum contador paralelo: o tempo continua sendo
 * derivado dos timestamps reais da sessão (startTime/pausas).
 */

/** Fase do cronômetro de estudo (fonte única; provider/snapshot usam os mesmos valores). */
export type TimerPhase = "IDLE" | "STUDYING" | "PAUSED" | "SHORT_BREAK" | "LONG_BREAK"

/** Campos de tempo comuns à sessão em memória e ao snapshot do IndexedDB. */
export interface SessionTiming {
  startTime: number | null
  totalPausedMs: number
  lastPauseStartTime: number | null
  /** Descanso programado do Pomodoro (opcional: snapshots antigos não têm). */
  totalBreakMs?: number
  lastBreakStartTime?: number | null
}

/**
 * Total de milissegundos em pausa até `now`, incluindo a pausa em andamento
 * (se houver).
 */
export function totalPausedMsAt(state: SessionTiming, now: number): number {
  let pausedMs = state.totalPausedMs
  if (state.lastPauseStartTime !== null) {
    pausedMs += Math.max(0, now - state.lastPauseStartTime)
  }
  return pausedMs
}

/**
 * Total de descanso programado (Pomodoro) até `now`, incluindo o descanso
 * em andamento. Separado da pausa manual de propósito: descanso não conta
 * como estudo nem como pausa nas métricas/foco%.
 */
export function totalBreakMsAt(state: SessionTiming, now: number): number {
  let breakMs = state.totalBreakMs ?? 0
  if (state.lastBreakStartTime !== null && state.lastBreakStartTime !== undefined) {
    breakMs += Math.max(0, now - state.lastBreakStartTime)
  }
  return breakMs
}

export function breakSecondsAt(state: SessionTiming, now: number = Date.now()): number {
  return Math.floor(totalBreakMsAt(state, now) / 1000)
}

/**
 * Foco%: tempo ativo sobre ativo + pausa MANUAL (descanso programado fora
 * dos dois lados). Null sem medição — nunca 0% inventado.
 */
export function focusPercent(activeSeconds: number, pausedSeconds: number): number | null {
  const total = activeSeconds + pausedSeconds
  if (total <= 0) return null
  return Math.round((activeSeconds / total) * 100)
}

/**
 * Tempo ativo/pausado (em segundos) derivado dos timestamps reais.
 * `now` é injetável para testes; em produção o default é o relógio atual.
 */
export function calculateTimes(
  state: SessionTiming,
  now: number = Date.now(),
): { activeSeconds: number; pausedSeconds: number } {
  if (!state.startTime) return { activeSeconds: 0, pausedSeconds: 0 }
  const pausedMs = totalPausedMsAt(state, now)
  const activeMs = Math.max(0, now - state.startTime - pausedMs - totalBreakMsAt(state, now))
  return {
    activeSeconds: Math.floor(activeMs / 1000),
    pausedSeconds: Math.floor(pausedMs / 1000),
  }
}

/**
 * FONTE ÚNICA DE VERDADE do tempo ativo da sessão (em segundos).
 * Usado pelo cronômetro visual, widget flutuante, título da guia e salvamento.
 * Calculado sempre a partir de timestamps reais (Date.now()):
 *   elapsed = now - startTime - totalPaused - pausaAtual - descansoPomodoro
 * Nunca incrementa por +1.
 */
export function getActiveElapsedSeconds(
  state: SessionTiming,
  now: number = Date.now(),
): number {
  if (!state.startTime) return 0
  const activeMs =
    now - state.startTime - totalPausedMsAt(state, now) - totalBreakMsAt(state, now)
  return Math.max(0, Math.floor(activeMs / 1000))
}
