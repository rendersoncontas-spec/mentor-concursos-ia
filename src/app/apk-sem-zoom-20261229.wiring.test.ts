// ============================================================================
// Comportamento de APK no celular — 29/12/2026 (decisão do dono): a versão
// móvel simula um aplicativo instalado e não dá zoom. Trava o viewport
// (maximumScale 1 + userScalable false), o touch-action sem gesto de zoom
// no globals.css e o manifest standalone que sustenta a simulação.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const layout = read("src/app/layout.tsx")
const globals = read("src/app/globals.css")
const manifest = read("src/app/manifest.ts")

describe("APK sem zoom — viewport", () => {
  it("maximumScale 1 e userScalable false", () => {
    assert.ok(layout.includes("maximumScale: 1"))
    assert.ok(layout.includes("userScalable: false"))
    assert.doesNotMatch(layout, /maximumScale: [2-9]/)
  })
})

describe("APK sem zoom — gestos e toque", () => {
  it("html/body só rolam, sem pinça nem double-tap zoom", () => {
    assert.match(globals, /html \{[^}]*touch-action: pan-x pan-y/)
    assert.match(globals, /body \{[^}]*touch-action: pan-x pan-y/)
    assert.doesNotMatch(globals, /touch-action:[^;]*pinch-zoom/)
  })

  it("sem flash de toque e sem bounce/pull-to-refresh", () => {
    assert.ok(globals.includes("-webkit-tap-highlight-color: transparent"))
    assert.ok(globals.includes("overscroll-behavior: none"))
  })

  it("slider continua arrastável na horizontal", () => {
    assert.match(globals, /input\[type="range"\] \{[^}]*touch-action: pan-y/)
  })
})

describe("APK sem zoom — manifest standalone", () => {
  it("app instalado abre em tela cheia", () => {
    assert.ok(manifest.includes('display: "standalone"'))
    assert.ok(layout.includes("appleWebApp"))
  })
})
