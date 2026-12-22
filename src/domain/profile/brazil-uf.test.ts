import { describe, it } from "node:test"
import assert from "node:assert/strict"

import { BRAZIL_UFS, isBrazilUf, normalizeBrazilUfInput } from "./brazil-uf"

/** P2 item 14 — as 27 UFs da Minha Conta (antes só ES/SP/RJ/MG/PR). */
describe("P2 item 14 — BRAZIL_UFS", () => {
  it("tem as 27 UFs (26 estados + DF), sem sigla nem nome repetidos", () => {
    assert.equal(BRAZIL_UFS.length, 27)
    assert.equal(new Set(BRAZIL_UFS.map((uf) => uf.code)).size, 27)
    assert.equal(new Set(BRAZIL_UFS.map((uf) => uf.name)).size, 27)
    const codes = BRAZIL_UFS.map((uf) => uf.code)
    for (const code of [
      "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT",
      "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO",
      "RR", "SC", "SP", "SE", "TO",
    ]) {
      assert.ok(codes.includes(code), `falta a UF ${code}`)
    }
  })

  it("está em ordem alfabética pelo nome", () => {
    const names = BRAZIL_UFS.map((uf) => uf.name)
    const sorted = [...names].sort((a, b) => a.localeCompare(b, "pt-BR"))
    assert.deepEqual(names, sorted)
  })

  it("preserva as siglas que o select antigo já salvava", () => {
    for (const code of ["ES", "SP", "RJ", "MG", "PR"]) {
      assert.equal(isBrazilUf(code), true)
    }
  })

  it("normaliza caixa/espaços e rejeita o que não é UF", () => {
    assert.equal(normalizeBrazilUfInput(" mg "), "MG")
    assert.equal(normalizeBrazilUfInput(""), "")
    assert.equal(normalizeBrazilUfInput(null), "")
    assert.equal(normalizeBrazilUfInput(undefined), "")
    assert.equal(isBrazilUf("ba"), true)
    assert.equal(isBrazilUf("DF"), true)
    assert.equal(isBrazilUf("XX"), false)
    assert.equal(isBrazilUf(""), false)
    assert.equal(isBrazilUf("Minas Gerais"), false)
    assert.equal(isBrazilUf(31), false)
  })
})
