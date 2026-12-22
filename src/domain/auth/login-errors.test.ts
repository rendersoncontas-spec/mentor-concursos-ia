import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import {
  FORGOT_PASSWORD_MESSAGE,
  INVALID_CREDENTIALS_MESSAGE,
  describeProviderErrorForLog,
  forgotPasswordResponse,
  mapLoginProviderError,
} from "./login-errors"

// P3 item 18 — validação de login: mapeamento de erros do provedor sem rede
// real (objetos de erro simulados no formato do Supabase Auth) + travas de
// wiring do formulário/action.

test("credencial errada: e-mail inexistente e senha errada dão a MESMA resposta", () => {
  const emailInexistente = mapLoginProviderError({
    code: "invalid_credentials",
    message: "Invalid login credentials",
    status: 400,
  })
  const senhaErrada = mapLoginProviderError({
    code: "invalid_credentials",
    message: "Invalid login credentials",
    status: 400,
  })
  const usuarioNaoEncontrado = mapLoginProviderError({
    code: "user_not_found",
    message: "User not found",
    status: 404,
  })
  assert.deepEqual(emailInexistente, senhaErrada)
  assert.deepEqual(emailInexistente, usuarioNaoEncontrado)
  assert.equal(emailInexistente.error, INVALID_CREDENTIALS_MESSAGE)
  assert.equal(emailInexistente.code, "INVALID_CREDENTIALS")
})

test("e-mail não confirmado tem mensagem e código próprios (reenvio no formulário)", () => {
  const porCodigo = mapLoginProviderError({
    code: "email_not_confirmed",
    message: "Email not confirmed",
    status: 400,
  })
  const porMensagem = mapLoginProviderError({ message: "Email not confirmed" })
  assert.equal(porCodigo.code, "UNCONFIRMED_EMAIL")
  assert.match(porCodigo.error ?? "", /ainda não foi confirmado/)
  assert.deepEqual(porCodigo, porMensagem)
})

test("limite de tentativas (429/rate limit) pede para aguardar", () => {
  for (const erro of [
    { code: "over_request_rate_limit", message: "Request rate limit reached", status: 429 },
    { status: 429 },
    { message: "For security purposes, you can only request this after 51 seconds." },
  ]) {
    const resposta = mapLoginProviderError(erro)
    assert.equal(resposta.code, "RATE_LIMITED")
    assert.match(resposta.error ?? "", /Muitas tentativas/)
  }
})

test("falha de rede vira mensagem de conexão, sem detalhe interno", () => {
  const retryable = Object.assign(new Error("fetch failed"), {
    name: "AuthRetryableFetchError",
    status: 0,
  })
  for (const erro of [retryable, new TypeError("fetch failed"), { status: 0 }]) {
    const resposta = mapLoginProviderError(erro)
    assert.equal(resposta.code, "NETWORK_ERROR")
    assert.match(resposta.error ?? "", /Verifique sua conexão/)
  }
})

test("erro desconhecido vira mensagem genérica e não vaza a mensagem crua", () => {
  const resposta = mapLoginProviderError({
    code: "unexpected_failure",
    message: "Database error querying schema detalhe-interno",
    status: 500,
  })
  assert.equal(resposta.code, "UNKNOWN_ERROR")
  assert.ok(!(resposta.error ?? "").includes("detalhe-interno"))
  assert.deepEqual(mapLoginProviderError(null), resposta)
  assert.deepEqual(mapLoginProviderError("boom interno"), resposta)
  assert.deepEqual(mapLoginProviderError(undefined), resposta)
})

test("recuperação de senha: resposta idêntica exista a conta ou não", () => {
  assert.deepEqual(forgotPasswordResponse(), { success: true })
  assert.match(FORGOT_PASSWORD_MESSAGE, /^Se houver uma conta com esse e-mail/)
})

test("log do provedor só leva código/status/nome, nunca a mensagem crua", () => {
  const resumo = describeProviderErrorForLog({
    code: "invalid_credentials",
    message: "Invalid login credentials para alguem@exemplo.com",
    status: 400,
  })
  assert.ok(resumo.includes("invalid_credentials"))
  assert.ok(resumo.includes("400"))
  assert.ok(!resumo.includes("alguem@exemplo.com"))
  assert.equal(describeProviderErrorForLog(null), "erro desconhecido")
})

test("wiring: login não expõe configuração interna nem loga erro cru", () => {
  const action = readFileSync("src/application/auth/login.action.ts", "utf8")
  assert.ok(!action.includes(".env"), "action de login cita arquivo de configuração")
  assert.doesNotMatch(action, /console\.(error|warn)\([^)]*,\s*(err|error|supabaseError)\)/)
  assert.match(action, /mapLoginProviderError\(error\)/)
})

test("wiring: formulário valida antes do servidor e anuncia erro do servidor", () => {
  const form = readFileSync("src/features/auth/components/login-form.tsx", "utf8")
  assert.match(form, /noValidate/)
  assert.match(form, /role="alert"/)
  assert.match(form, /zodResolver\(loginSchema\)/)
})

test("wiring: recuperação não confirma existência de conta", () => {
  const form = readFileSync(
    "src/features/auth/components/forgot-password-form.tsx",
    "utf8",
  )
  const action = readFileSync(
    "src/application/auth/forgot-password.action.ts",
    "utf8",
  )
  assert.ok(!form.includes("E-mail de recuperação enviado"))
  assert.ok(!form.includes("Enviamos um link"))
  assert.match(form, /FORGOT_PASSWORD_MESSAGE/)
  assert.match(action, /forgotPasswordResponse\(\)/)
  assert.doesNotMatch(action, /console\.(error|warn)\([^)]*,\s*err\)/)
})
