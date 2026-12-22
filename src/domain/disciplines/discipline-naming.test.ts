import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  isDisciplineLinkInScope,
  pickScopedCustomName,
  resolveScopedDisciplineDisplayName,
} from "./discipline-naming"

// A2 — nome exibido é do vínculo daquele concurso; legado sem target_id
// só vale sem concurso ativo (nunca mostra nome de outro concurso).

describe("discipline-naming (A2: custom_name escopado ao concurso)", () => {
  it("rename num concurso não vaza para o outro", () => {
    const links = [
      { targetId: "prf", customName: "Inglês" },
      { targetId: "receita", customName: "Espanhol" },
    ]
    assert.equal(
      resolveScopedDisciplineDisplayName({
        globalName: "Língua Estrangeira",
        links,
        activeTargetId: "prf",
      }),
      "Inglês",
    )
    assert.equal(
      resolveScopedDisciplineDisplayName({
        globalName: "Língua Estrangeira",
        links,
        activeTargetId: "receita",
      }),
      "Espanhol",
    )
    assert.equal(
      resolveScopedDisciplineDisplayName({
        globalName: "Língua Estrangeira",
        links,
        activeTargetId: "outro-concurso",
      }),
      "Língua Estrangeira",
      "concurso sem vínculo próprio mostra o nome global",
    )
  })

  it("legado sem target_id é ignorado com concurso ativo e vale sem concurso ativo", () => {
    const links = [{ targetId: null, customName: "Nome antigo sem escopo" }]
    assert.equal(pickScopedCustomName(links, "prf"), null)
    assert.equal(
      resolveScopedDisciplineDisplayName({
        globalName: "Direito Penal",
        links,
        activeTargetId: "prf",
      }),
      "Direito Penal",
    )
    assert.equal(pickScopedCustomName(links, null), "Nome antigo sem escopo")
  })

  it("sem concurso ativo, custom_name de concurso específico não aparece", () => {
    assert.equal(pickScopedCustomName([{ targetId: "prf", customName: "Inglês" }], null), null)
    assert.equal(isDisciplineLinkInScope("prf", null), false)
    assert.equal(isDisciplineLinkInScope(null, null), true)
    assert.equal(isDisciplineLinkInScope(undefined, "prf"), false)
  })

  it("custom_name vazio do escopo volta ao global, sem pegar o de outro concurso", () => {
    const links = [
      { targetId: "prf", customName: "   " },
      { targetId: "receita", customName: "Espanhol" },
    ]
    assert.equal(
      resolveScopedDisciplineDisplayName({
        globalName: "Língua Estrangeira",
        links,
        activeTargetId: "prf",
      }),
      "Língua Estrangeira",
    )
  })
})
