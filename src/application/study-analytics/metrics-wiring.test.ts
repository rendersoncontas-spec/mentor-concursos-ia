import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

/**
 * A1 — trava de fiação: Dashboard, Disciplinas, Histórico, Estatísticas e
 * Mentor consomem a fonte única (`metrics.ts`), sem fórmula própria de
 * acurácia/tempo e sem percentual fabricado sem base.
 */
function read(path: string): string {
  return readFileSync(path, "utf-8")
}

describe("metrics wiring (A1)", () => {
  it("Dashboard soma attempts + metadata pela conta única, sem só-concluídas", () => {
    const source = read("src/application/dashboard/dashboard.service.ts")
    assert.match(source, /combineQuestionTotals/)
    assert.match(source, /sumSessionMinutes/)
    assert.doesNotMatch(source, /h\.discipline_id === discId && h\.completed/)
    assert.doesNotMatch(source, /accuracyPercentage: 0/)
    assert.doesNotMatch(source, /editalProgress: 0/)
  })

  it("Disciplinas canonicaliza alias e funde cartões da mesma identidade", () => {
    const source = read("src/application/disciplines/disciplines.service.ts")
    assert.match(source, /loadDisciplineIdentity/)
    assert.match(source, /groupByCanonicalDiscipline/)
    assert.match(source, /combineQuestionTotals/)
  })

  it("detalhe da disciplina usa a mesma soma do cartão (attempts + metadata)", () => {
    const source = read("src/application/disciplines/discipline-actions.ts")
    assert.match(source, /combineQuestionTotals/)
    assert.match(source, /canonicalIdOf/)
  })

  it("Histórico usa a conta única e tempo só por duration_minutes", () => {
    const view = read("src/features/history/components/history-view.tsx")
    assert.match(view, /combineQuestionTotals/)
    assert.match(view, /sumSessionMinutes/)
    assert.doesNotMatch(view, /imported_seconds.*return|return imported/)
    const payload = read("src/application/study-history/history-list-payload.ts")
    assert.match(payload, /canonicalIdOf/)
  })

  it("motor de Estatísticas importa clamp/tempo/acurácia da fonte única", () => {
    const engine = read("src/application/study-analytics/engine/stats-engine.ts")
    assert.match(engine, /from "\.\.\/metrics"/)
    assert.doesNotMatch(engine, /duration_minutes"\] \?\? raw\["active_minutes"\]/)
    assert.doesNotMatch(engine, /\(t\.correct \/ t\.questions\) \* 100/)
  })

  it("Mentor mostra \"—\" sem base, sem fabricar 0%", () => {
    const insights = read("src/application/mentor/mentor-insights.ts")
    assert.match(insights, /formatPercentOrDash/)
    assert.doesNotMatch(insights, /pct\(ed\.percentage \?\? 0\)/)
    assert.doesNotMatch(insights, /pct\(cy\.roundProgressPct \?\? 0\)/)
  })

  it("Estatísticas: participação no tempo e aderência sem base são \"—\", nunca 0%/NaN% (A1 fechamento)", () => {
    // Fase 4D: view dividida (sections/format); a trava lê o conjunto.
    const view = [
      "statistics-center-view.tsx",
      "statistics-center-sections.tsx",
      "statistics-center-format.ts",
    ]
      .map((f) => read(`src/features/statistics/components/${f}`))
      .join("\n")
    assert.match(view, /import \{ formatPercentOrDash, percentOf \} from "@\/application\/study-analytics\/metrics"/)
    // Total de minutos 0 = sem base: percentOf devolve null e o texto é "—".
    assert.match(view, /const shareLabel = formatPercentOrDash\(percentOf\(d\.minutes, totalMinutes\)\)/)
    assert.doesNotMatch(view, /Math\.round\(d\.shareOfTotalMinutes\)/)
    // Aderência null/NaN passa pela fonte única nos dois pontos da view.
    assert.doesNotMatch(view, /Math\.round\(planning\.adherencePct\)%/)
    assert.match(view, /formatPercentOrDash\(\s*planning\.adherencePct === null \? null : Math\.round\(planning\.adherencePct\),\s*\)/)
  })

  it("percentual sem base é null nos tipos do Dashboard e de Disciplinas", () => {
    const types = read("src/domain/dashboard/dashboard.types.ts")
    assert.match(types, /accuracyPercentage: number \| null/)
    assert.match(types, /editalProgress\?: number \| null/)
    const disciplines = read("src/application/disciplines/disciplines.service.ts")
    assert.match(disciplines, /accuracyPercentage: number \| null/)
  })
})
