// ============================================================================
// Fase 2 estética, fechamento (pendências fora de partição) — 22/12/2026.
// Por inspeção de fonte, no padrão dos wiring tests do repo: trava o
// containerClassName do Mentor, a variável da sidebar recolhida, o
// loading do Dashboard espelhando a página real, os widgets-âncora na
// densidade compacta da home (p-3/min-h-7), o botão de concurso sem
// chevron morto e as raízes de página sem respiro somado. Se um padrão antigo voltar, quebra aqui.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const mentorPage = read("src/app/(protected)/mentor/page.tsx")
const globals = read("src/app/globals.css")
const sidebar = read("src/components/layout/sidebar.tsx")
const dashboardLoading = read("src/app/(protected)/dashboard/loading.tsx")
const dashboardLayout = read(
  "src/features/dashboard/components/dashboard-layout.tsx",
)
const widgetsSkeleton = read(
  "src/features/dashboard/components/dashboard-widgets-skeleton.tsx",
)
const daily = read("src/features/planejamento/components/daily-planning-view.tsx")
const cycleWidget = read(
  "src/features/study-cycle/components/intelligent-cycle-widget.tsx",
)
const disciplineDetail = read(
  "src/features/disciplines/components/discipline-detail-view.tsx",
)
const planejamentoPage = read("src/app/(protected)/planejamento/page.tsx")

describe("Fase 2 fechamento — Mentor e sidebar", () => {
  it("título do Mentor alinha ao corpo max-w-4xl e seções em space-y-5", () => {
    assert.ok(mentorPage.includes('containerClassName="max-w-4xl"'))
    assert.ok(mentorPage.includes("page-container py-5 max-w-4xl"))
    assert.ok(mentorPage.includes('<div className="space-y-5">'))
    assert.doesNotMatch(mentorPage, /space-y-6/)
  })

  it("sidebar compacta única, sem largura recolhida (25/12/2026)", () => {
    // Garantia nova: um padrão só em toda tela — --sidebar-width no
    // desktop e no drawer, sem modo recolhido mudando o espaçamento.
    assert.ok(globals.includes("--sidebar-width:"))
    assert.ok(sidebar.includes("w-[var(--sidebar-width)]"))
    assert.doesNotMatch(sidebar, /w-\[60px\]|w-\[280px\]|collapsed/i)
  })
})

describe("Fase 2 fechamento — loading do Dashboard", () => {
  it("mesmo wrapper compacto da página real (sem pb próprio)", () => {
    // Garantia: o loading espelha o wrapper real (sem salto na entrada) e
    // a home é compacta — pt/space-y abaixo do token geral (pt-4/space-y-5).
    const wrapper = /page-container pt-([\d.]+) space-y-([\d.]+)/
    const loading = dashboardLoading.match(wrapper)
    const real = dashboardLayout.match(wrapper)
    assert.ok(loading && real)
    assert.deepEqual(loading.slice(1), real.slice(1))
    assert.ok(Number(loading[1]) <= 3 && Number(loading[2]) <= 3.5)
    assert.doesNotMatch(dashboardLoading, /pb-8|pb-12/)
  })

  it("mesma grade compacta do skeleton de widgets (lg 2 colunas, xl 3)", () => {
    const grade =
      /grid grid-cols-1 items-stretch gap-([\d.]+) lg:grid-cols-2 xl:grid-cols-3/
    const loading = dashboardLoading.match(grade)
    const skeleton = widgetsSkeleton.match(grade)
    assert.ok(loading && skeleton)
    assert.equal(loading[0], skeleton[0])
    assert.ok(Number(loading[1]) <= 2.5)
    assert.doesNotMatch(dashboardLoading, /md:grid-cols-2/)
  })
})

describe("Fase 2 fechamento — widgets-âncora", () => {
  it("DailyPlanningView: p-3 embutido na home, p-4 fora dela, cabeçalho compacto", () => {
    // A compactação é só da home: embutido (Foco de hoje) usa p-3 e a
    // página de planejamento mantém o token geral p-4.
    assert.ok(
      daily.includes(
        'embedded ? "w-full space-y-2.5 p-3" : "w-full space-y-4 p-4"',
      ),
    )
    const header = daily.match(/flex min-h-([\d.]+) items-start justify-between/)
    assert.ok(header && Number(header[1]) <= 7)
  })

  it("IntelligentCycleWidget: raiz compacta e cabeçalho compacto", () => {
    // Home compacta 2 (24/12/2026): raiz ainda mais densa que p-3.
    assert.ok(cycleWidget.includes('<div className="space-y-1.5 px-3 py-2.5">'))
    const header = cycleWidget.match(
      /flex min-h-([\d.]+) items-center justify-between gap-2/,
    )
    assert.ok(header && Number(header[1]) <= 7)
  })
})

describe("Fase 2 fechamento — botão de concurso", () => {
  it("detalhe da disciplina leva a /concursos, sem chevron de dropdown morto", () => {
    assert.ok(disciplineDetail.includes('<Link href="/concursos"'))
    assert.ok(disciplineDetail.includes("{targetName}"))
    assert.doesNotMatch(disciplineDetail, /ChevronDown/)
  })
})

describe("Fase 2 fechamento — raízes de página", () => {
  it("planejamento sem pb-12 somado ao respiro do main", () => {
    assert.ok(
      planejamentoPage.includes('className="flex-1 page-container py-5"'),
    )
    assert.doesNotMatch(planejamentoPage, /pb-8|pb-12/)
  })
})
