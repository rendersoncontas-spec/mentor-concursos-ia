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

  it("A2 criação: alias conhecido não coexiste com a canônica no mesmo concurso", () => {
    // Canônica vinculada; criar pelo nome do alias é duplicada antes de
    // qualquer escrita (nome conhecido da identidade).
    const existing = [
      row({
        disciplineId: "rl-e-m",
        globalName: "Raciocínio Lógico e Matemático",
        aliasNames: ["Raciocínio Lógico e Matemático", "Raciocínio Lógico-Matemático"],
      }),
    ]
    assert.equal(
      findDuplicateForCreate({
        name: "raciocinio logico-matematico",
        activeTargetId: "alvo-1",
        existing,
      })?.disciplineId,
      "rl-e-m",
    )
    // Alias vinculado; criar a canônica (outra linha, mesma identidade)
    // também é duplicada, mesmo com nomes diferentes.
    const aliasLinked = [
      row({
        disciplineId: "rl-m",
        globalName: "Raciocínio Lógico-Matemático",
        canonicalDisciplineId: "rl-e-m",
      }),
    ]
    assert.equal(
      findDuplicateForCreate({
        name: "Raciocínio Lógico e Matemático",
        disciplineId: "rl-e-m",
        activeTargetId: "alvo-1",
        existing: aliasLinked,
      })?.disciplineId,
      "rl-m",
    )
    // E o contrário: canônica vinculada, linha resolvida é o alias.
    assert.equal(
      findDuplicateForCreate({
        name: "Raciocínio Lógico-Matemático",
        disciplineId: "rl-m",
        canonicalDisciplineId: "rl-e-m",
        activeTargetId: "alvo-1",
        existing: [row({ disciplineId: "rl-e-m", globalName: "Raciocínio Lógico e Matemático" })],
      })?.disciplineId,
      "rl-e-m",
    )
    // Alias em OUTRO concurso não bloqueia este.
    assert.equal(
      findDuplicateForCreate({
        name: "Raciocínio Lógico e Matemático",
        disciplineId: "rl-e-m",
        activeTargetId: "alvo-1",
        existing: [
          row({
            disciplineId: "rl-m",
            globalName: "Raciocínio Lógico-Matemático",
            canonicalDisciplineId: "rl-e-m",
            targetId: "alvo-2",
          }),
        ],
      }),
      null,
    )
  })

  it("A2 criação: nome global de disciplina renomeada (custom_name) é duplicada", () => {
    const existing = [row({ globalName: "Português", customName: "Língua Portuguesa" })]
    assert.equal(
      findDuplicateForCreate({ name: "portugues", activeTargetId: "alvo-1", existing })
        ?.disciplineId,
      "disc-1",
    )
  })

  it("A2 edição escopada: colisão só conta no concurso do vínculo renomeado", () => {
    const existing = [
      row({ disciplineId: "disc-1", globalName: "Língua Estrangeira", targetId: "prf" }),
      row({ disciplineId: "disc-1", globalName: "Língua Estrangeira", targetId: "receita" }),
      row({ disciplineId: "disc-2", globalName: "Inglês", targetId: "receita" }),
    ]
    // Renomear na PRF para "Inglês": existe só na Receita → permitido.
    assert.equal(
      findDuplicateForRename({
        newName: "Inglês",
        disciplineId: "disc-1",
        targetId: "prf",
        existing,
      }),
      null,
    )
    // Renomear na Receita para "Inglês": colide neste concurso → bloqueado.
    assert.equal(
      findDuplicateForRename({
        newName: "ingles",
        disciplineId: "disc-1",
        targetId: "receita",
        existing,
      })?.disciplineId,
      "disc-2",
    )
  })

  it("A2 edição: renomear para nome de alias/global de outra identidade é bloqueado", () => {
    const existing = [
      row({ disciplineId: "disc-1", globalName: "Português" }),
      row({
        disciplineId: "rl-e-m",
        globalName: "Raciocínio Lógico e Matemático",
        customName: "RLM",
        aliasNames: ["Raciocínio Lógico e Matemático", "Raciocínio Lógico-Matemático"],
      }),
    ]
    for (const newName of ["Raciocínio Lógico-Matemático", "raciocinio logico e matematico", "RLM"]) {
      assert.equal(
        findDuplicateForRename({ newName, disciplineId: "disc-1", targetId: "alvo-1", existing })
          ?.disciplineId,
        "rl-e-m",
        newName,
      )
    }
  })
})
