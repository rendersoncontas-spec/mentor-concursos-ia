import assert from "node:assert/strict"
import test from "node:test"

import {
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
} from "./auth.schemas"

// resetPasswordSchema existia sem nenhum consumidor real ate o QA funcional
// de 2026-09 descobrir que a pagina /update-password nunca tinha sido
// construida - o fluxo de "esqueci minha senha" enviava o e-mail mas nao
// havia onde o usuario efetivamente trocasse a senha. Este teste cobre a
// unica peca testavel sem navegador real (o schema em si).
test("resetPasswordSchema: aceita senha e confirmacao iguais com 6+ caracteres", () => {
  const result = resetPasswordSchema.safeParse({
    password: "123456",
    confirmPassword: "123456",
  })
  assert.equal(result.success, true)
})

test("resetPasswordSchema: rejeita senha curta", () => {
  const result = resetPasswordSchema.safeParse({
    password: "123",
    confirmPassword: "123",
  })
  assert.equal(result.success, false)
})

test("resetPasswordSchema: rejeita quando as senhas nao coincidem", () => {
  const result = resetPasswordSchema.safeParse({
    password: "123456",
    confirmPassword: "654321",
  })
  assert.equal(result.success, false)
  if (!result.success) {
    assert.deepEqual(result.error.issues[0]?.path, ["confirmPassword"])
  }
})

// P3 item 18 — validação de login antes de chamar o servidor (o mesmo
// schema roda no formulário via zodResolver e na action).
function firstIssueMessage(
  result: ReturnType<typeof loginSchema.safeParse>,
  path: string,
): string | undefined {
  if (result.success) return undefined
  return result.error.issues.find((issue) => issue.path[0] === path)?.message
}

test("loginSchema: e-mail vazio ou só espaços é obrigatório", () => {
  for (const email of ["", "   "]) {
    const result = loginSchema.safeParse({ email, password: "123456" })
    assert.equal(result.success, false)
    assert.equal(firstIssueMessage(result, "email"), "O e-mail é obrigatório.")
  }
})

test("loginSchema: e-mail malformado é inválido", () => {
  for (const email of ["abc", "a@b", "a b@exemplo.com", "@exemplo.com"]) {
    const result = loginSchema.safeParse({ email, password: "123456" })
    assert.equal(result.success, false, email)
    assert.equal(firstIssueMessage(result, "email"), "E-mail inválido.")
  }
})

test("loginSchema: e-mail é normalizado (espaços e caixa) antes de validar", () => {
  const result = loginSchema.safeParse({
    email: "  Usuario@Exemplo.COM ",
    password: "123456",
  })
  assert.equal(result.success, true)
  if (result.success) assert.equal(result.data.email, "usuario@exemplo.com")
})

test("loginSchema: senha vazia tem mensagem própria; curta mantém a regra de 6", () => {
  const vazia = loginSchema.safeParse({ email: "a@b.com", password: "" })
  assert.equal(vazia.success, false)
  assert.equal(firstIssueMessage(vazia, "password"), "A senha é obrigatória.")

  const curta = loginSchema.safeParse({ email: "a@b.com", password: "12345" })
  assert.equal(curta.success, false)
  assert.equal(
    firstIssueMessage(curta, "password"),
    "A senha deve ter pelo menos 6 caracteres.",
  )

  assert.equal(
    loginSchema.safeParse({ email: "a@b.com", password: "123456" }).success,
    true,
  )
})

test("forgotPasswordSchema: mesmo e-mail normalizado e validado do login", () => {
  const ok = forgotPasswordSchema.safeParse({ email: " Usuario@Exemplo.com " })
  assert.equal(ok.success, true)
  if (ok.success) assert.equal(ok.data.email, "usuario@exemplo.com")
  assert.equal(forgotPasswordSchema.safeParse({ email: "" }).success, false)
  assert.equal(forgotPasswordSchema.safeParse({ email: "abc" }).success, false)
})
