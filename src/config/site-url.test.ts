import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { SITE_URL_FALLBACK, resolveSiteUrl } from "./site-url"

const rootLayout = readFileSync("src/app/layout.tsx", "utf8")

describe("metadataBase / URL oficial do site", () => {
  it("usa NEXT_PUBLIC_APP_URL quando definida", () => {
    assert.equal(
      resolveSiteUrl({ NEXT_PUBLIC_APP_URL: "https://app.exemplo.com" }).href,
      "https://app.exemplo.com/",
    )
  })

  it("cai para NEXT_PUBLIC_SITE_URL e depois VERCEL_URL com https", () => {
    assert.equal(
      resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: "https://site.exemplo.com" }).href,
      "https://site.exemplo.com/",
    )
    assert.equal(
      resolveSiteUrl({ VERCEL_URL: "meu-app.vercel.app" }).href,
      "https://meu-app.vercel.app/",
    )
  })

  it("sem variável nenhuma usa a URL oficial publicada, nunca localhost", () => {
    const url = resolveSiteUrl({})
    assert.equal(url.href, `${SITE_URL_FALLBACK}/`)
    assert.doesNotMatch(url.href, /localhost/)
  })

  it("valor inválido ou não-http não vira metadataBase", () => {
    assert.equal(
      resolveSiteUrl({ NEXT_PUBLIC_APP_URL: "nao-e-url" }).href,
      `${SITE_URL_FALLBACK}/`,
    )
    assert.equal(
      resolveSiteUrl({ NEXT_PUBLIC_APP_URL: "javascript:alert(1)" }).href,
      `${SITE_URL_FALLBACK}/`,
    )
  })

  it("layout raiz define metadataBase a partir da URL resolvida", () => {
    assert.match(rootLayout, /metadataBase: resolveSiteUrl\(process\.env\)/)
    assert.doesNotMatch(rootLayout, /nomeia\.concursos/)
  })
})
