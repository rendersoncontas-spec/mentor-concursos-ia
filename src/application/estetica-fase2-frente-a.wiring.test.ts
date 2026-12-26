// ============================================================================
// Fase 2 estética, frente A (ordem e espaçamento) — 22/12/2026.
// Por inspeção de fonte, no padrão dos wiring tests do repo: trava os tokens
// únicos (seção space-y-5 fora da home; home compacta abaixo disso,
// cartão p-4, rounded-lg), a densidade dos widgets pelo colSpan (sem sm:
// aumentando pela janela), a célula compacta do calendário, o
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
// Fase 4D (qualidade): os widgets saíram do catálogo para arquivos
// irmãos por grupo; a trava lê o conjunto inteiro (helpers + widgets +
// registro) com exatamente as mesmas asserções de antes da extração.
const catalog = [
  "src/features/dashboard/components/dashboard-widget-shared.ts",
  "src/features/dashboard/components/dashboard-widgets-tempo.tsx",
  "src/features/dashboard/components/dashboard-widgets-questoes.tsx",
  "src/features/dashboard/components/dashboard-widgets-materias.tsx",
  "src/features/dashboard/components/dashboard-widget-calendario.tsx",
  "src/features/dashboard/components/dashboard-widget-catalog.tsx"
].map(read).join("\n")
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

  it("home compacta abaixo do token; fora dela, seções em space-y-5", () => {
    // Garantia: a home (pedido de ver tudo de relance) fica abaixo do
    // token geral pt-4/space-y-5, sem respiro inferior próprio; o Mentor
    // não foi compactado e mantém space-y-5.
    const home = dashboardLayout.match(
      /page-container pt-([\d.]+) space-y-([\d.]+)/,
    )
    assert.ok(home && Number(home[1]) <= 3 && Number(home[2]) <= 3.5)
    assert.doesNotMatch(dashboardLayout, /pb-8|pb-12/)
    assert.ok(mentorOverview.includes('<div className="space-y-5">'))
    assert.doesNotMatch(mentorOverview, /space-y-6/)
  })

  it("raízes dos widgets da home em p-3, nenhuma acima do token", () => {
    const roots = [...catalog.matchAll(/className="p-([\d.]+)[ "]/g)]
    assert.ok(roots.length > 0)
    for (const root of roots) assert.ok(Number(root[1]) <= 3)
    assert.doesNotMatch(catalog, /p-3\.5/)
  })
})

describe("Fase 2 frente A — widgets pelo colSpan, não pela janela", () => {
  it("catálogo sem aumento sm: (densidade pelo colSpan; só redução de alvo da A4)", () => {
    // A4 frente toque ampliou os quadradinhos da Constância no celular
    // (h-7 e h-8 w-8) e o sm: só devolve o tamanho denso original
    // (sm:h-5, sm:h-6 sm:w-6) — redução, nunca aumento pela janela.
    // Home compacta: no calendário largo (colSpan >= 2) tempo e % dividem
    // a linha a partir de sm (sm:flex-row/sm:gap-1, separador max-sm:hidden)
    // — layout do conteúdo, sem aumentar padding/fonte/alvo pela janela;
    // a célula só cai abaixo de 40px a partir de md (ver teste do calendário).
    // Qualquer outro sm: no catálogo quebra aqui.
    const smTokens = catalog.match(/sm:[\w-]+/g) ?? []
    assert.deepEqual([...smTokens].sort(), [
      "sm:flex-row",
      "sm:gap-1",
      "sm:h-5",
      "sm:h-6",
      "sm:hidden",
      "sm:w-6",
    ])
    assert.ok(catalog.includes('isWideCalendar ? "sm:flex-row sm:gap-1"'))
    assert.doesNotMatch(catalog, /sm:(p-|px-|py-|text-)/)
    assert.ok(catalog.includes("colSpan === 1"))
    assert.ok(catalog.includes("colSpan === 2"))
  })

  it("cabeçalho de widget com slot de altura fixa compacto", () => {
    // Todo cabeçalho de widget tem slot min-h (não pula com/sem ação) e
    // nenhum passa do teto compacto da home (min-h-7 + pb-1.5).
    const headers = [
      ...catalog.matchAll(
        /flex min-h-([\d.]+) items-center justify-between border-b pb-([\d.]+)/g,
      ),
    ]
    assert.ok(headers.length > 0)
    for (const header of headers) {
      assert.ok(Number(header[1]) <= 7 && Number(header[2]) <= 1.5)
    }
    assert.doesNotMatch(catalog, /"flex items-center justify-between border-b/)
  })

  it("calendário com célula compacta única, 40px no toque", () => {
    // Garantia: dia e vazio usam a mesma altura (cellHeightClass), no
    // máximo 40px, e abaixo de md o alvo de toque não cai de 40px — a
    // redução para 36px do cartão largo só vale a partir de md.
    assert.ok(
      catalog.includes(
        'const cellHeightClass = isWideCalendar ? "h-10 md:h-9" : "h-10"',
      ),
    )
    assert.ok(
      catalog.includes(
        '<div key={`empty-${i}`} className={cellHeightClass} aria-hidden />',
      ),
    )
    assert.ok(catalog.includes("${cellHeightClass} p-0.5"))
    assert.doesNotMatch(catalog, /"h-12 |sm:h-9/)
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
  it("sidebar compacta única, sem espaçamento duplicado (25/12/2026)", () => {
    // Garantia nova: mesma largura/respiro em toda tela, ícone e rótulo
    // sempre visíveis — sem variante recolhida nem drawer mais largo.
    assert.ok(sidebar.includes("w-[var(--sidebar-width)]"))
    assert.ok(sidebar.includes("space-y-2.5 overflow-x-hidden overflow-y-auto px-2 py-2"))
    assert.doesNotMatch(sidebar, /justify-center gap-0|collapsed/i)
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
  it("skeleton espelha wrapper e grade compactos reais (lg 2, xl 3)", () => {
    // Garantia: o skeleton usa o mesmo space-y do wrapper real (sem salto)
    // e fica no teto compacto da home; a grade é lg 2 / xl 3, gap <= 2.5.
    const real = widgetsGrid.match(/<div className="space-y-([\d.]+)">/)
    const fake = skeleton.match(/<div className="space-y-([\d.]+)"/)
    assert.ok(real && fake)
    assert.equal(fake[1], real[1])
    assert.ok(Number(real[1]) <= 3.5)
    const section = widgetsGrid.match(
      /<section aria-label="Visão geral" className="space-y-([\d.]+)">/,
    )
    assert.ok(section && Number(section[1]) <= 1.5)
    const grade = skeleton.match(
      /grid grid-cols-1 items-stretch gap-([\d.]+) lg:grid-cols-2 xl:grid-cols-3/,
    )
    assert.ok(grade && Number(grade[1]) <= 2.5)
    assert.doesNotMatch(skeleton, /md:grid-cols-2/)
  })
})
