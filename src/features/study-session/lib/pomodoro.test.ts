import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import {
  advancePomodoro,
  formatRemainingClock,
  initialPomodoroFields,
  remainingBlockSeconds,
  timerConfigForTechnique,
  timerDisplaySeconds,
  type PomodoroSession,
} from "./pomodoro"
import { breakSecondsAt, calculateTimes, focusPercent } from "./session-timing"
import { pauseAt, resumeAt } from "./session-transitions"

/**
 * Item 7 da P1 — Pomodoro/timer de estudo (auditoria 21/12/2026).
 * Antes: técnica era só rótulo, relógio contava para cima, descanso não
 * existia como fase e completedCycles era salvo sempre como 0.
 */

const T0 = 1_700_000_000_000
const MIN = 60_000

function makeSession(technique: string): PomodoroSession {
  return {
    technique,
    phase: "STUDYING",
    startTime: T0,
    totalPausedMs: 0,
    lastPauseStartTime: null,
    ...initialPomodoroFields(T0),
  }
}

describe("pomodoro: configurações", () => {
  it("25/5 e 50/10 têm bloco cronometrado; Livre/Flowtime não", () => {
    assert.deepEqual(timerConfigForTechnique("POMODORO_25_5"), {
      focusSeconds: 1500,
      breakSeconds: 300,
      label: "Pomodoro 25/5",
    })
    assert.equal(timerConfigForTechnique("POMODORO_50_10")?.focusSeconds, 3000)
    assert.equal(timerConfigForTechnique("POMODORO_50_10")?.breakSeconds, 600)
    assert.equal(timerConfigForTechnique("LIVRE"), null)
    assert.equal(timerConfigForTechnique("FLOWTIME"), null)
    assert.equal(timerConfigForTechnique(null), null)
  })

  it("regressiva começa no bloco inteiro e desce", () => {
    const s = makeSession("POMODORO_25_5")
    assert.equal(remainingBlockSeconds(s, T0), 1500)
    assert.equal(formatRemainingClock(1500), "25:00")
    assert.equal(timerDisplaySeconds(s, T0 + MIN), 1440)
    assert.equal(formatRemainingClock(1440), "24:00")
  })

  it("livre preserva cronômetro crescente", () => {
    const s = makeSession("LIVRE")
    assert.equal(remainingBlockSeconds(s, T0 + 5 * MIN), null)
    assert.equal(timerDisplaySeconds(s, T0 + 5 * MIN), 300)
    assert.equal(advancePomodoro(s, T0 + 5 * MIN), s)
  })
})

describe("pomodoro: ciclos foco/descanso", () => {
  it("foco vencido entra em descanso, conta ciclo e congela o ativo", () => {
    const s = advancePomodoro(makeSession("POMODORO_25_5"), T0 + 27 * MIN)
    assert.equal(s.phase, "SHORT_BREAK")
    assert.equal(s.completedCycles, 1)
    assert.equal(remainingBlockSeconds(s, T0 + 27 * MIN), 180)
    const times = calculateTimes(s, T0 + 27 * MIN)
    assert.deepEqual(times, { activeSeconds: 1500, pausedSeconds: 0 })
    assert.equal(breakSecondsAt(s, T0 + 27 * MIN), 120)
    assert.equal(focusPercent(times.activeSeconds, times.pausedSeconds), 100)
  })

  it("descanso vencido volta ao foco sem contar descanso como estudo", () => {
    const s = advancePomodoro(makeSession("POMODORO_25_5"), T0 + 31 * MIN)
    assert.equal(s.phase, "STUDYING")
    assert.equal(s.completedCycles, 1)
    assert.deepEqual(calculateTimes(s, T0 + 31 * MIN), {
      activeSeconds: 1560,
      pausedSeconds: 0,
    })
    assert.equal(breakSecondsAt(s, T0 + 31 * MIN), 300)
  })

  it("aba dormindo avança vários ciclos sem inventar tempo", () => {
    const at = T0 + 70 * MIN
    const s = advancePomodoro(makeSession("POMODORO_25_5"), at)
    assert.equal(s.phase, "STUDYING")
    assert.equal(s.completedCycles, 2)
    assert.deepEqual(calculateTimes(s, at), { activeSeconds: 3600, pausedSeconds: 0 })
    assert.equal(breakSecondsAt(s, at), 600)
  })

  it("sem transição vencida devolve a mesma referência", () => {
    const s = makeSession("POMODORO_25_5")
    assert.equal(advancePomodoro(s, T0 + 10 * MIN), s)
  })
})
describe("pomodoro: pausa manual", () => {
  it("pausar no foco congela a regressiva e atrasa a fronteira", () => {
    const paused = pauseAt(makeSession("POMODORO_25_5"), T0 + 10 * MIN)
    assert.equal(paused.phase, "PAUSED")
    assert.equal(remainingBlockSeconds(paused, T0 + 60 * MIN), 900)
    assert.equal(advancePomodoro(paused, T0 + 60 * MIN), paused)
    const resumed = resumeAt(paused, T0 + 15 * MIN)
    assert.equal(resumed.phase, "STUDYING")
    assert.equal(remainingBlockSeconds(resumed, T0 + 15 * MIN), 900)
    const atBreak = advancePomodoro(resumed, T0 + 30 * MIN)
    assert.equal(atBreak.phase, "SHORT_BREAK")
    assert.deepEqual(calculateTimes(atBreak, T0 + 30 * MIN), {
      activeSeconds: 1500,
      pausedSeconds: 300,
    })
  })

  it("pausar no descanso conta pausa manual e retoma o descanso", () => {
    const resting = advancePomodoro(makeSession("POMODORO_25_5"), T0 + 26 * MIN)
    const paused = pauseAt(resting, T0 + 26 * MIN)
    assert.equal(paused.phase, "PAUSED")
    assert.equal(paused.pausedFromPhase, "SHORT_BREAK")
    assert.equal(remainingBlockSeconds(paused, T0 + 40 * MIN), 240)
    const resumed = resumeAt(paused, T0 + 36 * MIN)
    assert.equal(resumed.phase, "SHORT_BREAK")
    assert.deepEqual(calculateTimes(resumed, T0 + 36 * MIN), {
      activeSeconds: 1500,
      pausedSeconds: 600,
    })
    assert.equal(breakSecondsAt(resumed, T0 + 36 * MIN), 60)
    const back = advancePomodoro(resumed, T0 + 40 * MIN)
    assert.equal(back.phase, "STUDYING")
    assert.equal(breakSecondsAt(back, T0 + 40 * MIN), 300)
  })
})

describe("pomodoro: deep work", () => {
  it("conclui 90m, pausa aguardando e retomar abre bloco novo", () => {
    const done = advancePomodoro(makeSession("DEEP_WORK"), T0 + 90 * MIN)
    assert.equal(done.phase, "PAUSED")
    assert.equal(done.completedCycles, 1)
    const resumed = resumeAt(done, T0 + 95 * MIN)
    assert.equal(resumed.phase, "STUDYING")
    assert.equal(remainingBlockSeconds(resumed, T0 + 95 * MIN), 5400)
    assert.deepEqual(calculateTimes(resumed, T0 + 95 * MIN), {
      activeSeconds: 5400,
      pausedSeconds: 300,
    })
  })
})
describe("pomodoro: wiring", () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8")

  it("Central pré-preenche uma vez por abertura e Cancelar descarta", () => {
    const modal = read("src/features/study-session/components/study-register-modal.tsx")
    assert.ok(modal.includes("prefilledForRef"))
    assert.ok(modal.includes("onClick={handleCancel}"))
    assert.ok(modal.includes("Descartar esta sessão?"))
    assert.ok(modal.includes("formatRemainingClock"))
  })

  it("provider avança ciclos e salva ciclos/descanso", () => {
    const provider = read("src/features/study-session/components/study-provider.tsx")
    assert.ok(provider.includes("advancePomodoro"))
    assert.ok(provider.includes("sessionTotalBreakMs"))
    assert.ok(provider.includes("completedCycles"))
  })

  it("servidor desconta descanso do tempo ativo", () => {
    const action = read("src/application/study-session/study-session.action.ts")
    assert.ok(action.includes("sessionTotalBreakMs"))
    assert.ok(action.includes("totalElapsedMs - totalPausedMs - totalBreakMs"))
  })

  it("header e runner reconhecem o descanso", () => {
    const header = read("src/components/study/study-header-control.tsx")
    assert.ok(header.includes('"Descanso"'))
    assert.ok(header.includes("timerDisplaySeconds"))
    const runner = read("src/features/study-session/components/active-session-runner.tsx")
    assert.ok(runner.includes('"Descanso"'))
  })
})
