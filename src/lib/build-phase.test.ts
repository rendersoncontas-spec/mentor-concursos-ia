import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { isProductionBuildPhase, shouldLogRuntimeWarning } from "./build-phase"

const protectedLayout = readFileSync("src/app/(protected)/layout.tsx", "utf8")

describe("log limpo no build", () => {
  it("silencia aviso só na fase de build de produção", () => {
    assert.equal(isProductionBuildPhase({ NEXT_PHASE: "phase-production-build" }), true)
    assert.equal(
      shouldLogRuntimeWarning({ NEXT_PHASE: "phase-production-build" }),
      false,
    )
  })

  it("em runtime real o aviso continua", () => {
    assert.equal(shouldLogRuntimeWarning({}), true)
    assert.equal(
      shouldLogRuntimeWarning({ NEXT_PHASE: "phase-development-server" }),
      true,
    )
    assert.equal(
      shouldLogRuntimeWarning({ NEXT_PHASE: "phase-production-server" }),
      true,
    )
  })

  it("ProtectedLayout só avisa fora do build e mantém o redirect", () => {
    assert.match(protectedLayout, /shouldLogRuntimeWarning\(process\.env\)/)
    assert.match(protectedLayout, /redirect\("\/login"\)/)
  })
})
