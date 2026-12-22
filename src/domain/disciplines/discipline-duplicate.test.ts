import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  findDuplicateForCreate,
  findDuplicateForRename,
  type ExistingUserDiscipline,
} from "./discipline-duplicate"

const row = (partial: Partial<ExistingUserDiscipline>): ExistingUserDiscipline => ({
  disciplineId: "disc-1",
  targetId: "alvo-1",
  globalName: "Direito Penal",
  customName: null,
  ...partial,
})

describe("discipline-duplicate (P2-10: disciplina duplicada)", () => {
  it("criação: mesmo nome com caixa/acento/espaço/hífen diferentes é duplicada", () => {
    const existing = [row({ globalName: "Raciocínio Lógico" })]
    for (const name of ["Raciocínio Lógico", "raciocinio logico", "  RACIOCÍNIO   LÓGICO ", "Raciocínio-Lógico"]) {
      const found = findDuplicateForCreate({ name, activeTargetId: "alvo-1", existing })
      assert.equal(found?.disciplineId, "disc-1", name)
    }
  })

  it("criação: nome diferente no mesmo concurso não é duplicada", () => {
    const found = findDuplicateForCreate({
      name: "Direito Civil",
      activeTargetId: "alvo-1",
      existing: [row({})],
    })
    assert.equal(found, null)
  })

  it("criação: mesmo nome em OUTRO concurso não bloqueia o concurso ativo", () => {
    const found = findDuplicateForCreate({
      name: "Direito Penal",
      activeTargetId: "alvo-1",
      existing: [row({ targetId: "alvo-2" }), row({ disciplineId: "disc-2", targetId: null })],
    })
    assert.equal(found, null)
  })

  it("criação: sem concurso ativo, o conjunto do usuário inteiro conta", () => {
    const found = findDuplicateForCreate({
      name: "direito penal",
      activeTargetId: null,
      existing: [row({ targetId: "alvo-2" })],
    })
    assert.equal(found?.disciplineId, "disc-1")
  })

  it("criação: nome personalizado (custom_name) é o nome que não pode repetir", () => {
    const existing = [row({ globalName: "Português", customName: "Língua Portuguesa" })]
    assert.equal(
      findDuplicateForCreate({ name: "lingua portuguesa", activeTargetId: "alvo-1", existing })
        ?.disciplineId,
      "disc-1",
    )
    // Pelo nome global, o bloqueio vem do mesmo discipline_id resolvido.
    assert.equal(
      findDuplicateForCreate({
        name: "Português",
        disciplineId: "disc-1",
        activeTargetId: "alvo-1",
        existing,
      })?.disciplineId,
      "disc-1",
    )
  })

  it("edição: renomear para nome de outra disciplina do mesmo concurso é bloqueado", () => {
    const existing = [
      row({ disciplineId: "disc-1", globalName: "Português" }),
      row({ disciplineId: "disc-2", globalName: "Matemática" }),
    ]
    const found = findDuplicateForRename({
      newName: " matematica ",
      disciplineId: "disc-1",
      existing,
    })
    assert.equal(found?.disciplineId, "disc-2")
  })

  it("edição: renomear a própria disciplina (caixa/acento) é permitido", () => {
    const existing = [row({ disciplineId: "disc-1", globalName: "Português" })]
    assert.equal(
      findDuplicateForRename({ newName: "PORTUGUES", disciplineId: "disc-1", existing }),
      null,
    )
  })

  it("edição: nome igual só em outro concurso não bloqueia", () => {
    const existing = [
      row({ disciplineId: "disc-1", globalName: "Português", targetId: "alvo-1" }),
      row({ disciplineId: "disc-2", globalName: "Matemática", targetId: "alvo-2" }),
    ]
    assert.equal(
      findDuplicateForRename({ newName: "Matemática", disciplineId: "disc-1", existing }),
      null,
    )
  })
})
