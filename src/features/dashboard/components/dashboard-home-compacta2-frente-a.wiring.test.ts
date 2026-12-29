// ============================================================================
// Home compacta, segunda passada (24/12/2026) — frente A: layout/cabeçalho,
// grade (wrapper/seções), DnD e skeleton.
//
// Trava as garantias desta frente sem reabrir as da primeira passada
// (dashboard-home-compacta.wiring.test.ts continua valendo): container mais
// denso no desktop sem apertar o celular, cabeçalho enxuto, botão
// "Adicionar estudo" com piso de toque de 40px abaixo de md, títulos de
// seção 14px/16px, seção "Visão geral" vazia fora do DOM, skeleton
// espelhando espaçamentos/título/alturas e grade P/M/G com ordem do DOM =
// ordem visual e layout salvo intactos. Piso de fonte: conteúdo >= 12px,
// metadado >= 11px.
//
// Mesmo padrão dos demais *.wiring.test.ts: lê o código-fonte real.
// Verificação da leva disparada em 24/12/2026 (vigia religado, rodada 2).
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

function read(relativePath: string): string {
  return readFileSync(relativePath, "utf8")
}

const layout = read("src/features/dashboard/components/dashboard-layout.tsx")
const widgetsGrid = read("src/features/dashboard/components/dashboard-widgets-grid.tsx")
const dndContext = read("src/features/dashboard/components/dashboard-dnd-context.tsx")
const skeleton = read("src/features/dashboard/components/dashboard-widgets-skeleton.tsx")

describe("home compacta 2 frente A — container e cabeçalho", () => {
  it("desktop mais denso sem apertar o celular (pt/space só em md+)", () => {
    assert.match(layout, /page-container pt-3 space-y-3\.5 md:pt-2 md:space-y-2\.5/)
  })

  it("cabeçalho enxuto: pb-2, gap-1.5 e frase em leading-tight", () => {
    assert.match(layout, /justify-between gap-1\.5 min-w-0 border-b border-border pb-2/)
    assert.doesNotMatch(layout, /pb-2\.5/)
    assert.match(layout, /text-\[13px\] text-muted-foreground leading-tight/)
    // Saudação 18px/24px e data 12px seguem (conteúdo/metadado no piso).
    // Auditoria visual 29/12/2026: a data ganhou tabular-nums (números
    // alinhados); a garantia de 12px/metadado continua a mesma.
    assert.match(layout, /text-lg font-semibold leading-6/)
    assert.match(layout, /text-xs tabular-nums text-muted-foreground/)
  })

  it("botão Adicionar estudo com 40px de toque abaixo de md", () => {
    assert.match(layout, /className="h-10 md:h-8 shrink-0 whitespace-nowrap/)
    assert.doesNotMatch(layout, /className="h-8 shrink-0/)
    // Ações empilhadas com gap-1; lado a lado (sm+) volta o gap-1.5.
    assert.match(layout, /flex flex-col gap-1 w-full sm:flex-row sm:items-center sm:gap-1\.5/)
  })

  it("piso de fonte na partição: nada abaixo de 11px", () => {
    for (const [name, source] of [
      ["layout", layout],
      ["widgetsGrid", widgetsGrid],
      ["dndContext", dndContext],
      ["skeleton", skeleton],
    ] as const) {
      assert.doesNotMatch(source, /text-\[(?:[0-9]|10)px\]/, `${name} abaixo do piso de fonte`)
    }
  })
})

describe("home compacta 2 frente A — seções e grade", () => {
  it("títulos de seção 14px/16px nas duas seções", () => {
    const titles = widgetsGrid.match(/\[&_h2\]:text-sm \[&_h2\]:leading-4/g) ?? []
    assert.equal(titles.length, 2)
    assert.doesNotMatch(widgetsGrid, /leading-\[18px\]/)
  })

  it("Visão geral vazia sai do DOM (sem cobrar o respiro do wrapper)", () => {
    assert.match(widgetsGrid, /\{gridWidgets\.length > 0 && \(\s*<section aria-label="Visão geral" className="space-y-1\.5">/)
  })

  it("ordem do DOM = visual e layout salvo intactos", () => {
    // Foco de hoje antes da Visão geral, map na ordem salva, span salvo.
    assert.ok(widgetsGrid.indexOf('id="foco-de-hoje"') < widgetsGrid.indexOf('title="Visão geral"'))
    assert.match(widgetsGrid, /sort\(\(a, b\) => a\.position_order - b\.position_order\)/)
    assert.match(widgetsGrid, /colSpan=\{item\.col_span\}/)
    assert.match(dndContext, /DASHBOARD_GRID_CLASS/)
    assert.match(dndContext, /items=\{items\.map\(\(i\) => i\.widget_id\)\}/)
    assert.match(dndContext, /rectSortingStrategy/)
    assert.doesNotMatch(dndContext, /style=\{\{ order:/)
  })
})

describe("home compacta 2 frente A — skeleton espelha a grade", () => {
  it("mesmos respiros e gap da grade real", () => {
    assert.match(skeleton, /<div className="space-y-3\.5" role="status"/)
    assert.equal((skeleton.match(/className="space-y-1\.5"/g) ?? []).length, 2)
    assert.match(skeleton, /grid grid-cols-1 items-stretch gap-2\.5 lg:grid-cols-2 xl:grid-cols-3/)
    assert.match(skeleton, /lg:col-span-2 xl:col-span-2/)
  })

  it("título h-4 (16px) e alturas compactas h-40/h-32", () => {
    assert.equal((skeleton.match(/<Skeleton className="h-4 /g) ?? []).length, 2)
    assert.equal((skeleton.match(/h-40 w-full/g) ?? []).length, 2)
    // h-32: hero + os três cartões da segunda fileira da grade.
    assert.equal((skeleton.match(/h-32 w-full/g) ?? []).length, 4)
    assert.doesNotMatch(skeleton, /className="h-(?:44|36) /)
  })
})
