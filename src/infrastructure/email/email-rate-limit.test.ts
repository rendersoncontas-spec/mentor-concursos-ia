import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { normalizeEmailInput, normalizeFromAddress } from "./email-address"
import {
  EMAIL_ACTION_RATE_LIMITS,
  EMAIL_RECIPIENT_RATE_LIMITS,
  createEmailRateLimiter,
  hashRateLimitKey,
} from "./email-rate-limit"

/** A3 — rate limit por usuário/destinatário e validação de endereços. */
describe("A3 — createEmailRateLimiter", () => {
  it("barra depois do teto na janela e libera quando a janela passa", () => {
    let now = 1_000_000
    const limiter = createEmailRateLimiter(() => now)
    const rule = { maxAttempts: 3, windowMs: 10 * 60 * 1000 }
    assert.equal(limiter.tryConsume("user:1:test", rule), true)
    assert.equal(limiter.tryConsume("user:1:test", rule), true)
    assert.equal(limiter.tryConsume("user:1:test", rule), true)
    assert.equal(limiter.tryConsume("user:1:test", rule), false)
    // Outro usuário/categoria não é afetado.
    assert.equal(limiter.tryConsume("user:2:test", rule), true)
    assert.equal(limiter.tryConsume("user:1:welcome", rule), true)
    now += 10 * 60 * 1000 + 1
    assert.equal(limiter.tryConsume("user:1:test", rule), true)
  })

  it("tryConsumeAll respeita a janela curta e a longa do destinatário", () => {
    let now = 0
    const limiter = createEmailRateLimiter(() => now)
    // 5 na primeira janela de 1 minuto; a 6ª barra.
    for (let i = 0; i < 5; i += 1) {
      now = i * 1000
      assert.equal(limiter.tryConsumeAll("recipient:a@exemplo.com", EMAIL_RECIPIENT_RATE_LIMITS), true)
    }
    assert.equal(limiter.tryConsumeAll("recipient:a@exemplo.com", EMAIL_RECIPIENT_RATE_LIMITS), false)
    // Depois de 1 minuto libera de novo (mas a janela de 1h continua contando).
    now = 61_000
    assert.equal(limiter.tryConsumeAll("recipient:a@exemplo.com", EMAIL_RECIPIENT_RATE_LIMITS), true)
  })

  it("regras das actions são as combinadas (teste 3/10min, boas-vindas 2/1h)", () => {
    assert.deepEqual(EMAIL_ACTION_RATE_LIMITS.test, { maxAttempts: 3, windowMs: 600_000 })
    assert.deepEqual(EMAIL_ACTION_RATE_LIMITS.welcome, { maxAttempts: 2, windowMs: 3_600_000 })
  })

  it("chave guardada é hash, nunca o e-mail em claro", () => {
    const hashed = hashRateLimitKey("recipient:alguem@exemplo.com")
    assert.match(hashed, /^[0-9a-f]{64}$/)
    assert.equal(hashed.includes("alguem"), false)
  })
})

describe("A3 — normalizeEmailInput / normalizeFromAddress", () => {
  it("normaliza caixa/espaços e aceita endereço válido", () => {
    assert.equal(normalizeEmailInput("  Maria@Exemplo.COM "), "maria@exemplo.com")
  })

  it("rejeita malformado, CRLF (injeção de cabeçalho) e tipo errado", () => {
    for (const value of [
      "sem-arroba",
      "a@b",
      "a@exemplo",
      "a b@exemplo.com",
      "a@exemplo.com\r\nBcc: vitima@exemplo.com",
      "a@exemplo.com\nSubject: spam",
      "",
      null,
      42,
    ]) {
      assert.equal(normalizeEmailInput(value), null, String(value))
    }
  })

  it("remetente aceita 'Nome <email>' e rejeita injeção", () => {
    assert.equal(normalizeFromAddress("NomeIA <oi@exemplo.com>"), "NomeIA <oi@exemplo.com>")
    assert.equal(normalizeFromAddress("oi@exemplo.com"), "oi@exemplo.com")
    assert.equal(normalizeFromAddress("Nome\r\nBcc: x@y.com <oi@exemplo.com>"), null)
    assert.equal(normalizeFromAddress("<nao-e-email>"), null)
  })
})
