import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  customEditalTopicsVersion,
  isCustomEditalVersionCurrent,
} from "./edital-topics"

/**
 * Fase 2C (item 4) — customEdital com versão da tela + importação com
 * cota/autoria em tópicos/subtópicos globais.
 */
describe("versão da tela do customEdital (fase 2C item 4)", () => {
  const t1 = { id: "t1", title: "Constitucional I", link: "https://a" }
  const t2 = { id: "t2", title: "Constitucional II", link: null }
  const lista = [t1, t2]

  it("lista velha de aba aberta é detectada (adição, remoção, renomear, reordenar)", () => {
    const versaoDaTela = customEditalTopicsVersion(lista, "full")
    assert.equal(isCustomEditalVersionCurrent(lista, versaoDaTela), true)
    // Outra aba adicionou um tópico depois que esta abriu.
    assert.equal(
      isCustomEditalVersionCurrent(
        [...lista, { id: "t3", title: "Novo", link: null }],
        versaoDaTela,
      ),
      false,
    )
    assert.equal(isCustomEditalVersionCurrent(lista.slice(1), versaoDaTela), false)
    assert.equal(
      isCustomEditalVersionCurrent(
        [{ ...t1, title: "Renomeado" }, t2],
        versaoDaTela,
      ),
      false,
    )
    assert.equal(isCustomEditalVersionCurrent([t2, t1], versaoDaTela), false)
  })

  it("escopo full detecta mudança só de link; escopo titles (modal) não bloqueia por link", () => {
    const comLinkNovo = [{ ...t1, link: "https://b" }, t2]
    assert.equal(
      isCustomEditalVersionCurrent(comLinkNovo, customEditalTopicsVersion(lista, "full")),
      false,
    )
    // O modal não conhece nem regrava link: a versão dele continua atual
    // e o merge preserva o link gravado.
    assert.equal(
      isCustomEditalVersionCurrent(comLinkNovo, customEditalTopicsVersion(lista, "titles")),
      true,
    )
    // Prefixos distintos: versão de um escopo nunca casa com o outro.
    assert.notEqual(
      customEditalTopicsVersion(lista, "full"),
      customEditalTopicsVersion(lista, "titles"),
    )
  })

  it("versão ausente ou malformada nunca é considerada atual", () => {
    assert.equal(isCustomEditalVersionCurrent(lista, undefined), false)
    assert.equal(isCustomEditalVersionCurrent(lista, null), false)
    assert.equal(isCustomEditalVersionCurrent(lista, ""), false)
    assert.equal(isCustomEditalVersionCurrent(lista, "v1f:lixo"), false)
    assert.equal(
      isCustomEditalVersionCurrent([], customEditalTopicsVersion([], "full")),
      true,
    )
  })

  it("wiring: as duas actions conferem a versão e as duas telas a mandam", () => {
    const action = readFileSync("src/application/edital/edital.action.ts", "utf8")
    const checks = action.match(/isCustomEditalVersionCurrent\(currentList, expectedVersion\)/g) ?? []
    assert.equal(checks.length, 2, "saveCustomTopics + saveDisciplineTopics")
    assert.match(action, /version: outcome\.result/)

    const accordion = readFileSync(
      "src/features/edital/components/edital-accordion.tsx",
      "utf8",
    )
    assert.match(accordion, /topicVersionsRef/)
    assert.match(accordion, /customEditalTopicsVersion\(disc\.topics, "full"\)/)
    assert.match(accordion, /saveTopicsWithVersion\(discId/)

    const modal = readFileSync(
      "src/features/disciplines/components/edit-discipline-modal.tsx",
      "utf8",
    )
    assert.match(modal, /topicsVersionRef\.current/)
    assert.match(modal, /customEditalTopicsVersion\([\s\S]*?"titles"\)/)
  })

  it("wiring: importação passa cota/autoria também para tópicos e subtópicos", () => {
    const persist = readFileSync("src/features/edital-importer/lib/persist.ts", "utf8")
    assert.match(persist, /ensureTopic\(supabase, disciplineId, title, knownTopics, ctx\)/)
    assert.match(persist, /ensureSubTopic\(supabase, topicId, subTitle, knownSubtopics, ctx\)/)
    // created_by nos três inserts globais + erro de cota do trigger traduzido.
    assert.match(persist, /created_by: ctx\.authorId/)
    assert.match(persist, /throwIfCatalogQuotaExceeded\(insertError, "topic"\)/)
    assert.match(persist, /throwIfCatalogQuotaExceeded\(insertError, "subtopic"\)/)
    assert.match(persist, /catalog_quota_exceeded/)
  })
})
