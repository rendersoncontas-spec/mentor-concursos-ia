import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { calculateStreaks } from "./aggregations"

/**
 * Fase 3D (item 6) — sessão futura fora da sequência e do recorde.
 * Antes: o dia futuro era o mais recente, a sequência atual zerava e o
 * recorde contava dias que ainda não aconteceram (conquistas de constância
 * liam esse recorde).
 */
describe("Fase 3D — futuro fora de sequência/recorde", () => {
  it("sessão futura não zera a sequência atual", () => {
    const days = new Set(["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28"])
    assert.deepEqual(calculateStreaks(days, "2026-12-25"), {
      currentStreak: 3,
      longestStreak: 3,
    })
  })

  it("sequência só no futuro não entra no recorde", () => {
    const days = new Set([
      "2026-12-20",
      "2026-12-21",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ])
    const result = calculateStreaks(days, "2026-12-25")
    assert.equal(result.longestStreak, 2)
    // Último estudo real foi dia 21: sequência atual quebrada de verdade.
    assert.equal(result.currentStreak, 0)
  })

  it("só dias futuros: zero e zero, sem recorde inventado", () => {
    assert.deepEqual(calculateStreaks(new Set(["2027-01-01", "2027-01-02"]), "2026-12-25"), {
      currentStreak: 0,
      longestStreak: 0,
    })
  })

  it("futuro colado em hoje não estende a sequência", () => {
    const days = new Set(["2026-12-25", "2026-12-26", "2026-12-27"])
    assert.deepEqual(calculateStreaks(days, "2026-12-25"), {
      currentStreak: 1,
      longestStreak: 1,
    })
  })
})
