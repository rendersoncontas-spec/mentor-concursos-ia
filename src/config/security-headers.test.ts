import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { contentSecurityPolicy, securityHeaders } from "./security-headers"

/**
 * Fase 1 de segurança (parte B) — trava os headers de segurança:
 * CSP compatível com Next/next-themes, avatar Google/Supabase,
 * medalhas locais, PDF via Blob e login Google por redirect;
 * afrouxamentos de dev (`unsafe-eval`, `ws:`) e ausência de HSTS
 * em dev nunca vazam para produção.
 */

function headerMap(isDevelopment: boolean): Map<string, string> {
  return new Map(securityHeaders(isDevelopment).map((h) => [h.key, h.value]))
}

function directive(csp: string, name: string): string {
  const found = csp
    .split("; ")
    .find((d) => d === name || d.startsWith(`${name} `))
  assert.ok(found, `diretiva ${name} ausente na CSP: ${csp}`)
  return found
}

describe("headers de segurança (fase 1, parte B)", () => {
  it("produção manda o conjunto completo de headers", () => {
    const headers = headerMap(false)
    assert.equal(headers.get("X-Frame-Options"), "DENY")
    assert.equal(headers.get("X-Content-Type-Options"), "nosniff")
    assert.equal(
      headers.get("Referrer-Policy"),
      "strict-origin-when-cross-origin",
    )
    assert.equal(
      headers.get("Permissions-Policy"),
      "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    )
    assert.equal(
      headers.get("Strict-Transport-Security"),
      "max-age=63072000; includeSubDomains",
    )
    assert.ok(headers.get("Content-Security-Policy"))
  })

  it("CSP de produção fecha o essencial sem quebrar o app", () => {
    const csp = contentSecurityPolicy(false)
    assert.equal(directive(csp, "default-src"), "default-src 'self'")
    // unsafe-inline é o resíduo documentado (Next + next-themes sem
    // nonce); unsafe-eval nunca em produção.
    assert.equal(
      directive(csp, "script-src"),
      "script-src 'self' 'unsafe-inline'",
    )
    assert.doesNotMatch(csp, /unsafe-eval/)
    assert.equal(
      directive(csp, "img-src"),
      "img-src 'self' data: blob: https://*.googleusercontent.com https://*.supabase.co",
    )
    assert.equal(
      directive(csp, "connect-src"),
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.ingest.us.sentry.io https://*.ingest.sentry.io",
    )
    assert.equal(directive(csp, "frame-ancestors"), "frame-ancestors 'none'")
    assert.equal(directive(csp, "frame-src"), "frame-src 'none'")
    assert.equal(directive(csp, "base-uri"), "base-uri 'self'")
    // Login Google é redirect GET (signInWithOAuth), não form:
    // form-action fica só 'self', sem accounts.google.com.
    assert.equal(directive(csp, "form-action"), "form-action 'self'")
    assert.equal(directive(csp, "object-src"), "object-src 'none'")
    assert.equal(directive(csp, "font-src"), "font-src 'self' data:")
    assert.equal(directive(csp, "worker-src"), "worker-src 'self' blob:")
    assert.equal(directive(csp, "manifest-src"), "manifest-src 'self'")
    // Nenhuma origem genérica liberada.
    assert.doesNotMatch(csp, /(^|\s)(https:|http:|\*)(\s|;|$)/)
  })

  it("dev afrouxa só HMR e não manda HSTS", () => {
    const csp = contentSecurityPolicy(true)
    assert.match(directive(csp, "script-src"), /'unsafe-eval'/)
    assert.match(directive(csp, "connect-src"), /(^|\s)ws:(\s|$)/)
    assert.equal(headerMap(true).has("Strict-Transport-Security"), false)
    // O resto continua fechado também em dev.
    assert.equal(directive(csp, "frame-ancestors"), "frame-ancestors 'none'")
    assert.equal(directive(csp, "object-src"), "object-src 'none'")
  })

  it("next.config aplica os headers em todas as rotas", () => {
    const nextConfig = readFileSync("next.config.ts", "utf8")
    assert.match(
      nextConfig,
      /import \{ securityHeaders \} from "\.\/src\/config\/security-headers"/,
    )
    assert.match(nextConfig, /async headers\(\)/)
    assert.match(nextConfig, /source: "\/:path\*"/)
    assert.match(
      nextConfig,
      /securityHeaders\(process\.env\["NODE_ENV"\] === "development"\)/,
    )
  })
})
