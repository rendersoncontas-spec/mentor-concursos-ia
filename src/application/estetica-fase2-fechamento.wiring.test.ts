// ============================================================================
// Fase 2 estética, fechamento (pendências fora de partição) — 22/12/2026.
// Por inspeção de fonte, no padrão dos wiring tests do repo: trava o
// containerClassName do Mentor, a variável da sidebar recolhida, o
// loading do Dashboard espelhando a página real, os widgets-âncora em
// p-4/min-h-8, o botão de concurso sem chevron morto e as raízes de
// página sem respiro somado. Se um padrão antigo voltar, quebra aqui.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const mentorPage = read("src/app/(protected)/mentor/page.tsx")
const globals = read("src/app/globals.css")
const sidebar = read("src/components/layout/sidebar.tsx")
const dashboardLoading = read("src/app/(protected)/dashboard/loading.tsx")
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

  it("--sidebar-width-collapsed igual aos 60px forçados no componente", () => {
    assert.ok(globals.includes("--sidebar-width-collapsed: 60px"))
    assert.doesNotMatch(globals, /--sidebar-width-collapsed: 76px/)
    assert.ok(sidebar.includes('effectiveCollapsed ? "w-[60px]"'))
  })
})

describe("Fase 2 fechamento — loading do Dashboard", () => {
  it("mesmo wrapper da página real (pt-4, space-y-5, sem pb próprio)", () => {
    assert.ok(
      dashboardLoading.includes(
        'className="flex-1 page-container pt-4 space-y-5"',
      ),
    )
    assert.doesNotMatch(dashboardLoading, /pb-8|pb-12/)
  })

  it("mesma grade do skeleton/grade real (lg 2 colunas, xl 3)", () => {
    assert.ok(
      dashboardLoading.includes(
        "grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2 xl:grid-cols-3",
      ),
    )
    assert.doesNotMatch(dashboardLoading, /md:grid-cols-2/)
  })
})

describe("Fase 2 fechamento — widgets-âncora", () => {
  it("DailyPlanningView: raiz p-4 e cabeçalho min-h-8", () => {
    assert.ok(daily.includes('"w-full space-y-4 p-4"'))
    assert.ok(
      daily.includes(
        'className="flex min-h-8 items-start justify-between gap-3 border-b pb-2"',
      ),
    )
  })

  it("IntelligentCycleWidget: raiz p-4 e cabeçalho min-h-8", () => {
    assert.ok(cycleWidget.includes('<div className="space-y-3 p-4">'))
    assert.ok(
      cycleWidget.includes(
        'className="flex min-h-8 items-center justify-between gap-2"',
      ),
    )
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
