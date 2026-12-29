import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  buildUrlWithFilters,
  urlFilterDate,
  urlFilterPositiveInt,
  urlFilterValue,
  urlFilterValueOrNull,
} from "./url-filters"

/**
 * Filtros na URL (28/12/2026): parâmetro ausente mantém o comportamento
 * de sempre, valor inválido cai no padrão e parâmetro de outra tela não
 * é apagado ao escrever o filtro.
 */
describe("filtros na URL", () => {
  it("sem parâmetro, vale o padrão da tela (link antigo abre igual)", () => {
    const params = new URLSearchParams("")
    assert.equal(urlFilterValue(params, "periodo", "90"), "90")
    assert.equal(urlFilterValueOrNull(params, "concurso"), null)
    assert.equal(urlFilterPositiveInt(params, "dias"), null)
    assert.equal(urlFilterDate(params, "inicio"), "")
  })

  it("valor válido é lido como está, com espaços aparados", () => {
    const params = new URLSearchParams("periodo=30&concurso=%20Receita%20Federal%20")
    assert.equal(urlFilterValue(params, "periodo", "90", ["7", "30", "90"]), "30")
    assert.equal(urlFilterValueOrNull(params, "concurso"), "Receita Federal")
  })

  it("valor fora da lista válida cai no padrão, nunca filtra pelo inexistente", () => {
    const params = new URLSearchParams("periodo=banana&ordem=zzz")
    assert.equal(urlFilterValue(params, "periodo", "90", ["7", "30", "90"]), "90")
    assert.equal(urlFilterValueOrNull(params, "ordem", ["nome", "tempo"]), null)
  })

  it("dias só aceita inteiro positivo da lista da tela", () => {
    assert.equal(urlFilterPositiveInt(new URLSearchParams("dias=30"), "dias", [7, 30, 90]), 30)
    assert.equal(urlFilterPositiveInt(new URLSearchParams("dias=45"), "dias", [7, 30, 90]), null)
    assert.equal(urlFilterPositiveInt(new URLSearchParams("dias=-7"), "dias"), null)
    assert.equal(urlFilterPositiveInt(new URLSearchParams("dias=7.5"), "dias"), null)
    assert.equal(urlFilterPositiveInt(new URLSearchParams("dias=0"), "dias"), null)
  })

  it("data só aceita AAAA-MM-DD real", () => {
    assert.equal(urlFilterDate(new URLSearchParams("inicio=2026-12-01"), "inicio"), "2026-12-01")
    assert.equal(urlFilterDate(new URLSearchParams("inicio=2026-02-31"), "inicio"), "")
    assert.equal(urlFilterDate(new URLSearchParams("inicio=01/12/2026"), "inicio"), "")
    assert.equal(urlFilterDate(new URLSearchParams("inicio=2026-13-01"), "inicio"), "")
  })

  it("escrever preserva parâmetro de outra tela e remove filtro no padrão", () => {
    // `name` é de Disciplinas, `import` é do Histórico: não são filtros
    // desta escrita e não podem sumir.
    assert.equal(
      buildUrlWithFilters("/disciplines", "?name=Direito+Penal&ordem=nome", {
        ordem: null,
        busca: "penal",
      }),
      "/disciplines?name=Direito+Penal&busca=penal",
    )
    assert.equal(buildUrlWithFilters("/simulados", "", { dias: "30" }), "/simulados?dias=30")
    assert.equal(buildUrlWithFilters("/simulados", "?dias=30", { dias: "" }), "/simulados")
    assert.equal(
      buildUrlWithFilters("/estatisticas", "?periodo=30", { periodo: "365" }, "#grafico"),
      "/estatisticas?periodo=365#grafico",
    )
  })
})
