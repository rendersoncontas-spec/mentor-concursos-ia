import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { DASHBOARD_GRID_CLASS, widgetSpanClass } from "./dashboard-grid"

describe("grade do dashboard com largura real", () => {
  it("grade única: 1 coluna até lg, 2 em lg, 3 em xl, sem dense", () => {
    assert.match(DASHBOARD_GRID_CLASS, /grid-cols-1/)
    assert.match(DASHBOARD_GRID_CLASS, /lg:grid-cols-2/)
    assert.match(DASHBOARD_GRID_CLASS, /xl:grid-cols-3/)
    assert.match(DASHBOARD_GRID_CLASS, /items-stretch/)
    // Dense preencheria buraco dessincronizando ordem visual x DOM.
    assert.doesNotMatch(DASHBOARD_GRID_CLASS, /dense/)
    // Home compacta (22/12/2026): gap entre widgets <= 10px.
    assert.match(DASHBOARD_GRID_CLASS, /gap-(?:2|2\.5)(?:\s|$)/)
  })

  it("P ocupa 1 coluna em lg e xl", () => {
    assert.equal(widgetSpanClass(1), "lg:col-span-1 xl:col-span-1")
  })

  it("M ocupa 2 colunas em lg e xl", () => {
    assert.equal(widgetSpanClass(2), "lg:col-span-2 xl:col-span-2")
  })

  it("G ocupa a linha toda: 2 em lg, 3 em xl", () => {
    assert.equal(widgetSpanClass(3), "lg:col-span-2 xl:col-span-3")
  })

  it("col_span salvo fora de 1-3 cai para P sem quebrar a grade", () => {
    assert.equal(widgetSpanClass(0), widgetSpanClass(1))
    assert.equal(widgetSpanClass(4), widgetSpanClass(1))
    assert.equal(widgetSpanClass(Number.NaN), widgetSpanClass(1))
  })
})
