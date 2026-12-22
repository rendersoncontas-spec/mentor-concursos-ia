import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { loginUrlWithoutOAuthError, oauthErrorMessage } from "./oauth-error"

// Garantia travada (comportamento, não texto exato de cada mensagem):
// código conhecido tem mensagem própria e distinta da padrão; código
// desconhecido/ausente cai na padrão sem vazar o código técnico; limpar o
// parâmetro preserva o restante da URL. Reescrever a redação das mensagens
// não deve quebrar este teste — mudar o comportamento, sim.
describe("oauthErrorMessage — mensagem amigável por código", () => {
  it("código conhecido não cai na mensagem padrão nem expõe o código", () => {
    const fallback = oauthErrorMessage("codigo_que_nao_existe")
    for (const code of ["google_cancelled", "missing_code", "provider_error", "account_exists_different_method"]) {
      const message = oauthErrorMessage(code)
      assert.notEqual(message, fallback)
      assert.equal(message.includes(code), false)
      assert.ok(message.length > 0)
    }
  })

  it("código desconhecido, nulo ou vazio usa a mensagem padrão", () => {
    const fallback = oauthErrorMessage("codigo_que_nao_existe")
    assert.equal(oauthErrorMessage(null), fallback)
    assert.equal(oauthErrorMessage(undefined), fallback)
    assert.equal(oauthErrorMessage(""), fallback)
  })
})

describe("loginUrlWithoutOAuthError — limpa só o oauthError", () => {
  it("sem outros parâmetros, volta para /login puro", () => {
    assert.equal(loginUrlWithoutOAuthError("oauthError=missing_code"), "/login")
    assert.equal(loginUrlWithoutOAuthError(""), "/login")
  })

  it("preserva os demais parâmetros (ex.: redirectedFrom)", () => {
    const url = loginUrlWithoutOAuthError("oauthError=provider_error&redirectedFrom=%2Fdashboard")
    assert.ok(url.startsWith("/login?"))
    assert.equal(url.includes("oauthError"), false)
    assert.ok(url.includes("redirectedFrom=%2Fdashboard"))
  })
})
