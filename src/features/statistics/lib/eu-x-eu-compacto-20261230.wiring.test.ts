// Eu × Eu compacto — 30/12/2026 (decisão do dono, com print: "visao
// muito ruim": tabela cortada à direita, coluna "Ques" truncada,
// descrição quebrando em várias linhas, linhas altas e rolagem
// horizontal visível). Trava os tokens do layout novo: grade responsiva
// sem largura mínima nem overflow-x, comparação curta numa linha com a
// explicação longa no title, colunas completas, delta curto numa linha,
// linhas baixas em tabular-nums e celular em grade de 4 métricas.
// Nenhum cálculo muda — só apresentação. Sem harness de renderização,
// a garantia é estrutural (o rótulo curto tem teste de comportamento em
// statistics-trend-labels.test.ts).

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const sections = read(
  "src/features/statistics/components/statistics-center-sections.tsx",
)
const charts = read("src/features/statistics/components/statistics-charts.tsx")
const format = read(
  "src/features/statistics/components/statistics-center-format.ts",
)

const eu = sections.slice(
  sections.indexOf("// ─── Eu × Eu"),
  sections.indexOf("// ─── Horários"),
)
const badge = charts.slice(charts.indexOf("export function DeltaBadge"))

const GRID = "lg:grid-cols-[minmax(0,1.5fr)_repeat(7,minmax(0,1fr))]"

describe("Eu × Eu compacto (30/12/2026)", () => {
  it("sem tabela larga, sem rolagem horizontal, sem corte à direita", () => {
    assert.ok(eu.includes(GRID))
    assert.doesNotMatch(eu, /min-w-\[720px\]/)
    assert.doesNotMatch(eu, /overflow-x-auto/)
    assert.doesNotMatch(eu, /tabela rolável/)
    assert.doesNotMatch(eu, /<table/)
  })

  it("comparação curta numa linha, explicação longa só no title", () => {
    assert.ok(eu.includes('today_vs_avg: "vs média/dia estudado"'))
    assert.ok(eu.includes('week_vs_prev: "vs 7 dias anteriores"'))
    assert.ok(eu.includes('month_vs_prev: "vs mês anterior"'))
    assert.ok(eu.includes('last30_vs_prev: "vs 30 dias anteriores"'))
    assert.ok(eu.includes("title={r.detail}"))
    assert.ok(eu.includes("whitespace-nowrap font-semibold"))
    assert.ok(eu.includes("truncate text-[11px] text-muted-foreground"))
  })

  it("colunas completas: Tempo, Sessões, Dias, Questões, Acurácia, Foco, Páginas", () => {
    for (const label of [
      "Tempo",
      "Sessões",
      "Dias",
      "Questões",
      "Acurácia",
      "Foco",
      "Páginas",
    ]) {
      assert.ok(format.includes(`label: "${label}"`), label)
    }
    assert.ok(eu.includes("whitespace-nowrap text-right font-semibold"))
  })

  it("linhas baixas e números em tabular-nums", () => {
    assert.ok(eu.includes("px-2 py-1.5 transition-colors"))
    assert.doesNotMatch(eu, /py-2\.5/)
    assert.ok(eu.includes("leading-tight tabular-nums lg:text-right"))
  })

  it("celular: métricas em grade de 4 com nome inteiro, sem rolar", () => {
    assert.ok(eu.includes("grid grid-cols-4 gap-x-2 gap-y-1 lg:contents"))
    assert.ok(eu.includes("text-[11px] text-muted-foreground lg:hidden"))
  })

  it("delta curto numa linha, completo no title/aria-label", () => {
    assert.ok(badge.includes("comparisonDeltaShortLabel({ delta, previous, unit })"))
    assert.ok(badge.includes("title={fullLabel}"))
    assert.ok(badge.includes("aria-label={fullLabel}"))
    assert.ok(badge.includes("whitespace-nowrap text-[11px]"))
    assert.doesNotMatch(badge, /> sem comparação/)
  })
})
