import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { initialsForName } from "./initials"

describe("initialsForName — fonte única das iniciais do avatar", () => {
  it("primeira + última palavra significativa", () => {
    assert.equal(initialsForName("Maria da Silva"), "MS")
    assert.equal(initialsForName("João dos Santos"), "JS")
    assert.equal(initialsForName("Ana Beatriz Souza"), "AS")
    assert.equal(initialsForName("MARIA DA SILVA"), "MS")
  })

  it("nome único usa as duas primeiras letras", () => {
    assert.equal(initialsForName("Lays"), "LA")
    assert.equal(initialsForName("renderson"), "RE")
  })

  it("vazio vira ES, sem inventar nome", () => {
    assert.equal(initialsForName(""), "ES")
    assert.equal(initialsForName("   "), "ES")
  })

  it("remove o sufixo (Você) antes de calcular", () => {
    assert.equal(initialsForName("Maria da Silva (Você)"), "MS")
    assert.equal(initialsForName("Renderson (Você)"), "RE")
    assert.equal(initialsForName("(Você)"), "ES")
  })

  it("mantém acento e maiúsculas em pt-BR", () => {
    assert.equal(initialsForName("Ágata Nunes"), "ÁN")
    assert.equal(initialsForName("  joão   pedro "), "JP")
  })
})
