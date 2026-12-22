// ============================================================================
// Home compacta (22/12/2026) — pedido do Renderson: "home mais otimizada,
// (rodada final do vigia após as três frentes)
// ela toda, não só o calendário; tudo pequeno para passar o olho e ver tudo".
//
// Trava as GARANTIAS de densidade/legibilidade, não classes exatas sem
// necessidade: cartão da home com padding <= 12px (p-3, abaixo do token
// geral p-4), cabeçalho de widget <= 34px, célula do calendário <= 40px
// (36px no cartão largo só em md+), respiros de seção enxutos — sempre com
// piso de fonte (conteúdo >= 12px, metadado >= 11px) e alvo de toque
// >= 40px abaixo de md. A grade P/M/G e o DnD são travados nos testes
// próprios (dashboard-grade-largura-real / dashboard-grid).
//
// Mesmo padrão dos demais *.wiring.test.ts: lê o código-fonte real.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

function read(relativePath: string): string {
  return readFileSync(relativePath, "utf8")
}

const catalog = read("src/features/dashboard/components/dashboard-widget-catalog.tsx")
const layout = read("src/features/dashboard/components/dashboard-layout.tsx")
const widgetsGrid = read("src/features/dashboard/components/dashboard-widgets-grid.tsx")
const reminders = read("src/features/dashboard/components/reminders-widget.tsx")
const cycle = read("src/features/study-cycle/components/intelligent-cycle-widget.tsx")
const daily = read("src/features/planejamento/components/daily-planning-view.tsx")

describe("home compacta — calendário enxuto sem perder toque", () => {
  it("célula do dia não volta para 48px (h-12)", () => {
    assert.doesNotMatch(catalog, /h-12 p-1/)
    assert.doesNotMatch(catalog, /className="h-12" aria-hidden/)
    // Garantia: célula 40px (h-10) no toque, abaixo de md, nos dois
    // tamanhos; 36px (h-9) só em md+ e só no largo (M/G) — nunca h-12
    // (48px) e nunca encolher já em sm, onde ainda é toque.
    // Estreito (P): 40px sempre — tempo e % empilham sem espremer.
    assert.match(catalog, /cellHeightClass = isWideCalendar \? "h-10 md:h-9" : "h-10"/)
    assert.doesNotMatch(catalog, /cellHeightClass[^\n]*(?:sm:h-9|h-12)/)
    assert.match(catalog, /grid grid-cols-7 gap-0\.5/)
  })

  it("tempo e percentual dividem a linha no cartão largo", () => {
    assert.match(catalog, /sm:flex-row sm:gap-1/)
  })

  it("navegação de mês mantém 40px no toque", () => {
    const navButtons = catalog.match(/max-md:h-10 max-md:w-10/g) ?? []
    assert.ok(navButtons.length >= 2, "botões de mês sem piso de toque")
  })
})

describe("home compacta — widgets densos e legíveis", () => {
  it("raízes dos widgets usam padding da home (p-3), não o token p-4", () => {
    const compactRoots = catalog.match(/className="p-3 flex flex-col/g) ?? []
    assert.ok(compactRoots.length >= 15, `só ${compactRoots.length} raízes compactas`)
  })

  it("cabeçalho de widget enxuto (min-h-7 + pb-1.5 = 34px)", () => {
    const headers = catalog.match(/min-h-7 (?:flex-wrap )?items-center justify-between/g) ?? []
    assert.ok(headers.length >= 15, `só ${headers.length} cabeçalhos compactos`)
  })

  it("piso de fonte: nada abaixo de 11px na home", () => {
    for (const [name, source] of [
      ["catalog", catalog],
      ["layout", layout],
      ["widgetsGrid", widgetsGrid],
      ["reminders", reminders],
    ] as const) {
      assert.doesNotMatch(source, /text-\[(?:[0-9]|10)px\]/, `${name} abaixo do piso de fonte`)
    }
  })

  it("seletor de período e excluir lembrete mantêm 40px no toque", () => {
    assert.match(catalog, /max-md:min-h-10/)
    assert.match(reminders, /max-md:h-10 max-md:w-10/)
  })
})

describe("home compacta — cabeçalho, seções e hero", () => {
  it("cabeçalho da home e respiros de seção enxutos", () => {
    assert.match(layout, /page-container pt-3 space-y-3\.5/)
    assert.match(layout, /text-lg font-semibold leading-6/)
    assert.match(widgetsGrid, /<div className="space-y-3\.5">/)
    assert.match(widgetsGrid, /aria-labelledby="foco-de-hoje" className="space-y-1\.5"/)
    assert.match(widgetsGrid, /aria-label="Visão geral" className="space-y-1\.5"/)
  })

  it("hero do ciclo compacto com menu tocável", () => {
    assert.match(cycle, /space-y-2 p-3/)
    assert.match(cycle, /max-md:h-10 max-md:w-10/)
  })

  it("visão diária compacta só embutida; faixa de métricas enxuta", () => {
    assert.match(daily, /embedded \? "w-full space-y-2\.5 p-3" : "w-full space-y-4 p-4"/)
    assert.match(daily, /embedded \? "py-5/)
    const metricCells = daily.match(/flex min-w-0 flex-col px-3 py-2/g) ?? []
    assert.ok(metricCells.length >= 4, "faixa de métricas não compactou")
  })
})
