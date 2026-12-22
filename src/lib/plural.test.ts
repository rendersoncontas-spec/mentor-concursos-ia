import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { pluralize, pluralWord } from "./plural"

describe("pluralize — contagem + substantivo em português", () => {
  it("singular com 1 (o bug: '1 questões', '1 dias', '1 sessões')", () => {
    assert.equal(pluralize(1, "questão", "questões"), "1 questão")
    assert.equal(pluralize(1, "dia", "dias"), "1 dia")
    assert.equal(pluralize(1, "sessão", "sessões"), "1 sessão")
    assert.equal(pluralize(1, "revisão", "revisões"), "1 revisão")
    assert.equal(pluralize(1, "tópico", "tópicos"), "1 tópico")
    assert.equal(pluralize(1, "disciplina", "disciplinas"), "1 disciplina")
    assert.equal(pluralize(1, "minuto", "minutos"), "1 minuto")
    assert.equal(pluralize(1, "hora", "horas"), "1 hora")
  })

  it("plural com 0 e com 2+", () => {
    assert.equal(pluralize(0, "questão", "questões"), "0 questões")
    assert.equal(pluralize(2, "dia", "dias"), "2 dias")
    assert.equal(pluralize(450, "sessão", "sessões"), "450 sessões")
  })
})

describe("pluralWord — só o substantivo", () => {
  it("concorda com a contagem", () => {
    assert.equal(pluralWord(1, "item arquivado", "itens arquivados"), "item arquivado")
    assert.equal(pluralWord(3, "item arquivado", "itens arquivados"), "itens arquivados")
    assert.equal(pluralWord(0, "matéria", "matérias"), "matérias")
  })
})
