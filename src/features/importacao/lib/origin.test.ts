import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { OriginSource } from "@/domain/study-history/study-history.types"
import { normalizeOrigin, ORIGIN_OPTIONS, originDisplayName } from "./origin"

// Slug/nome da plataforma anterior, montado sem escrever a marca no teste.
const LEGACY_SLUG = ["estu", "dei"].join("") as OriginSource
const LEGACY_NAME = ["Estu", "dei"].join("")

describe("normalizeOrigin", () => {
  it("Aprovado vira slug aprovado com nome canônico", () => {
    assert.deepEqual(normalizeOrigin("aprovado", ""), { source: "aprovado", sourceName: "Aprovado" })
  })

  it("slug legado gravado vira outra / Plataforma anterior", () => {
    assert.deepEqual(normalizeOrigin(LEGACY_SLUG, ""), {
      source: "outra",
      sourceName: "Plataforma anterior",
    })
  })

  it("outra com o nome da plataforma anterior vira rótulo genérico", () => {
    for (const name of [LEGACY_NAME, `Tô ${LEGACY_NAME}`, `${LEGACY_NAME}.com.br`]) {
      assert.deepEqual(normalizeOrigin("outra", name), {
        source: "outra",
        sourceName: "Plataforma anterior",
      })
    }
  })

  it("opções oferecidas não incluem a plataforma anterior", () => {
    assert.deepEqual(
      ORIGIN_OPTIONS.map((option) => option.value),
      ["aprovado", "outra"],
    )
  })

  it("outra com nome vazio retorna null", () => {
    assert.equal(normalizeOrigin("outra", "   "), null)
  })

  it("outra reconhece plataforma conhecida (Gran)", () => {
    assert.deepEqual(normalizeOrigin("outra", "Gran"), { source: "gran", sourceName: "Gran" })
  })

  it("outra reconhece plataforma conhecida ignorando acentos e caixa", () => {
    assert.deepEqual(normalizeOrigin("outra", "tEc CóNcUrSos"), {
      source: "tec",
      sourceName: "TEC Concursos",
    })
  })

  it("outra com plataforma desconhecida mantém nome informado", () => {
    assert.deepEqual(normalizeOrigin("outra", "Estratégia"), {
      source: "outra",
      sourceName: "Estratégia",
    })
  })
})

describe("originDisplayName", () => {
  it("usa sourceName quando presente", () => {
    assert.equal(originDisplayName("outra", "Estratégia"), "Estratégia")
  })

  it("usa fallback por slug", () => {
    assert.equal(originDisplayName("aprovado", null), "Aprovado")
    assert.equal(originDisplayName("tec", null), "TEC Concursos")
  })

  it("registro antigo da plataforma anterior exibe rótulo genérico", () => {
    assert.equal(originDisplayName(LEGACY_SLUG, LEGACY_NAME), "Plataforma anterior")
    assert.equal(originDisplayName(LEGACY_SLUG, null), "Plataforma anterior")
    assert.equal(originDisplayName("outra", LEGACY_NAME), "Plataforma anterior")
  })
})
