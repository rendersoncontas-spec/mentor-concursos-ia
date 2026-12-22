import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { resolveEffectiveAvatarUrl } from "./auth-guard"

/**
 * Foto do header (getEffectiveSessionUser) na mesma regra do ranking:
 * avatarType "iniciais" esconde a foto, só URL validada com o id do
 * próprio usuário é exibida (incluindo avatar.jpeg da pasta do dono) e
 * o fallback user_metadata também é validado — nada de URL crua na tela.
 */
const SUPABASE_URL = "https://projeto.supabase.co"
const OWN_JPEG =
  "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpeg?t=123"
const OWN_JPG =
  "https://projeto.supabase.co/storage/v1/object/public/avatars/user-123/avatar.jpg?t=123"
const OTHER_OWNER_JPEG =
  "https://projeto.supabase.co/storage/v1/object/public/avatars/outro/avatar.jpeg?t=123"
const GOOGLE_AVATAR = "https://lh3.googleusercontent.com/a/foto"

function resolve(overrides: Partial<Parameters<typeof resolveEffectiveAvatarUrl>[0]> = {}) {
  return resolveEffectiveAvatarUrl({
    profileAvatarUrl: OWN_JPEG,
    metadataAvatarUrl: undefined,
    preferences: { avatarType: "foto" },
    userId: "user-123",
    supabaseUrl: SUPABASE_URL,
    ...overrides,
  })
}

describe("header — foto válida continua aparecendo", () => {
  it("avatar.jpeg do dono com avatarType foto é exibido", () => {
    assert.equal(resolve(), OWN_JPEG)
  })

  it("avatar.jpg do dono e foto sem preferences/avatarType continuam", () => {
    assert.equal(resolve({ profileAvatarUrl: OWN_JPG }), OWN_JPG)
    assert.equal(resolve({ preferences: null }), OWN_JPEG)
    assert.equal(resolve({ preferences: {} }), OWN_JPEG)
    assert.equal(resolve({ preferences: "iniciais" }), OWN_JPEG)
  })
})

describe("header — avatarType iniciais esconde a foto", () => {
  it("iniciais escondem a foto do perfil e o fallback dos metadados", () => {
    assert.equal(resolve({ preferences: { avatarType: "iniciais" } }), null)
    assert.equal(
      resolve({
        profileAvatarUrl: null,
        metadataAvatarUrl: GOOGLE_AVATAR,
        preferences: { avatarType: "iniciais" },
      }),
      null,
    )
  })
})

describe("header — só URL validada com o id do próprio usuário", () => {
  it("foto de outro dono ou de outro host não é exibida", () => {
    assert.equal(resolve({ profileAvatarUrl: OTHER_OWNER_JPEG }), null)
    assert.equal(
      resolve({
        profileAvatarUrl:
          "https://evil.example/storage/v1/object/public/avatars/user-123/avatar.jpeg?t=123",
      }),
      null,
    )
    assert.equal(resolve({ profileAvatarUrl: "https://evil.example/avatar.png" }), null)
  })

  it("fallback user_metadata também é validado", () => {
    // Perfil sem foto: metadata válido do dono entra.
    assert.equal(
      resolve({ profileAvatarUrl: null, metadataAvatarUrl: OWN_JPEG }),
      OWN_JPEG,
    )
    // Perfil inválido: metadata válido (Google) entra no lugar.
    assert.equal(
      resolve({ profileAvatarUrl: OTHER_OWNER_JPEG, metadataAvatarUrl: GOOGLE_AVATAR }),
      GOOGLE_AVATAR,
    )
    // Metadata de outro dono/host nunca entra.
    assert.equal(
      resolve({ profileAvatarUrl: null, metadataAvatarUrl: OTHER_OWNER_JPEG }),
      null,
    )
    assert.equal(
      resolve({ profileAvatarUrl: null, metadataAvatarUrl: "https://evil.example/foto.png" }),
      null,
    )
    assert.equal(resolve({ profileAvatarUrl: null, metadataAvatarUrl: 123 }), null)
  })
})

describe("header — wiring em getEffectiveSessionUser", () => {
  it("busca preferences e resolve a foto validada com o id do próprio usuário", () => {
    const authGuard = readFileSync("src/application/admin/auth-guard.ts", "utf8")
    const start = authGuard.indexOf("export const getEffectiveSessionUser = cache(")
    const end = authGuard.indexOf("\n})", start)
    assert.ok(start !== -1 && end !== -1)
    const body = authGuard.slice(start, end)
    assert.match(body, /\.select\("name, full_name, avatar_url, preferences"\)/)
    assert.match(body, /avatarUrl: resolveEffectiveAvatarUrl\(\{/)
    assert.match(body, /preferences: profileData\?\.preferences/)
    assert.match(body, /userId: user\.id/)
    // Nunca mais a URL crua do perfil/metadados direto para a tela.
    assert.doesNotMatch(body, /profileData\?\.avatar_url \|\|/)
  })
})
