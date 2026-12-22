import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { sanitizeProfileUpdate, validateAvatarUrl } from "./profile-validation"

/**
 * A3 — payload direto na Server Action de Minha Conta não grava campo
 * fora da allowlist, avatar inválido nem e-mail novo como vigente.
 */
const CONTEXT = {
  userId: "user-123",
  currentEmail: "atual@exemplo.com",
  supabaseUrl: "https://projeto.supabase.co",
}

const PNG_256 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
])
const PNG_DATA_URL = "data:image/png;base64," + PNG_256.toString("base64")

describe("A3 — sanitizeProfileUpdate (allowlist)", () => {
  it("descarta campos fora da allowlist (id, role, onboarding, metas)", () => {
    const result = sanitizeProfileUpdate(
      {
        name: "Maria",
        id: "outro-usuario",
        role: "admin",
        is_admin: true,
        onboarding_completed: true,
        weekly_study_hours: 999,
        created_at: "2020-01-01",
      },
      CONTEXT,
    )
    assert.equal(result.ok, true)
    if (result.ok) {
      assert.deepEqual(Object.keys(result.value.updateData), ["name"])
      assert.equal(result.value.emailChange, null)
    }
  })

  it("rejeita payload que não é objeto", () => {
    assert.equal(sanitizeProfileUpdate(null, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate("name=Maria", CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate([{ name: "Maria" }], CONTEXT).ok, false)
  })

  it("rejeita tipos errados e strings acima do teto", () => {
    assert.equal(sanitizeProfileUpdate({ name: 123 }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ name: { toString: "x" } }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ nickname: "a".repeat(61) }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ city: "a".repeat(121) }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ week_start_day: 7 }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ week_start_day: 1.5 }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ week_start_day: "1" }, CONTEXT).ok, false)
  })

  it("valida birthday de verdade (formato, data real, sem futuro)", () => {
    assert.equal(sanitizeProfileUpdate({ birthday: "1991-08-18" }, CONTEXT).ok, true)
    assert.equal(sanitizeProfileUpdate({ birthday: "18/08/1991" }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ birthday: "2026-02-30" }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ birthday: "2999-01-01" }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ birthday: 19910818 }, CONTEXT).ok, false)
  })

  it("mantém as 27 UFs: normaliza válida e rejeita inválida/não-string", () => {
    const ok = sanitizeProfileUpdate({ uf: " mg " }, CONTEXT)
    assert.equal(ok.ok, true)
    if (ok.ok) assert.equal(ok.value.updateData["uf"], "MG")
    assert.equal(sanitizeProfileUpdate({ uf: "XX" }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ uf: 31 }, CONTEXT).ok, false)
    const cleared = sanitizeProfileUpdate({ uf: "" }, CONTEXT)
    assert.equal(cleared.ok, true)
    if (cleared.ok) assert.equal(cleared.value.updateData["uf"], null)
  })
})

describe("A3 — avatar_url gravável", () => {
  it("aceita data URL de imagem válida e null", () => {
    assert.equal(validateAvatarUrl(PNG_DATA_URL, CONTEXT).ok, true)
    assert.deepEqual(validateAvatarUrl(null, CONTEXT), { ok: true, value: null })
  })

  it("aceita o avatar do próprio bucket e o do Google", () => {
    const own =
      "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpg?t=123"
    assert.equal(validateAvatarUrl(own, CONTEXT).ok, true)
    assert.equal(validateAvatarUrl("https://lh3.googleusercontent.com/a/foto", CONTEXT).ok, true)
  })

  it("aceita avatar.jpeg do próprio bucket (mesmo caminho seguro do .jpg)", () => {
    const ownJpeg =
      "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpeg?t=123"
    assert.deepEqual(validateAvatarUrl(ownJpeg, CONTEXT), { ok: true, value: ownJpeg })
    assert.equal(
      validateAvatarUrl(
        "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpeg",
        CONTEXT,
      ).ok,
      true,
    )
    assert.equal(sanitizeProfileUpdate({ avatar_url: ownJpeg }, CONTEXT).ok, true)
  })

  it("rejeita avatar.jpeg de outro dono, de outro host ou com query fora do padrão", () => {
    const rejected = [
      "https://projeto.supabase.co/storage/v1/object/public/avatars/outro/avatar.jpeg?t=123",
      "https://outro-projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpeg?t=123",
      "https://evil.example/storage/v1/object/public/avatars/user-123/avatar.jpeg?t=123",
      "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpeg?t=abc",
      "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpeg?x=1",
      "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpegg",
      "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/foto.jpeg",
    ]
    for (const value of rejected) {
      assert.equal(validateAvatarUrl(value, CONTEXT).ok, false, "deveria rejeitar: " + value)
      assert.equal(sanitizeProfileUpdate({ avatar_url: value }, CONTEXT).ok, false)
    }
  })

  it("rejeita URL arbitrária, http, outro usuário e esquemas perigosos", () => {
    const rejected = [
      "https://evil.example/avatar.png",
      "http://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpg",
      "https://projeto.supabase.co/storage/v1/object/public/avatars/outro/avatar.jpg",
      "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.svg",
      "javascript:alert(1)",
      "//evil.example/avatar.png",
      "data:image/svg+xml;base64," + Buffer.from("<svg onload=alert(1)>").toString("base64"),
      "data:text/html;base64," + Buffer.from("<script>alert(1)</script>").toString("base64"),
    ]
    for (const value of rejected) {
      assert.equal(validateAvatarUrl(value, CONTEXT).ok, false, "deveria rejeitar: " + value)
      assert.equal(sanitizeProfileUpdate({ avatar_url: value }, CONTEXT).ok, false)
    }
  })
})

describe("A3 — troca de e-mail nunca vira coluna gravada", () => {
  it("e-mail novo sai separado e fora do updateData", () => {
    const result = sanitizeProfileUpdate(
      { name: "Maria", email: " Novo@Exemplo.com " },
      CONTEXT,
    )
    assert.equal(result.ok, true)
    if (result.ok) {
      assert.equal(result.value.emailChange, "novo@exemplo.com")
      assert.equal("email" in result.value.updateData, false)
    }
  })

  it("e-mail igual ao vigente (qualquer caixa) não dispara troca", () => {
    const result = sanitizeProfileUpdate({ email: "ATUAL@exemplo.com" }, CONTEXT)
    assert.equal(result.ok, true)
    if (result.ok) assert.equal(result.value.emailChange, null)
  })

  it("rejeita e-mail malformado, com CRLF ou tipo errado", () => {
    for (const email of ["sem-arroba", "a@b", "a b@exemplo.com", "a@exemplo.com\r\nBcc: x@y.com", 42]) {
      assert.equal(sanitizeProfileUpdate({ email }, CONTEXT).ok, false, String(email))
    }
  })
})

describe("A3 — preferences com teto e tipos conhecidos", () => {
  it("aceita as preferências que o modal envia e sincroniza week_start_day", () => {
    const result = sanitizeProfileUpdate(
      {
        preferences: {
          firstDayOfWeek: "Segunda-feira",
          publicProfile: true,
          avatarType: "foto",
          nameType: "apelido",
          customCategories: ["Penal", "Trânsito"],
          performanceThresholds: { ruimMax: 65, regularMax: 75 },
          emails_enabled: false,
        },
      },
      CONTEXT,
    )
    assert.equal(result.ok, true)
    if (result.ok) assert.equal(result.value.updateData["week_start_day"], 1)
  })

  it("rejeita preferences gigante, profunda, com __proto__ ou tipo errado", () => {
    assert.equal(
      sanitizeProfileUpdate({ preferences: { blob: "a".repeat(40_000) } }, CONTEXT).ok,
      false,
    )
    assert.equal(
      sanitizeProfileUpdate({ preferences: JSON.parse('{"__proto__":{"polluted":true}}') }, CONTEXT).ok,
      false,
    )
    assert.equal(sanitizeProfileUpdate({ preferences: { publicProfile: "false" } }, CONTEXT).ok, false)
    assert.equal(sanitizeProfileUpdate({ preferences: { firstDayOfWeek: "Quarta" } }, CONTEXT).ok, false)
    assert.equal(
      sanitizeProfileUpdate({ preferences: { customCategories: ["a".repeat(81)] } }, CONTEXT).ok,
      false,
    )
    assert.equal(sanitizeProfileUpdate({ preferences: "tudo" }, CONTEXT).ok, false)
  })
})
