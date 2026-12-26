import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  CONCURSO_CATALOG,
  PRF_TEMPLATE,
  countTemplateTopics,
  getConcursoTemplate,
  isForeignLanguageChoice,
  resolveForeignLanguage,
  resolveTemplateDisciplines,
  resolveTemplateTopics,
  templateHasTopics,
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

describe("tópicos detalhados do modelo PRF 2021 (item 24.2.1 + retificação)", () => {
  const EXPECTED_COUNTS: Record<string, number> = {
    "Língua Portuguesa": 25,
    "Língua Estrangeira": 2,
    "Raciocínio Lógico-Matemático": 25,
    Informática: 13,
    Física: 9,
    "Ética e Cidadania": 14,
    Geopolítica: 10,
    "Legislação de Trânsito": 3,
    "Direito Administrativo": 41,
    "Direito Constitucional": 28,
    "Direito Penal": 29,
    "Direito Processual Penal": 19,
    "Legislação Especial": 12,
    "Direitos Humanos": 4,
  }

  it("contagem por disciplina bate com o edital (234 tópicos no total)", () => {
    for (const choice of ["Inglês", "Espanhol"] as const) {
      const resolved = resolveTemplateTopics(PRF_TEMPLATE, choice)
      assert.equal(resolved.length, 14)
      assert.deepEqual(
        Object.fromEntries(
          resolved.map((d) => [d.disciplineName, d.topics.length]),
        ),
        EXPECTED_COUNTS,
      )
      assert.equal(countTemplateTopics(PRF_TEMPLATE, choice), 234)
    }
  })

  it("fonte oficial citada: edital nº 1/2021 item 24.2.1 + retificação nº 2/2021", () => {
    assert.equal(templateHasTopics(PRF_TEMPLATE), true)
    assert.match(PRF_TEMPLATE.topicsSource?.label ?? "", /nº 1, de 18\/01\/2021/)
    assert.match(PRF_TEMPLATE.topicsSource?.label ?? "", /24\.2\.1/)
    assert.match(PRF_TEMPLATE.topicsSource?.label ?? "", /nº 2, de 26\/01\/2021/)
    assert.equal(
      PRF_TEMPLATE.topicsSource?.url,
      "https://cdn.cebraspe.org.br/concursos/PRF_21/arquivos/ED_2_PRF_2021_RETIFICACAO.PDF",
    )
  })

  it("ids determinísticos, únicos e sem História", () => {
    const resolved = resolveTemplateTopics(PRF_TEMPLATE, "Inglês")
    const ids = resolved.flatMap((d) => d.topics.map((topic) => topic.id))
    assert.equal(new Set(ids).size, ids.length)
    assert.ok(ids.every((id) => id.startsWith("prf-2021:")))
    assert.equal(
      resolved.some((d) => /hist[óo]ria/i.test(d.disciplineName)),
      false,
    )
  })

  it("Língua Estrangeira: só os 2 tópicos do idioma escolhido, nunca os 4", () => {
    const ingles = resolveTemplateTopics(PRF_TEMPLATE, "Inglês").find(
      (d) => d.disciplineName === "Língua Estrangeira",
    )
    const espanhol = resolveTemplateTopics(PRF_TEMPLATE, "Espanhol").find(
      (d) => d.disciplineName === "Língua Estrangeira",
    )
    assert.deepEqual(
      ingles?.topics.map((topic) => topic.title),
      [
        "1 Compreensão de texto escrito em língua inglesa.",
        "2 Itens gramaticais relevantes para a compreensão dos conteúdos semânticos.",
      ],
    )
    assert.match(espanhol?.topics[0]?.title ?? "", /língua espanhola/)
    // Ids por variante: trocar de idioma não reaproveita marcação do outro.
    assert.notEqual(ingles?.topics[0]?.id, espanhol?.topics[0]?.id)
  })

  it("Legislação de Trânsito traz a lista CONTRAN da retificação (item 3 inteiro)", () => {
    const transito = resolveTemplateTopics(PRF_TEMPLATE, "Inglês").find(
      (d) => d.disciplineName === "Legislação de Trânsito",
    )
    assert.equal(transito?.topics.length, 3)
    const contran = transito?.topics[2]?.title ?? ""
    for (const resolucao of [
      "04/1998",
      "92/1999, exceto os anexos",
      "210/2006",
      "227/2007, exceto os anexos",
      "432/2013",
      "552/2015, exceto os anexos",
      "561/2015, exceto as fichas",
      "667/2017, exceto os anexos",
      "735/2018, exceto os anexos",
      "789/2020, Anexo I",
      "810/2020",
    ]) {
      assert.ok(contran.includes(resolucao), `faltou ${resolucao}`)
    }
  })

  it("Direito Penal traz a redação da retificação (códigos 1 a 6.6)", () => {
    const penal = resolveTemplateTopics(PRF_TEMPLATE, "Inglês").find(
      (d) => d.disciplineName === "Direito Penal",
    )
    assert.deepEqual(
      penal?.topics.map((topic) => topic.code),
      [
        "1", "2", "2.1", "2.1.1", "2.1.2", "2.2", "2.2.1", "2.2.2", "2.2.3",
        "3", "3.1", "3.2", "3.3", "3.4", "3.5",
        "4", "4.1", "4.2",
        "5", "5.1", "5.2", "5.3",
        "6", "6.1", "6.2", "6.3", "6.4", "6.5", "6.6",
      ],
    )
  })
})
