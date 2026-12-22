import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * A3 — garantias de segurança de perfil/avatar e e-mail transacional,
 * travadas estaticamente no padrão dos demais testes wiring (a base não
 * tem mock de Supabase/Resend). O comportamento puro é coberto por
 * avatar-validation.test.ts, profile-validation.test.ts,
 * email-rate-limit.test.ts e email-templates-escape.test.ts.
 */
function read(...parts: string[]): string {
  return fs.readFileSync(path.join(process.cwd(), ...parts), "utf-8")
}

const profileAction = read("src", "application", "profile", "profile.action.ts")
const emailAction = read("src", "application", "email", "email.action.ts")
const emailService = read("src", "infrastructure", "email", "email.service.ts")
const migration = read("supabase", "migrations", "20261222_a3_email_rate_limit.sql")

describe("A3 — perfil/avatar", () => {
  it("sanitiza o payload antes de qualquer UPDATE ou troca de e-mail", () => {
    const sanitizeIdx = profileAction.indexOf("sanitizeProfileUpdate(input")
    const updateIdx = profileAction.indexOf('.from("profiles")\n        .update(updateData)')
    const emailIdx = profileAction.indexOf("supabase.auth.updateUser({ email: emailChange })")
    assert.ok(sanitizeIdx >= 0 && updateIdx > sanitizeIdx)
    assert.ok(emailIdx > updateIdx, "troca de e-mail é o último efeito")
  })

  it("e-mail novo nunca é gravado em profiles antes da confirmação", () => {
    assert.doesNotMatch(profileAction, /updateData\["email"\]\s*=/)
    assert.doesNotMatch(profileAction, /\.update\(\{[^}]*email/)
    assert.match(profileAction, /emailPending = true/)
  })

  it("upload valida data URL antes do Storage e não aceita URL arbitrária", () => {
    const uploadIdx = profileAction.indexOf("export async function uploadAvatarAction")
    const body = profileAction.slice(uploadIdx, profileAction.indexOf("export async function updateProfileAction"))
    assert.ok(body.indexOf("parseAvatarDataUrl(") < body.indexOf(".storage"))
    assert.match(body, /validateAvatarUrl\(dataUrl/)
    assert.doesNotMatch(body, /startsWith\("https?:\/\/"\)/)
    // Exceção não devolve a imagem crua como sucesso.
    assert.match(body, /catch \{[\s\S]*success: false, error: "Erro ao enviar a foto de perfil\."/)
  })

  it("logs do perfil sem objeto de erro cru (sem PII/segredo)", () => {
    assert.doesNotMatch(profileAction, /console\.(log|error|warn)\([^)]*,\s*(error|err|uploadError|insertError|emailError)\)/)
    assert.doesNotMatch(profileAction, /console\.log\(/)
  })
})

describe("A3 — e-mail transacional", () => {
  it("status do Resend só depois de autenticar", () => {
    const statusIdx = emailAction.indexOf("export async function checkResendStatusAction")
    const body = emailAction.slice(statusIdx)
    assert.ok(body.indexOf("auth.getUser()") >= 0)
    assert.ok(body.indexOf("auth.getUser()") < body.indexOf("isResendConfigured()"))
  })

  it("destinatário é só o e-mail confirmado da conta, nunca profiles.email", () => {
    assert.match(emailAction, /normalizeEmailInput\(user\.email\)/)
    assert.doesNotMatch(emailAction, /profile\?\.email/)
    assert.doesNotMatch(emailAction, /select\("[^"]*email/)
  })

  it("rate limit por usuário via RPC durável com fallback em memória", () => {
    assert.match(emailAction, /rpc\("consume_email_rate_limit"/)
    assert.match(emailAction, /sharedEmailRateLimiter\.tryConsume\(/)
    assert.match(migration, /auth\.uid\(\)/)
    assert.match(migration, /enable row level security/)
    assert.match(migration, /revoke all on table public\.email_rate_limit_attempts from anon, authenticated/)
    assert.match(migration, /security definer/)
  })

  it("serviço limita todos os destinatários e valida cabeçalhos", () => {
    assert.match(emailService, /for \(const recipient of recipients\)/)
    assert.match(emailService, /tryConsumeAll\(/)
    assert.match(emailService, /normalizeFromAddress\(/)
    assert.match(emailService, /MAX_RECIPIENTS/)
  })

  it("logs de e-mail sem PII, sem máscara parcial e sem mensagem do provedor", () => {
    for (const source of [emailAction, emailService]) {
      assert.doesNotMatch(source, /console\.log\(/)
      assert.doesNotMatch(source, /maskEmail/)
      assert.doesNotMatch(source, /Destinatário:/)
      assert.doesNotMatch(source, /response\.error\.message/)
      assert.doesNotMatch(source, /getResendDiagnosticInfo/)
    }
  })
})
