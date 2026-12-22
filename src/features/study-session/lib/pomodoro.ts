/**
 * Motor puro do Pomodoro / técnicas com bloco cronometrado (sem React/DOM).
 *
 * Antes a técnica era só um rótulo: nenhuma transição foco -> descanso ->
 * foco acontecia, o relógio contava para cima desde 00:00 e completedCycles
 * era salvo sempre como 0. As fases SHORT_BREAK/LONG_BREAK já existiam.
 *
 * Timestamps reais, nunca contador +1:
 *  - phaseStartedAt: início do segmento corrente do bloco; null pausado.
 *  - phaseElapsedMs: decorrido neste bloco antes do segmento corrente.
 *  - pausedFromPhase: foco ou descanso, para Retomar voltar ao bloco certo.
 *  - totalBreakMs/lastBreakStartTime: descanso programado. Descanso NÃO é
 *    estudo (fora do tempo ativo) e NÃO é pausa manual (fora de
 *    pausedSeconds e do foco%).
 *  - completedCycles: blocos de foco concluídos nesta sessão.
 */

import { getActiveElapsedSeconds, type SessionTiming, type TimerPhase } from "./session-timing"

export interface TechniqueTimerConfig {
  focusSeconds: number
  /** 0 = sem descanso programado (Deep Work conclui o bloco e pausa). */
  breakSeconds: number
  label: string
}

const TECHNIQUE_TIMER_CONFIGS: Record<string, TechniqueTimerConfig> = {
  POMODORO_25_5: { focusSeconds: 25 * 60, breakSeconds: 5 * 60, label: "Pomodoro 25/5" },
  POMODORO_50_10: { focusSeconds: 50 * 60, breakSeconds: 10 * 60, label: "Pomodoro 50/10" },
  DEEP_WORK: { focusSeconds: 90 * 60, breakSeconds: 0, label: "Deep Work 90m" },
}

/** Configuração do bloco, ou null para técnicas livres (Livre/Flowtime). */
export function timerConfigForTechnique(
  technique: string | null | undefined,
): TechniqueTimerConfig | null {
  if (!technique) return null
  return TECHNIQUE_TIMER_CONFIGS[technique] ?? null
}

/**
 * technique é obrigatória aqui (o motor precisa dela para saber se há
 * bloco cronometrado); no PausableSession ela é opcional porque
 * pausar/retomar não depende da técnica. Obrigatória satisfaz opcional,
 * inclusive com exactOptionalPropertyTypes — o que quebrava era phase.
 */
export interface PomodoroFields {
  technique: string
  phase: TimerPhase
  completedCycles?: number
  phaseStartedAt?: number | null
  phaseElapsedMs?: number
  pausedFromPhase?: "STUDYING" | "SHORT_BREAK" | null
  totalBreakMs?: number
  lastBreakStartTime?: number | null
}

export type PomodoroSession = SessionTiming & PomodoroFields

/** Campos iniciais de uma sessão nova (bloco de foco começando agora). */
export function initialPomodoroFields(now: number) {
  return {
    completedCycles: 0,
    phaseStartedAt: now,
    phaseElapsedMs: 0,
    pausedFromPhase: null,
    totalBreakMs: 0,
    lastBreakStartTime: null,
  } as const
}

/**
 * Preenche os campos em snapshots antigos. Sessão legada em andamento ganha
 * bloco novo a partir de agora — nunca desconta retroativamente descansos
 * que não aconteceram do tempo já estudado.
 */
export function normalizePomodoroFields<T extends PomodoroFields>(session: T, now: number): T {
  const running = session.phase === "STUDYING" || session.phase === "SHORT_BREAK"
  return {
    ...session,
    completedCycles: session.completedCycles ?? 0,
    phaseStartedAt: session.phaseStartedAt ?? (running ? now : null),
    phaseElapsedMs: session.phaseElapsedMs ?? 0,
    pausedFromPhase: session.pausedFromPhase ?? null,
    totalBreakMs: session.totalBreakMs ?? 0,
    lastBreakStartTime:
      session.lastBreakStartTime ?? (session.phase === "SHORT_BREAK" ? now : null),
  }
}

/** Tempo decorrido no bloco corrente (foco ou descanso), em ms. */
export function phaseElapsedMsAt(
  session: Pick<PomodoroFields, "phaseStartedAt" | "phaseElapsedMs">,
  now: number,
): number {
  const before = session.phaseElapsedMs ?? 0
  if (session.phaseStartedAt === null || session.phaseStartedAt === undefined) return before
  return before + Math.max(0, now - session.phaseStartedAt)
}

function blockDurationSeconds(session: PomodoroFields, config: TechniqueTimerConfig): number {
  if (session.phase === "SHORT_BREAK") return config.breakSeconds
  if (session.phase === "PAUSED" && session.pausedFromPhase === "SHORT_BREAK") {
    return config.breakSeconds
  }
  return config.focusSeconds
}

/**
 * Segundos restantes do bloco (regressiva), ou null para técnica livre.
 * Arredonda para cima: no início mostra o bloco inteiro (25:00).
 */
export function remainingBlockSeconds(session: PomodoroSession, now: number): number | null {
  const config = timerConfigForTechnique(session.technique)
  if (!config) return null
  const durationMs = blockDurationSeconds(session, config) * 1000
  const remainingMs = durationMs - phaseElapsedMsAt(session, now)
  return Math.max(0, Math.ceil(remainingMs / 1000))
}

/** Regressiva no bloco cronometrado; tempo ativo crescente no livre. */
export function timerDisplaySeconds(session: PomodoroSession, now: number): number {
  const remaining = remainingBlockSeconds(session, now)
  return remaining !== null ? remaining : getActiveElapsedSeconds(session, now)
}

/** Formato da regressiva: 25:00, 05:00, 1:30:00. */
export function formatRemainingClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

/**
 * Avança as transições vencidas até `now`: foco concluído -> descanso
 * (ciclo +1) -> próximo foco. Fronteiras vêm dos timestamps, então aba
 * dormindo por vários ciclos avança todos sem inventar tempo: cada
 * descanso é descontado do ativo e cada foco conta uma única vez. Sem
 * transição vencida devolve a MESMA referência. Pausa manual congela.
 */
export function advancePomodoro<T extends PomodoroSession>(session: T, now: number): T {
  const config = timerConfigForTechnique(session.technique)
  if (!config) return session
  let current = session
  for (let guard = 0; guard < 10_000; guard++) {
    if (current.phase !== "STUDYING" && current.phase !== "SHORT_BREAK") return current
    const startedAt = current.phaseStartedAt ?? current.startTime
    // phaseStartedAt ?? startTime: aqui startedAt já é number | null.
    if (startedAt === null) return current
    const durationMs = blockDurationSeconds(current, config) * 1000
    const boundary = startedAt + (durationMs - (current.phaseElapsedMs ?? 0))
    if (now < boundary) return current
    if (current.phase === "STUDYING") {
      const completedCycles = (current.completedCycles ?? 0) + 1
      if (config.breakSeconds > 0) {
        current = {
          ...current,
          phase: "SHORT_BREAK",
          completedCycles,
          phaseStartedAt: boundary,
          phaseElapsedMs: 0,
          pausedFromPhase: null,
          lastBreakStartTime: boundary,
        }
      } else {
        // Deep Work: bloco concluído, pausa aguardando Retomar/Salvar.
        return {
          ...current,
          phase: "PAUSED",
          completedCycles,
          phaseStartedAt: null,
          phaseElapsedMs: 0,
          pausedFromPhase: "STUDYING",
          lastPauseStartTime: boundary,
        }
      }
    } else {
      const breakSegmentMs =
        current.lastBreakStartTime === null || current.lastBreakStartTime === undefined
          ? 0
          : Math.max(0, boundary - current.lastBreakStartTime)
      current = {
        ...current,
        phase: "STUDYING",
        phaseStartedAt: boundary,
        phaseElapsedMs: 0,
        pausedFromPhase: null,
        totalBreakMs: (current.totalBreakMs ?? 0) + breakSegmentMs,
        lastBreakStartTime: null,
      }
    }
  }
  return current
}
