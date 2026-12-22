import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  PODIUM_MEDALS,
  PROFILE_LOAD_ERROR_MESSAGE,
  RANKING_LOAD_ERROR_MESSAGE,
  RANKING_WINNERS_ERROR_MESSAGE,
  buildPodiumSlots,
  formatRankingDisplayName,
  initialsForName,
  rankingInitials,
} from "./ranking-display"

describe("ranking-display — nome padronizado, iniciais e medalhas do pódio", () => {
it("nome padronizado: mesma capitalização para todos", () => {
  assert.equal(formatRankingDisplayName("renderson"), "Renderson")
  assert.equal(formatRankingDisplayName("Contas"), "Contas")
  assert.equal(formatRankingDisplayName("lays"), "Lays")
  assert.equal(formatRankingDisplayName("MARIA DA SILVA"), "Maria da Silva")
  assert.equal(formatRankingDisplayName("  joão   dos  santos "), "João dos Santos")
})

it("nome vazio vira rótulo honesto, sem inventar nome", () => {
  assert.equal(formatRankingDisplayName(""), "Estudante")
  assert.equal(formatRankingDisplayName(null), "Estudante")
  assert.equal(formatRankingDisplayName(undefined), "Estudante")
  assert.equal(formatRankingDisplayName("   "), "Estudante")
})

it("iniciais a partir do nome padronizado", () => {
  assert.equal(rankingInitials("Renderson"), "RE")
  assert.equal(rankingInitials("Maria da Silva"), "MS")
  assert.equal(rankingInitials("Lays"), "LA")
})

it("iniciais vêm da fonte única, com sufixo (Você) removido", () => {
  assert.equal(initialsForName("Maria da Silva"), "MS")
  assert.equal(rankingInitials("Maria da Silva (Você)"), "MS")
  assert.equal(rankingInitials(""), "ES")
})

it("pódio usa as medalhas realistas das conquistas", () => {
  assert.equal(PODIUM_MEDALS[1].src, "/conquistas/medalha-epica.webp")
  assert.equal(PODIUM_MEDALS[2].src, "/conquistas/medalha-rara.webp")
  assert.equal(PODIUM_MEDALS[3].src, "/conquistas/medalha-comum.webp")
  assert.equal(PODIUM_MEDALS[1].label, "Ouro")
  assert.equal(PODIUM_MEDALS[2].label, "Prata")
  assert.equal(PODIUM_MEDALS[3].label, "Bronze")
})
})

describe("buildPodiumSlots — pódio na posição real, sem renumerar", () => {
  const student = (rank: number) => ({ rank, id: `aluno-${rank}` })

  it("1º/2º/3º reais: visual clássico 2-1-3, coroa só no 1º", () => {
    const slots = buildPodiumSlots([student(1), student(2), student(3)])
    assert.deepEqual(
      slots.map((slot) => [slot.rank, slot.medalRank, slot.isChampion, slot.visualOrder]),
      [
        [1, 1, true, 2],
        [2, 2, false, 1],
        [3, 3, false, 3],
      ],
    )
  })

  it("2º/3º/4º ativos (1º inativo na métrica): ninguém ganha ouro nem coroa", () => {
    const slots = buildPodiumSlots([student(2), student(3), student(4)])
    assert.deepEqual(
      slots.map((slot) => [slot.rank, slot.medalRank, slot.isChampion, slot.visualOrder]),
      [
        [2, 2, false, 1],
        [3, 3, false, 2],
        [4, null, false, 3],
      ],
    )
    assert.equal(slots.some((slot) => slot.medalRank === 1), false)
  })

  it("1º/3º/4º: campeão no centro, bronze no 3º real, 4º sem medalha", () => {
    const slots = buildPodiumSlots([student(1), student(3), student(4)])
    assert.deepEqual(
      slots.map((slot) => [slot.rank, slot.medalRank, slot.isChampion, slot.visualOrder]),
      [
        [1, 1, true, 2],
        [3, 3, false, 1],
        [4, null, false, 3],
      ],
    )
  })

  it("um ativo só na posição real 2º: degraus vagos seguintes, sem campeão", () => {
    const slots = buildPodiumSlots([student(2)])
    assert.deepEqual(
      slots.map((slot) => [slot.rank, slot.student?.rank ?? null, slot.isChampion]),
      [
        [2, 2, false],
        [3, null, false],
        [4, null, false],
      ],
    )
  })

  it("sem ativos, sem pódio", () => {
    assert.deepEqual(buildPodiumSlots([]), [])
  })
})

describe("mensagens de erro do ranking — fixas e genéricas", () => {
  it("são textos fixos em português, sem espaço para erro cru", () => {
    for (const message of [
      RANKING_LOAD_ERROR_MESSAGE,
      RANKING_WINNERS_ERROR_MESSAGE,
      PROFILE_LOAD_ERROR_MESSAGE,
    ]) {
      assert.match(message, /^Não foi possível carregar/)
      assert.equal(message.includes("${"), false)
      assert.equal(message.includes("Error"), false)
    }
  })
})
