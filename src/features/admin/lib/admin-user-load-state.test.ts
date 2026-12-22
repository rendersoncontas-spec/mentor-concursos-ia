import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { detailForUser, isLoadingForUser } from "./admin-user-load-state"

// Garantia travada: o detalhe exibido pertence sempre ao userId atual.
// Trocar de usuário nunca mostra o estudante anterior como se fosse o novo,
// e "carregando" é exatamente "ainda não chegou resposta para este userId"
// (inclusive quando a resposta foi erro/não-encontrado, detail null).
describe("admin-user-load-state — detalhe sempre do usuário atual", () => {
  it("sem resposta ainda: carregando e sem detalhe", () => {
    assert.equal(isLoadingForUser(null, "u1"), true)
    assert.equal(detailForUser(null, "u1"), null)
  })

  it("resposta do usuário atual: não carrega mais e expõe o detalhe", () => {
    const loaded = { userId: "u1", detail: { id: "u1" } }
    assert.equal(isLoadingForUser(loaded, "u1"), false)
    assert.deepEqual(detailForUser(loaded, "u1"), { id: "u1" })
  })

  it("trocou o usuário: volta a carregar e não vaza o detalhe anterior", () => {
    const loaded = { userId: "u1", detail: { id: "u1" } }
    assert.equal(isLoadingForUser(loaded, "u2"), true)
    assert.equal(detailForUser(loaded, "u2"), null)
  })

  it("resposta vazia (erro/não encontrado) encerra o carregamento", () => {
    const loaded = { userId: "u1", detail: null }
    assert.equal(isLoadingForUser(loaded, "u1"), false)
    assert.equal(detailForUser(loaded, "u1"), null)
  })
})
