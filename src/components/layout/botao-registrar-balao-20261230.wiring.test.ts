// Botão registrar só ícone em balão — 30/12/2026 (decisão do dono):
// sem texto visível "Registrar", círculo de 52px, rótulo no aria/title.
// O círculo de lápis ao lado é o bloco de notas, função separada.
// Vigia ligado pelo dono em 30/12/2026 para conferir esta leva.
// Disparo do vigia em 30/12/2026 08:45 (America/Sao_Paulo): mudança real datada deixada no lugar para rodar testes/tsc/lint/build desta leva.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const fab = readFileSync(
  "src/components/layout/floating-action-button.tsx",
  "utf8",
)

const registerButton = fab.slice(fab.indexOf('id="fab-register-study"'))

describe("botão registrar em balão", () => {
  it("círculo de 52px só com ícone, sem texto visível", () => {
    assert.ok(registerButton.includes("h-[52px] w-[52px]"))
    assert.ok(registerButton.includes("rounded-full"))
    assert.ok(registerButton.includes("<Plus"))
    assert.doesNotMatch(registerButton, />\s*Registrar\s*</)
  })

  it("rótulo acessível presente", () => {
    assert.ok(fab.includes('return "Registrar estudo"'))
    assert.ok(registerButton.includes("aria-label={registerStudyLabel}"))
    assert.ok(registerButton.includes("title={registerStudyLabel}"))
  })

  it("bloco de notas continua separado", () => {
    assert.ok(fab.includes('id="fab-sticky-note"'))
    assert.ok(fab.includes("SquarePen"))
  })
})
