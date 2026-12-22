import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { isFutureSession, rankingPeriodRange } from "./ranking-period"

/**
 * A1 frente ranking — semana segunda–domingo em America/Sao_Paulo e sessão
 * futura fora do ranking.
 *
 * Referência: terça 22/12/2026, 12h em SP = 15h UTC. A semana do ranking é
 * segunda 21/12 00h SP (03h UTC) até domingo 27/12 23h59 SP.
 */
const TUESDAY_NOON_SP = new Date("2026-12-22T15:00:00.000Z")

describe("rankingPeriodRange: semana fixa segunda–domingo em São Paulo", () => {
  it("esta semana começa segunda 00h SP (03h UTC), não meia-noite UTC", () => {
    const range = rankingPeriodRange("this_week", 0, TUESDAY_NOON_SP)
    assert.equal(range.startIso, "2026-12-21T03:00:00.000Z")
    // Fim é o agora (sessão futura da mesma semana não conta).
    assert.equal(range.endIso, "2026-12-22T15:00:00.000Z")
  })

  it("semana passada é segunda 14/12 00h SP até domingo 20/12 23h59 SP", () => {
    const range = rankingPeriodRange("last_week", 0, TUESDAY_NOON_SP)
    assert.equal(range.startIso, "2026-12-14T03:00:00.000Z")
    assert.equal(range.endIso, "2026-12-21T02:59:59.999Z")
  })

  it("offset -1 (vencedores da semana anterior) fecha no domingo SP", () => {
    const range = rankingPeriodRange("this_week", -1, TUESDAY_NOON_SP)
    assert.equal(range.startIso, "2026-12-14T03:00:00.000Z")
    assert.equal(range.endIso, "2026-12-21T02:59:59.999Z")
  })

  it("domingo 23h30 SP (segunda 02h30 UTC) ainda é a semana que termina", () => {
    // Domingo 20/12/2026 23h30 em SP: em UTC já é segunda, mas para o aluno
    // brasileiro a semana nova ainda não começou.
    const sundayNightSp = new Date("2026-12-21T02:30:00.000Z")
    const range = rankingPeriodRange("this_week", 0, sundayNightSp)
    assert.equal(range.startIso, "2026-12-14T03:00:00.000Z")
    assert.equal(range.endIso, "2026-12-21T02:30:00.000Z")
  })

  it("segunda 00h30 SP já é a semana nova", () => {
    const mondayEarlySp = new Date("2026-12-21T03:30:00.000Z")
    const range = rankingPeriodRange("this_week", 0, mondayEarlySp)
    assert.equal(range.startIso, "2026-12-21T03:00:00.000Z")
  })

  it("hoje começa à meia-noite SP, não à meia-noite UTC", () => {
    // Terça 22/12 01h SP = 04h UTC: em UTC o dia 22 começou às 21h SP do
    // dia 21; o ranking só vira o dia à meia-noite de São Paulo.
    const range = rankingPeriodRange("today", 0, new Date("2026-12-22T04:00:00.000Z"))
    assert.equal(range.startIso, "2026-12-22T03:00:00.000Z")
  })

  it("este mês começa dia 1º 00h SP", () => {
    const range = rankingPeriodRange("this_month", 0, TUESDAY_NOON_SP)
    assert.equal(range.startIso, "2026-12-01T03:00:00.000Z")
  })
})

describe("rankingPeriodRange: sessão futura não conta em nenhum período", () => {
  const tomorrowSession = "2026-12-23T15:00:00.000Z"

  for (const period of ["today", "this_week", "this_month", "general"] as const) {
    it(`${period}: fim da janela é o agora, sessão de amanhã fica fora`, () => {
      const range = rankingPeriodRange(period, 0, TUESDAY_NOON_SP)
      assert.equal(range.endIso, TUESDAY_NOON_SP.toISOString())
      assert.ok(tomorrowSession > range.endIso)
    })
  }

  it("semana futura (offset positivo) não pontua: início depois do fim", () => {
    const range = rankingPeriodRange("this_week", 1, TUESDAY_NOON_SP)
    assert.ok(range.startIso !== null && range.startIso > range.endIso)
  })
})

describe("isFutureSession", () => {
  it("amanhã é futura; agora e ontem não; inválida não é futura", () => {
    assert.equal(isFutureSession("2026-12-23T15:00:00.000Z", TUESDAY_NOON_SP), true)
    assert.equal(isFutureSession("2026-12-22T15:00:00.000Z", TUESDAY_NOON_SP), false)
    assert.equal(isFutureSession("2026-12-21T15:00:00.000Z", TUESDAY_NOON_SP), false)
    assert.equal(isFutureSession("não-é-data", TUESDAY_NOON_SP), false)
    assert.equal(isFutureSession(null, TUESDAY_NOON_SP), false)
  })
})
