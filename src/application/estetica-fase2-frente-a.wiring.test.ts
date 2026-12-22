// ============================================================================
// Fase 2 estética, frente A (ordem e espaçamento) — 22/12/2026.
// Por inspeção de fonte, no padrão dos wiring tests do repo: trava os tokens
// únicos (seção space-y-5, cartão p-4, rounded-lg), a densidade dos widgets
// pelo colSpan (sem sm: medindo a janela), a célula única do calendário, o
// 2×2 com divisória nth-child, a sidebar recolhida em 60px, o PageHeader sem
// truncar e o skeleton espelhando a grade real. Se um padrão antigo voltar,
// o teste quebra aqui.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const card = read("src/components/ui/card.tsx")
const metric = read("src/components/ui/metric.tsx")
const pageHeader = read("src/components/ui/page-header.tsx")
const dialog = read("src/components/ui/dialog.tsx")
const sidebar = read("src/components/layout/sidebar.tsx")
const catalog = read("src/features/dashboard/components/dashboard-widget-catalog.tsx")
const dashboardLayout = read("src/features/dashboard/components/dashboard-layout.tsx")
const widgetsGrid = read("src/features/dashboard/components/dashboard-widgets-grid.tsx")
const skeleton = read("src/features/dashboard/components/dashboard-widgets-skeleton.tsx")
const mentorOverview = read("src/features/mentor/components/mentor-overview.tsx")

describe("Fase 2 frente A — tokens únicos", () => {
  it("Card compartilhado em p-4 e rounded-lg", () => {
    assert.ok(card.includes('"rounded-lg border border-border bg-card'))
    assert.ok(card.includes('"flex flex-col gap-1 p-4"'))
    assert.ok(card.includes('cn("p-4 pt-0", className)'))
    assert.doesNotMatch(card, /p-5/)
  })

  it("seções em space-y-5 e respiro inferior só na página", () => {
    assert.ok(dashboardLayout.includes('className="flex-1 page-container pt-4 space-y-5"'))
    assert.doesNotMatch(dashboardLayout, /pb-8|pb-12/)
    assert.ok(mentorOverview.includes('<div className="space-y-5">'))
    assert.doesNotMatch(mentorOverview, /space-y-6/)
  })

  it("raízes dos widgets em p-4, sem p-3/p-3.5", () => {
    assert.doesNotMatch(catalog, /className="p-3[ "]/)
    assert.doesNotMatch(catalog, /p-3\.5/)
    assert.ok(catalog.includes('className="p-4 flex'))
  })
})

describe("Fase 2 frente A — widgets pelo colSpan, não pela janela", () => {
  it("catálogo sem aumento sm: (densidade pelo colSpan; só redução de alvo da A4)", () => {
    // A4 frente toque ampliou os quadradinhos da Constância no celular
    // (h-7 e h-8 w-8) e o sm: só devolve o tamanho denso original
    // (sm:h-5, sm:h-6 sm:w-6) — redução, nunca aumento pela janela.
    // Qualquer outro sm: no catálogo quebra aqui.
    const smTokens = catalog.match(/sm:[\w-]+/g) ?? []
    assert.deepEqual([...smTokens].sort(), ["sm:h-5", "sm:h-6", "sm:w-6"])
    assert.ok(catalog.includes("colSpan === 1"))
    assert.ok(catalog.includes("colSpan === 2"))
  })

  it("cabeçalho de widget com slot de altura fixa", () => {
    assert.ok(catalog.includes("flex min-h-8 items-center justify-between border-b pb-2"))
    assert.doesNotMatch(catalog, /"flex items-center justify-between border-b pb-2"/)
  })

  it("calendário com célula única h-12 (dia, vazio e legenda sem sm:)", () => {
    assert.ok(catalog.includes("h-12 p-1"))
    assert.ok(catalog.includes('<div key={`empty-${i}`} className="h-12"'))
    assert.doesNotMatch(catalog, /min-h-\[(56|50|34|30)px\]/)
  })

  it("2×2 Desempenho/Questões com divisória nth-child, sem card dentro de card", () => {
    const padrao =
      "grid grid-cols-2 border-y border-border [&>*]:border-border [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t"
    assert.equal(catalog.split(padrao).length - 1, 2)
    assert.doesNotMatch(catalog, /divide-x divide-y/)
    assert.doesNotMatch(catalog, /rounded-xl/)
  })
})

describe("Fase 2 frente A — MetricStrip", () => {
  it("grade ímpar não deixa célula vazia no mobile", () => {
    assert.ok(metric.includes("max-lg:[&>*:last-child:nth-child(odd)]:col-span-2"))
    assert.ok(metric.includes("max-lg:[&>*:nth-child(even)]:border-l"))
    assert.ok(metric.includes("max-lg:[&>*:nth-child(n+3)]:border-t"))
  })
})

describe("Fase 2 frente A — containers", () => {
  it("sidebar recolhida em 60px, sem espaçamento duplicado", () => {
    assert.ok(sidebar.includes('effectiveCollapsed ? "w-[60px]"'))
    assert.ok(sidebar.includes('effectiveCollapsed ? "px-1.5" : "px-2"'))
    assert.ok(sidebar.includes('"justify-center gap-0 px-0"'))
  })

  it("PageHeader aceita a largura do corpo (Mentor max-w-4xl) sem truncar o título", () => {
    assert.ok(pageHeader.includes("containerClassName"))
    assert.doesNotMatch(pageHeader, /<h1 className="truncate/)
    assert.ok(pageHeader.includes("max-sm:[&_button:has(svg)]:text-[0px]"))
  })

  it("rodapé de modal: primário à direita e embaixo no celular, gap único", () => {
    assert.ok(dialog.includes('"flex flex-col gap-2 sm:flex-row sm:justify-end"'))
    assert.doesNotMatch(dialog, /flex-col-reverse|sm:space-x-2/)
  })
})

describe("Fase 2 frente A — skeleton espelhando o layout real", () => {
  it("mesmo wrapper space-y-5 e mesma grade (lg 2 colunas, xl 3)", () => {
    assert.ok(widgetsGrid.includes('<div className="space-y-5">'))
    assert.ok(widgetsGrid.includes('<section aria-label="Visão geral" className="space-y-2.5">'))
    assert.ok(skeleton.includes('<div className="space-y-5"'))
    assert.ok(skeleton.includes("grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2 xl:grid-cols-3"))
    assert.doesNotMatch(skeleton, /md:grid-cols-2/)
  })
})
