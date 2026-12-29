import assert from "node:assert/strict"
import test from "node:test"

import { claimsUserId, decideProxyAccess } from "./proxy-access"

// 28/12/2026: cobertura da troca getUser() -> getClaims() no proxy.
const NOW = 1_800_000_000
const validClaims = { sub: "user-123", exp: NOW + 3600 }

test("claimsUserId: claims validas devolvem o sub", () => {
  assert.equal(claimsUserId(validClaims, NOW), "user-123")
})

test("claimsUserId: claims ausentes nao sao sessao", () => {
  assert.equal(claimsUserId(null, NOW), null)
  assert.equal(claimsUserId(undefined, NOW), null)
  assert.equal(claimsUserId({}, NOW), null)
})

test("claimsUserId: claims expiradas nao sao sessao", () => {
  assert.equal(claimsUserId({ sub: "user-123", exp: NOW - 1 }, NOW), null)
  assert.equal(claimsUserId({ sub: "user-123", exp: NOW }, NOW), null)
})

test("claimsUserId: sub vazio ou exp invalido nao sao sessao", () => {
  assert.equal(claimsUserId({ sub: "", exp: NOW + 3600 }, NOW), null)
  assert.equal(claimsUserId({ sub: 42, exp: NOW + 3600 }, NOW), null)
  assert.equal(claimsUserId({ sub: "user-123", exp: "amanha" }, NOW), null)
  assert.equal(claimsUserId({ sub: "user-123" }, NOW), null)
})

test("decideProxyAccess: rota protegida sem claims vai para /login", () => {
  assert.deepEqual(decideProxyAccess({ pathname: "/dashboard", claims: null, nowSeconds: NOW }), {
    action: "redirect-login",
  })
  assert.deepEqual(
    decideProxyAccess({ pathname: "/estatisticas", claims: undefined, nowSeconds: NOW }),
    { action: "redirect-login" },
  )
})

test("decideProxyAccess: rota protegida com claims expiradas vai para /login", () => {
  assert.deepEqual(
    decideProxyAccess({
      pathname: "/dashboard",
      claims: { sub: "user-123", exp: NOW - 60 },
      nowSeconds: NOW,
    }),
    { action: "redirect-login" },
  )
})

test("decideProxyAccess: rota protegida com claims validas segue", () => {
  assert.deepEqual(
    decideProxyAccess({ pathname: "/dashboard", claims: validClaims, nowSeconds: NOW }),
    { action: "next" },
  )
})

test("decideProxyAccess: rota de auth com sessao vai para /dashboard", () => {
  for (const pathname of ["/login", "/register", "/forgot-password"]) {
    assert.deepEqual(decideProxyAccess({ pathname, claims: validClaims, nowSeconds: NOW }), {
      action: "redirect-dashboard",
    })
  }
})

test("decideProxyAccess: rota de auth sem sessao segue (mostra o formulario)", () => {
  assert.deepEqual(decideProxyAccess({ pathname: "/login", claims: null, nowSeconds: NOW }), {
    action: "next",
  })
})

test("decideProxyAccess: /admin com sessao pede checagem de papel com o sub", () => {
  assert.deepEqual(decideProxyAccess({ pathname: "/admin", claims: validClaims, nowSeconds: NOW }), {
    action: "check-admin-role",
    userId: "user-123",
  })
})

test("decideProxyAccess: /admin sem sessao vai para /login antes do papel", () => {
  assert.deepEqual(decideProxyAccess({ pathname: "/admin", claims: null, nowSeconds: NOW }), {
    action: "redirect-login",
  })
})

test("decideProxyAccess: rota publica segue com ou sem sessao", () => {
  assert.deepEqual(decideProxyAccess({ pathname: "/", claims: null, nowSeconds: NOW }), {
    action: "next",
  })
  assert.deepEqual(decideProxyAccess({ pathname: "/", claims: validClaims, nowSeconds: NOW }), {
    action: "next",
  })
})
