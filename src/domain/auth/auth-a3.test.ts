import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import { resolvePasswordRecoveryRedirect } from "./auth-redirect"
import {
  REGISTER_MESSAGE,
  mapRegisterProviderError,
  mapUpdatePasswordProviderError,
  registerSuccessResponse,
} from "./login-errors"

// A3 (segurança) — cadastro anti-enumeração, troca de senha mapeada e
// redirect de recuperação contra allowlist. Funções puras com erros
// simulados no formato do provedor + travas de wiring das telas/actions.

test("cadastro: e-mail já cadastrado é indistinguível de cadastro novo", () => {
  for (const erro of [
    { code: "user_already_exists", message: "User already registered", status: 422 },
    { code: "email_exists", message: "Email address already exists", status: 422 },
    { message: "User already registered" },
    { message: "A user with this email address has already been registered" },
  ]) {
    assert.deepEqual(mapRegisterProviderError(erro), registerSuccessResponse())
    assert.deepEqual(mapRegisterProviderError(erro), { success: true })
  }
  assert.match(REGISTER_MESSAGE, /^Se o cadastro puder ser concluído/)
  assert.ok(!REGISTER_MESSAGE.includes("já está cadastrado"))
})

test("cadastro: 422 genérico não vira sucesso aparente (senha fraca é corrigível)", () => {
  const fraca = mapRegisterProviderError({
    code: "weak_password",
    message: "Password should be at least 6 characters. detalhe-cru",
    status: 422,
  })
  assert.equal(fraca.success, false)
  assert.match(fraca.error ?? "", /Senha muito fraca/)
  assert.ok(!(fraca.error ?? "").includes("detalhe-cru"))
})

test("cadastro: erro cru do provedor nunca é exposto", () => {
  for (const erro of [
    { code: "unexpected_failure", message: "Database error detalhe-interno", status: 500 },
    { code: "email_address_invalid", message: "Unable to validate email detalhe-interno", status: 400 },
    { code: "signup_disabled", message: "Signups not allowed detalhe-interno", status: 422 },
    null,
    "boom interno",
    undefined,
  ]) {
    const resposta = mapRegisterProviderError(erro)
    assert.equal(resposta.success, false)
    assert.ok(!(resposta.error ?? "").includes("detalhe-interno"))
    assert.ok(!(resposta.error ?? "").includes("boom"))
  }
  assert.match(
    mapRegisterProviderError({ code: "email_address_invalid" }).error ?? "",
    /E-mail inválido/,
  )
})

test("cadastro: limite de tentativas e rede têm mensagem própria em português", () => {
  assert.equal(mapRegisterProviderError({ status: 429 }).code, "RATE_LIMITED")
  const rede = Object.assign(new Error("fetch failed"), {
    name: "AuthRetryableFetchError",
    status: 0,
  })
  const resposta = mapRegisterProviderError(rede)
  assert.equal(resposta.code, "NETWORK_ERROR")
  assert.match(resposta.error ?? "", /Verifique sua conexão/)
})

test("troca de senha: erros conhecidos mapeados, cru nunca exposto", () => {
  assert.match(
    mapUpdatePasswordProviderError({
      code: "same_password",
      message: "New password should be different from the old password.",
    }).error ?? "",
    /diferente da senha atual/,
  )
  assert.match(
    mapUpdatePasswordProviderError({ code: "weak_password", message: "weak" }).error ?? "",
    /Senha muito fraca/,
  )
  assert.match(
    mapUpdatePasswordProviderError({ message: "Auth session missing!" }).error ?? "",
    /inválido ou já expirou/,
  )
  assert.equal(mapUpdatePasswordProviderError({ status: 429 }).code, "RATE_LIMITED")
  const desconhecido = mapUpdatePasswordProviderError({
    code: "unexpected_failure",
    message: "Database error detalhe-interno",
    status: 500,
  })
  assert.equal(desconhecido.success, false)
  assert.ok(!(desconhecido.error ?? "").includes("detalhe-interno"))
  assert.deepEqual(mapUpdatePasswordProviderError(null), desconhecido)
})

test("recuperação: origem do cliente só vale se estiver na allowlist", () => {
  const configuredOrigins = ["https://app.exemplo.com.br"]
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: "https://app.exemplo.com.br",
      configuredOrigins,
    }),
    "https://app.exemplo.com.br/update-password",
  )
  // Caminho/query da candidata são descartados: o destino é sempre nosso.
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: "https://app.exemplo.com.br/qualquer?next=https://evil.com",
      configuredOrigins,
    }),
    "https://app.exemplo.com.br/update-password",
  )
})

test("recuperação: redirectTo externo é ignorado (open redirect fechado)", () => {
  const configuredOrigins = ["https://app.exemplo.com.br"]
  for (const externo of [
    "https://evil.com",
    "https://app.exemplo.com.br.evil.com",
    "https://app.exemplo.com.br@evil.com",
    "//evil.com",
    "javascript:alert(1)",
    "https://evil.com/update-password",
  ]) {
    assert.equal(
      resolvePasswordRecoveryRedirect({ clientOrigin: externo, configuredOrigins }),
      "https://app.exemplo.com.br/update-password",
      `origem externa não foi ignorada: ${externo}`,
    )
  }
  // Sem origem configurada, externa não é usada de jeito nenhum.
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: "https://evil.com",
      configuredOrigins: [undefined, null, ""],
    }),
    undefined,
  )
  assert.equal(
    resolvePasswordRecoveryRedirect({ clientOrigin: undefined, configuredOrigins: [] }),
    undefined,
  )
})

test("recuperação: origem configurada é normalizada (host puro, barra, caminho)", () => {
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: "https://evil.com",
      configuredOrigins: [undefined, "meu-app.vercel.app"],
    }),
    "https://meu-app.vercel.app/update-password",
  )
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: null,
      configuredOrigins: ["https://app.exemplo.com.br/algum-caminho/"],
    }),
    "https://app.exemplo.com.br/update-password",
  )
})

test("recuperação: localhost só fora de produção (allowLocalhost)", () => {
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: "http://localhost:3000",
      configuredOrigins: [],
      allowLocalhost: true,
    }),
    "http://localhost:3000/update-password",
  )
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: "http://localhost:3000",
      configuredOrigins: [],
      allowLocalhost: false,
    }),
    undefined,
  )
  assert.equal(
    resolvePasswordRecoveryRedirect({
      clientOrigin: "http://localhost.evil.com",
      configuredOrigins: [],
      allowLocalhost: true,
    }),
    undefined,
  )
})

test("wiring: formulários de cadastro/troca/recuperação usam noValidate", () => {
  for (const path of [
    "src/features/auth/components/register-form.tsx",
    "src/features/auth/components/update-password-form.tsx",
    "src/features/auth/components/forgot-password-form.tsx",
  ]) {
    assert.match(readFileSync(path, "utf8"), /noValidate/, `${path} sem noValidate`)
  }
})

test("wiring: cadastro não revela e-mail já cadastrado nem erro cru", () => {
  const form = readFileSync("src/features/auth/components/register-form.tsx", "utf8")
  const action = readFileSync("src/application/auth/register.action.ts", "utf8")
  for (const body of [form, action]) {
    assert.ok(!body.includes("ALREADY_REGISTERED"))
    assert.ok(!body.includes("já está cadastrado"))
  }
  assert.match(form, /REGISTER_MESSAGE/)
  assert.ok(!form.includes("Enviamos um link de confirmação"))
  assert.match(action, /mapRegisterProviderError\(error\)/)
  assert.ok(!action.includes("error: error.message"))
  assert.doesNotMatch(action, /console\.(error|warn)\([^)]*,\s*(err|error)\)/)
})

test("wiring: troca de senha usa erro mapeado, nunca o cru", () => {
  const form = readFileSync("src/features/auth/components/update-password-form.tsx", "utf8")
  assert.match(form, /mapUpdatePasswordProviderError\(error\)/)
  assert.ok(!form.includes("error.message"))
})

test("wiring: recuperação valida redirectTo no servidor contra allowlist", () => {
  const action = readFileSync("src/application/auth/forgot-password.action.ts", "utf8")
  assert.match(action, /resolvePasswordRecoveryRedirect\(/)
  assert.match(action, /NEXT_PUBLIC_APP_URL/)
  assert.ok(!action.includes("${redirectTo}/update-password"))
  assert.match(action, /forgotPasswordResponse\(\)/)
})

test("wiring: reenvio de confirmação não distingue conta pendente", () => {
  const action = readFileSync(
    "src/application/auth/resend-confirmation.action.ts",
    "utf8",
  )
  assert.match(action, /describeProviderErrorForLog\(error\)/)
  assert.doesNotMatch(action, /console\.(error|warn)\([^)]*,\s*(err|error)\)/)
  assert.ok(!action.includes("error: error.message"))
})
