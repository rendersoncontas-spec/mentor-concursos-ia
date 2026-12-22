import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { averageMultiplierLabel, participationNotice } from "./ranking-participation"

describe("participationNotice — ranking com poucos participantes", () => {
  it("um participante só nesta semana: texto honesto, sem liderança", () => {
    const notice = participationNotice({
      totalParticipants: 1,
      activeParticipants: 1,
      period: "this_week",
      isCurrentUserActive: true,
    })
    assert.match(notice ?? "", /único participante desta semana/)
    assert.doesNotMatch(notice ?? "", /líder|liderança|média/i)
  })

  it("um ativo entre vários cadastrados: único com atividade", () => {
    const notice = participationNotice({
      totalParticipants: 12,
      activeParticipants: 1,
      period: "today",
      isCurrentUserActive: true,
    })
    assert.match(notice ?? "", /único com atividade/)
  })

  it("dois ativos: comparação limitada", () => {
    const notice = participationNotice({
      totalParticipants: 2,
      activeParticipants: 2,
      period: "this_month",
      isCurrentUserActive: true,
    })
    assert.match(notice ?? "", /dois participantes/)
  })

  it("três ou mais ativos: sem aviso", () => {
    assert.equal(
      participationNotice({
        totalParticipants: 3,
        activeParticipants: 3,
        period: "this_week",
        isCurrentUserActive: true,
      }),
      null,
    )
  })

  it("usuário sem atividade no período: sem aviso de participante único", () => {
    assert.equal(
      participationNotice({
        totalParticipants: 1,
        activeParticipants: 1,
        period: "this_week",
        isCurrentUserActive: false,
      }),
      null,
    )
  })
})

describe("averageMultiplierLabel — nunca multiplicador sobre o próprio usuário", () => {
  it("1 participante: null (o caso '450x a média')", () => {
    assert.equal(
      averageMultiplierLabel({ userValue: 450, averageValue: 1, activeParticipants: 1 }),
      null,
    )
  })

  it("2 participantes: null (a média inclui o próprio usuário)", () => {
    assert.equal(
      averageMultiplierLabel({ userValue: 450, averageValue: 226, activeParticipants: 2 }),
      null,
    )
  })

  it("3+ participantes: multiplicador formatado em pt-BR", () => {
    assert.equal(
      averageMultiplierLabel({ userValue: 300, averageValue: 200, activeParticipants: 5 }),
      "1,5x a média dos participantes",
    )
  })

  it("teto de exibição acima de 10x", () => {
    assert.equal(
      averageMultiplierLabel({ userValue: 4500, averageValue: 10, activeParticipants: 20 }),
      "mais de 10x a média dos participantes",
    )
  })

  it("média ou valor inutilizável: null", () => {
    assert.equal(
      averageMultiplierLabel({ userValue: 10, averageValue: 0, activeParticipants: 5 }),
      null,
    )
    assert.equal(
      averageMultiplierLabel({ userValue: 0, averageValue: 10, activeParticipants: 5 }),
      null,
    )
  })
})
