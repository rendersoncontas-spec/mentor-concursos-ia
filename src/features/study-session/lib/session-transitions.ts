/**
 * Transições puras de Play/Pause do cronômetro.
 *
 * Um clique precisa ter efeito uma única vez e ser idempotente: clicar em
 * Pausar quando já está pausado não muda nada (e não pode "despausar"),
 * clicar em Continuar quando já está rodando também não. Manter isso como
 * função pura (fora do React) garante que play/pause não dependa de o
 * componente ter re-renderizado com o estado mais novo — o updater do
 * `setSession` recebe sempre o estado corrente.
 */

import { phaseElapsedMsAt } from "./pomodoro"
import type { SessionTiming, TimerPhase } from "./session-timing"

export type { TimerPhase } from "./session-timing"

export interface PausableSession extends SessionTiming {
  phase: TimerPhase
  technique?: string
  phaseStartedAt?: number | null
  phaseElapsedMs?: number
  pausedFromPhase?: "STUDYING" | "SHORT_BREAK" | null
}

/**
 * Pausar: transiciona de STUDYING (foco) ou SHORT_BREAK (descanso do
 * Pomodoro), congelando o decorrido do bloco para a regressiva retomar de
 * onde parou. Fora dessas fases devolve a MESMA referência. Pausar o
 * descanso dobra o segmento já descansado em totalBreakMs — o tempo da
 * pausa manual conta como pausa, não como descanso.
 */
export function pauseAt<T extends PausableSession>(session: T, now: number): T {
  if (session.phase === "STUDYING") {
    return {
      ...session,
      phase: "PAUSED", lastPauseStartTime: now,
      pausedFromPhase: "STUDYING",
      phaseElapsedMs: phaseElapsedMsAt(session, now),
      phaseStartedAt: null,
    }
  }
  if (session.phase === "SHORT_BREAK") {
    const breakSegmentMs =
      session.lastBreakStartTime !== null && session.lastBreakStartTime !== undefined
        ? Math.max(0, now - session.lastBreakStartTime)
        : 0
    return {
      ...session,
      phase: "PAUSED",
      lastPauseStartTime: now,
      pausedFromPhase: "SHORT_BREAK",
      phaseElapsedMs: phaseElapsedMsAt(session, now),
      phaseStartedAt: null,
      totalBreakMs: (session.totalBreakMs ?? 0) + breakSegmentMs,
      lastBreakStartTime: null,
    }
  }
  return session
}

/**
 * Continuar: só transiciona de PAUSED e soma a duração da pausa ao total
 * (o período pausado nunca conta como estudo). Volta ao bloco de onde a
 * pausa veio — foco ou descanso do Pomodoro. Idempotente fora de PAUSED.
 */
export function resumeAt<T extends PausableSession>(session: T, now: number): T {
  if (session.phase !== "PAUSED") return session
  const pauseDuration =
    session.lastPauseStartTime !== null ? Math.max(0, now - session.lastPauseStartTime) : 0
  if (session.pausedFromPhase === "SHORT_BREAK") {
    return {
      ...session,
      phase: "SHORT_BREAK",
      totalPausedMs: session.totalPausedMs + pauseDuration,
      lastPauseStartTime: null,
      pausedFromPhase: null,
      phaseStartedAt: now,
      lastBreakStartTime: now,
    }
  }
  return {
    ...session,
    phase: "STUDYING",
    totalPausedMs: session.totalPausedMs + pauseDuration,
    lastPauseStartTime: null,
    pausedFromPhase: null,
    phaseStartedAt: now,
  }
}
