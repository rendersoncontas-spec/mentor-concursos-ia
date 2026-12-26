// Frase motivacional inteira (25/12/2026): print do Renderson no PC
// mostrava a frase cortada com reticencias (line-clamp-1 no desktop,
// line-clamp-2 no celular) e "Ola, renderson" cru; no Foco de hoje,
// a dificuldade aparecia como enum cru "MEDIA", sem acento. Verificação: vigia.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { difficultyLabel } from "../../../domain/study-cycle/study-cycle.types"
import { formatDisplayName } from "../../../lib/display-name"

const layout = readFileSync(
  "src/features/dashboard/components/dashboard-layout.tsx",
  "utf8",
)
const widget = readFileSync(
  "src/features/study-cycle/components/intelligent-cycle-widget.tsx",
  "utf8",
)

describe("dashboard — frase inteira, nome padronizado, Média com acento", () => {
  it("frase do dia sem line-clamp nem truncate, quebrando linha", () => {
    assert.doesNotMatch(layout, /className="[^"]*line-clamp/)
    const phrase = layout.slice(layout.indexOf("msg.text") - 400, layout.indexOf("msg.text"))
    assert.doesNotMatch(phrase, /truncate/)
    assert.match(layout, /leading-tight text-pretty break-words/)
  })

  it("saudação usa a fonte única de nome padronizado", () => {
    assert.match(layout, /formatDisplayName\(snapshot\?\.user\?\.name\)/)
    assert.equal(formatDisplayName("renderson"), "Renderson")
  })

  it("dificuldade do Foco de hoje exibida com acento, nunca enum cru", () => {
    assert.equal(difficultyLabel("MEDIA"), "Média")
    assert.equal(difficultyLabel("FACIL"), "Fácil")
    assert.equal(difficultyLabel("DIFICIL"), "Difícil")
    assert.match(widget, /difficultyLabel\(currentItem\.difficulty\)/)
    assert.doesNotMatch(widget, /\{currentItem\.difficulty\}/)
  })
})
