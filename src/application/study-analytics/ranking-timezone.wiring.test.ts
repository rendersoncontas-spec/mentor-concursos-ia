import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

/**
 * Wiring de fuso/semana/futuro do ranking (Fase 5 + A1 frente ranking).
 *
 * A janela de período mora em src/application/ranking/ranking-period.ts
 * (testada unitariamente em ranking-period.test.ts: fronteira de
 * meia-noite SP, domingo 23h30 SP, sessão futura fora). Aqui garantimos
 * estruturalmente que os caminhos que dependem de Supabase/relógio usam
 * essa janela e não voltem aos padrões antigos:
 * - fallback direto com semana pela preferência pessoal (divergia da RPC
 *   de segunda fixa) ou sem limite superior (sessão futura pontuava);
 * - contexto pessoal com histórico de 365 dias (recorde menor que o do
 *   Dashboard) ou contando sessão futura na sequência;
 * - rótulo da semana na tela calculado no fuso do aparelho.
 */
function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

describe("getRankingViaDirectQuery usa a janela única do ranking (segunda fixa SP, sem futuro)", () => {
  const source = readSource("src/application/study-analytics/study-analytics.actions.ts")

  it("importa rankingPeriodRange/isFutureSession do módulo do ranking", () => {
    assert.match(
      source,
      /import \{ isFutureSession, rankingPeriodRange \} from "@\/application\/ranking\/ranking-period"/,
    )
  })

  it("limites vêm de rankingPeriodRange, sem semana pela preferência pessoal", () => {
    assert.match(
      source,
      /const \{ startIso: startDate, endIso: endDate \} = rankingPeriodRange\(period, weekOffset, now\)/,
    )
    assert.doesNotMatch(source, /getSaoPauloWeekRange\(todayKey, weekStartDay\)/)
    assert.doesNotMatch(source, /const day = date\.getDay\(\)/)
  })

  it("consulta filtra started_at pelo início E pelo fim (fim = no máximo agora)", () => {
    assert.match(source, /if \(startDate\) query = query\.gte\('started_at', startDate\)/)
    assert.match(source, /if \(endDate\) query = query\.lte\('started_at', endDate\)/)
  })

  it("getRankingViaDirectQuery aceita um `now` opcional injetável", () => {
    assert.match(
      source,
      /async function getRankingViaDirectQuery\(supabase: Supabase, period: RankingPeriod, currentUserId\?: string, weekOffset: number = 0, now: Date = new Date\(\)\)/,
    )
  })
})

describe("contexto pessoal do ranking: sequência igual à das outras telas, sem futuro", () => {
  const source = readSource("src/application/study-analytics/study-analytics.actions.ts")

  it("lê todo o histórico (0), igual ao Dashboard, não só 365 dias", () => {
    assert.match(source, /getStudyHistoryForAnalytics\(supabase, effectiveUserId, 0\)/)
  })

  it("sessão futura sai antes da agregação compartilhada de sequência", () => {
    assert.match(
      source,
      /const pastHistory = history\.filter\(\(session\) => !isFutureSession\(session\.started_at, now\)\)/,
    )
    assert.match(source, /consecutiveDays: base\.consecutiveStreak/)
  })
})

describe("getPublicStudyProfileAction usa fuso SP, sem futuro, dia estudado das outras telas", () => {
  const source = readSource("src/application/ranking/public-study-profile.action.ts")

  it("importa os helpers de fuso de São Paulo necessários", () => {
    assert.match(
      source,
      /import \{ getDayInSaoPaulo, daysAgoKeyInSaoPaulo, startOfDayInSaoPauloMs \} from "@\/lib\/sao-paulo"/,
    )
    assert.match(source, /import \{ getSaoPauloWeekRange \} from "@\/lib\/study-time-calculator"/)
  })

  it("thisMondayMs/lastMondayMs vêm de chaves de calendário em SP (segunda fixa)", () => {
    assert.match(source, /const weekRange = getSaoPauloWeekRange\(todayKey, 1\)/)
    assert.match(source, /const thisMondayMs = startOfDayInSaoPauloMs\(weekRange\.mondayKey\)/)
    assert.match(
      source,
      /const lastMondayMs = startOfDayInSaoPauloMs\(daysAgoKeyInSaoPaulo\(7, weekRange\.mondayKey\)\)/,
    )
  })

  it("sessão futura é ignorada e dia estudado exige duration_minutes > 0", () => {
    assert.match(source, /if \(isFutureSession\(row\.started_at, now\)\) continue/)
    assert.match(
      source,
      /if \(safeMetadataNumber\(row\.duration_minutes\) > 0 && startedAt\) \{\s+datesWithStudy\.push\(startedAt\)/,
    )
  })

  it("getPublicStudyProfileAction aceita um `now` opcional injetável", () => {
    assert.match(
      source,
      /export async function getPublicStudyProfileAction\(\s*targetUserId: string,\s*now: Date = new Date\(\),\s*\)/,
    )
  })
})

describe("rótulo do período na tela do ranking usa semana SP, não fuso do aparelho", () => {
  const source = readSource("src/features/ranking/components/ranking-view.tsx")

  it("segunda fixa via getSaoPauloWeekRange(todayKey, 1), sem getMonday local", () => {
    assert.match(source, /getSaoPauloWeekRange\(getDayInSaoPaulo\(now\), 1\)/)
    assert.doesNotMatch(source, /function getMonday\(/)
  })
})
