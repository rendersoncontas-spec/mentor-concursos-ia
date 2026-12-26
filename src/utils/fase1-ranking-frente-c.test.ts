// ============================================================================
// Fase 1 ranking seguro, frente C (header/conta/cache) — 22/12/2026.
// 1) Comportamental: logout e limpeza legada apagam TODAS as chaves de
//    avatar (genérica, escopada e avatar_url); leitura segura de
//    publicProfile legado ("false"/"sim"/0 = privado, ausência = público).
// 2) Wiring: header e modal não leem/gravam cache local para exibir foto —
//    a foto vem do servidor (prop/perfil) ou do payload validado do evento
//    avatarUpdated; preview de iniciais usa initialsForName.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  clearLegacyAvatarStorage,
  clearUserLocalData,
  LEGACY_AVATAR_STORAGE_KEYS,
  readPublicProfilePreference,
} from "./user-data.ts"

function installFakeStorage(): Map<string, string> {
  const store = new Map<string, string>()
  const fake = {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size
    },
    clear: () => store.clear(),
  }
  ;(globalThis as Record<string, unknown>)["window"] = {}
  const proxy = new Proxy(fake, {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (_t, p) =>
      typeof p === "string" && store.has(p)
        ? { enumerable: true, configurable: true }
        : undefined,
  })
  ;(globalThis as Record<string, unknown>)["localStorage"] = proxy
  return store
}

const AVATAR_KEYS = [
  "mentor_user_avatar",
  "mentor_user_avatar_usuario-a",
  "mentor_user_avatar_usuario-b",
  "avatar_url",
]

describe("frente C — logout limpa todas as chaves de avatar", () => {
  it("clearUserLocalData remove genérica, escopadas e avatar_url", () => {
    const store = installFakeStorage()
    for (const key of AVATAR_KEYS) store.set(key, "https://exemplo/foto.jpg")
    store.set("sidebar-collapsed", "1")

    clearUserLocalData()

    for (const key of AVATAR_KEYS) {
      assert.equal(store.has(key), false, `${key} vazou para o próximo usuário`)
    }
    assert.equal(store.get("sidebar-collapsed"), "1")
  })

  it("clearLegacyAvatarStorage apaga o legado ao carregar, sem tocar no resto", () => {
    const store = installFakeStorage()
    for (const key of AVATAR_KEYS) store.set(key, "https://exemplo/foto.jpg")
    store.set("mentor_dashboard_layout", "{}")

    clearLegacyAvatarStorage()

    for (const key of AVATAR_KEYS) {
      assert.equal(store.has(key), false, `${key} deveria ter sido apagada`)
    }
    assert.equal(store.get("mentor_dashboard_layout"), "{}")
    assert.deepEqual([...LEGACY_AVATAR_STORAGE_KEYS], ["mentor_user_avatar", "avatar_url"])
  })
})

describe("frente C — leitura segura de publicProfile legado", () => {
  it("ausência é público (padrão atual)", () => {
    assert.equal(readPublicProfilePreference(undefined), true)
    assert.equal(readPublicProfilePreference(null), true)
    assert.equal(readPublicProfilePreference({}), true)
    assert.equal(readPublicProfilePreference({ publicProfile: undefined }), true)
  })

  it("presente só é público se booleano true", () => {
    assert.equal(readPublicProfilePreference({ publicProfile: true }), true)
    assert.equal(readPublicProfilePreference({ publicProfile: false }), false)
  })

  it('legado "false"/"sim"/0/1/null é privado, nunca truthy', () => {
    for (const value of ["false", "sim", "true", 0, 1, null]) {
      assert.equal(
        readPublicProfilePreference({ publicProfile: value }),
        false,
        `${JSON.stringify(value)} deveria ser privado`,
      )
    }
  })
})

describe("frente C — wiring header/modal sem cache de foto", () => {
  const header = readFileSync("src/components/layout/header.tsx", "utf8")
  const modal = readFileSync(
    "src/features/profile/components/account-settings-modal.tsx",
    "utf8",
  )

  it("header e modal não acessam localStorage nem a chave genérica", () => {
    for (const [name, src] of [
      ["header", header],
      ["modal", modal],
    ] as const) {
      assert.doesNotMatch(src, /localStorage/, `${name} ainda usa cache local`)
      assert.doesNotMatch(src, /mentor_user_avatar/, `${name} ainda cita a chave legada`)
      assert.match(src, /clearLegacyAvatarStorage\(\)/, `${name} não limpa o legado`)
    }
  })

  it("header exibe só a foto do servidor e o payload validado do evento", () => {
    // Fase 4C: foto derivada no render — base é a prop do servidor e o
    // override do evento só vale chaveado pela base+usuário que o gerou.
    assert.match(header, /avatarOverride\.base === \(avatarUrl \?\? null\)/)
    assert.match(header, /avatarOverride\.userId === userId/)
    assert.match(header, /\? avatarOverride\.value\s+: \(avatarUrl \?\? null\)/)
    assert.match(header, /setAvatarOverride\(\{/)
    assert.match(header, /CustomEvent<\{ avatarUrl\?: unknown \}>/)
    assert.match(header, /"avatarUrl" in detail/)
    // Sem payload válido: relê do servidor, nunca do cache.
    assert.match(header, /router\.refresh\(\)/)
  })

  it("modal exibe só profile.avatar_url do servidor (nulo com iniciais)", () => {
    assert.match(modal, /setAvatarImg\(profile\.avatar_url \?\? null\)/)
    assert.match(modal, /prefs\?\.\["avatarType"\] === "iniciais" \? "iniciais" : "foto"/)
  })

  it("modal avisa o header com URL validada no payload, null com iniciais", () => {
    assert.match(modal, /new CustomEvent\("avatarUpdated", \{/)
    // Fase 4: o ternário aninhado virou IIFE com a mesma decisão
    // (iniciais → null; foto nova → URL enviada; senão a atual).
    assert.match(
      modal,
      /if \(tipoFoto === "iniciais"\) return null\s+if \(avatarDirty\) return uploadedAvatarUrl\s+return avatarImg/,
    )
    assert.match(modal, /avatarUrl: nextAvatarUrl,/)
    assert.doesNotMatch(modal, /new Event\("avatarUpdated"\)/)
  })

  it("modal lê publicProfile com a leitura segura e salva booleano", () => {
    assert.match(modal, /setPerfilPublico\(readPublicProfilePreference\(prefs\)\)/)
    assert.doesNotMatch(modal, /prefsValue<boolean>\(prefs, "publicProfile"/)
    assert.match(modal, /publicProfile: perfilPublico === true,/)
  })

  it("preview de iniciais usa initialsForName, sem nome[0]+sobrenome[0]", () => {
    assert.match(modal, /import \{ initialsForName \} from "@\/lib\/initials"/)
    // Fase 3E: iniciais do nome já padronizado (displayName)
    assert.match(modal, /initialsForName\(displayName\)/)
    assert.match(modal, /formatDisplayName\(\[nome, sobrenome\]\.filter\(Boolean\)\.join\(" "\)\)/)
    assert.doesNotMatch(modal, /nome\?\.\[0\]/)
    assert.doesNotMatch(modal, /sobrenome\?\.\[0\]/)
  })
})
