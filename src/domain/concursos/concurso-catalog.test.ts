import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  CONCURSO_CATALOG,
  PRF_TEMPLATE,
  getConcursoTemplate,
  isForeignLanguageChoice,
  resolveForeignLanguage,
  resolveTemplateDisciplines,
} from "./concurso-catalog"

const PRF_DISCIPLINES = [
  "Língua Portuguesa",
  "Língua Estrangeira",
  "Raciocínio Lógico-Matemático",
  "Informática",
  "Física",
  "Ética e Cidadania",
  "Geopolítica",
  "Legislação de Trânsito",
  "Direito Administrativo",
  "Direito Constitucional",
  "Direito Penal",
  "Direito Processual Penal",
  "Legislação Especial",
  "Direitos Humanos",
]

describe("concurso-catalog (P4: catálogo PRF)", () => {
  it("catálogo contém a PRF com exatamente as 14 disciplinas do edital de 2021", () => {
    assert.equal(CONCURSO_CATALOG.length, 1)
    assert.equal(getConcursoTemplate("prf-2021"), PRF_TEMPLATE)
    assert.deepEqual([...PRF_TEMPLATE.disciplines], PRF_DISCIPLINES)
    assert.equal(PRF_TEMPLATE.disciplines.length, 14)
    assert.equal(new Set(PRF_TEMPLATE.disciplines).size, 14)
  })

  it("História não entra (não é matéria da PRF)", () => {
    assert.equal(
      PRF_TEMPLATE.disciplines.some((name) => /hist[óo]ria/i.test(name)),
      false,
    )
  })

  it("Língua Estrangeira é uma disciplina só, com escolha Inglês/Espanhol", () => {
    const ingles = resolveTemplateDisciplines(PRF_TEMPLATE, "Inglês")
    const espanhol = resolveTemplateDisciplines(PRF_TEMPLATE, "Espanhol")
    assert.equal(ingles.length, 14)
    assert.equal(espanhol.length, 14)
    assert.deepEqual(
      ingles.map((d) => d.name),
      PRF_DISCIPLINES,
    )
    assert.equal(ingles[1]?.displayName, "Língua Estrangeira (Inglês)")
    assert.equal(espanhol[1]?.displayName, "Língua Estrangeira (Espanhol)")
    // A disciplina global é a mesma nas duas escolhas: trocar de idioma
    // não cria uma segunda matéria nem muda a contagem.
    assert.equal(ingles[1]?.name, espanhol[1]?.name)
  })

  it("sem escolha (ou escolha inválida) vale o padrão Inglês", () => {
    assert.equal(resolveForeignLanguage(PRF_TEMPLATE, undefined), "Inglês")
    assert.equal(resolveForeignLanguage(PRF_TEMPLATE, "Francês"), "Inglês")
    assert.equal(
      resolveTemplateDisciplines(PRF_TEMPLATE)[1]?.displayName,
      "Língua Estrangeira (Inglês)",
    )
  })

  it("template desconhecido não resolve (servidor recusa, sem inventar)", () => {
    assert.equal(getConcursoTemplate("receita-federal"), null)
    assert.equal(getConcursoTemplate(""), null)
    assert.equal(getConcursoTemplate(null), null)
    assert.equal(getConcursoTemplate(undefined), null)
  })

  it("isForeignLanguageChoice só aceita Inglês/Espanhol", () => {
    assert.equal(isForeignLanguageChoice("Inglês"), true)
    assert.equal(isForeignLanguageChoice("Espanhol"), true)
    assert.equal(isForeignLanguageChoice("ingles"), false)
    assert.equal(isForeignLanguageChoice(null), false)
  })
})
