// ============================================================================
// Fase 1 estética, frente A (base + celular) — 22/12/2026.
// Por inspeção de fonte, no padrão dos wiring tests do repo: trava as classes
// que corrigem margem/rolagem de modal, altura em dvh, reserva dos botões
// flutuantes, grade do dashboard, P/M/G visível, piso de toque e inputs sem
// zoom do iOS. Se uma classe antiga (errada) voltar, o teste quebra aqui.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const dialog = read("src/components/ui/dialog.tsx")
const button = read("src/components/ui/button.tsx")
const input = read("src/components/ui/input.tsx")
const textarea = read("src/components/ui/textarea.tsx")
const select = read("src/components/ui/select.tsx")
const shell = read("src/components/layout/protected-layout-client.tsx")
const sidebar = read("src/components/layout/sidebar.tsx")
const header = read("src/components/layout/header.tsx")
const authLayout = read("src/app/(auth)/layout.tsx")
const dashboardLayout = read("src/features/dashboard/components/dashboard-layout.tsx")
const targetSelector = read(
  "src/features/dashboard/components/target-selector-dropdown.tsx",
)
const dashboardGrid = read("src/features/dashboard/components/dashboard-dnd-context.tsx")
const dashboardGridDomain = read("src/domain/dashboard/dashboard-grid.ts")
const sortableWidget = read("src/features/dashboard/components/sortable-widget.tsx")
const customization = read(
  "src/features/dashboard/components/dashboard-customization-modal.tsx",
)
const dayDetail = read("src/features/dashboard/components/day-detail-modal.tsx")
const edital = read("src/features/edital/components/edital-accordion.tsx")

describe("Fase 1 frente A — base do Dialog", () => {
  it("margem lateral, teto em dvh e rolagem própria na base", () => {
    assert.ok(dialog.includes("w-[calc(100vw-2rem)]"))
    assert.ok(dialog.includes("max-h-[calc(100dvh-2rem)]"))
    assert.ok(dialog.includes("overflow-y-auto"))
    assert.doesNotMatch(dialog, /grid w-full max-w-lg/)
  })

  it("modal do dia não repete max-h em vh nem rolagem local", () => {
    assert.doesNotMatch(dayDetail, /max-h-\[85vh\]/)
    assert.ok(dayDetail.includes('className="sm:max-w-[420px] p-0"'))
  })
})

describe("Fase 1 frente A — shell em dvh e reserva dos flutuantes", () => {
  it("shell, sidebar e auth usam dvh, não vh/screen", () => {
    assert.ok(shell.includes("h-dvh"))
    assert.doesNotMatch(shell, /h-screen/)
    assert.ok(sidebar.includes("h-dvh"))
    assert.doesNotMatch(sidebar, /h-screen/)
    assert.ok(authLayout.includes("min-h-dvh"))
    assert.doesNotMatch(authLayout, /min-h-screen/)
  })

  it("reserva do main: celular cobre barra inferior + notas; desktop só a fileira baixa", () => {
    // 28/12/2026: celular mantém 8.5rem (barra de 56px + notas acima);
    // desktop cai para 5rem (fileira de 44px a 24px da borda), sem os
    // 136px vazios em toda página.
    assert.ok(
      shell.includes("pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))]"),
    )
    assert.ok(
      shell.includes("md:pb-[calc(5rem+env(safe-area-inset-bottom,0px))]"),
    )
  })

  it("header global dentro do .page-container", () => {
    assert.ok(header.includes('className="page-container flex h-14'))
  })
})

describe("Fase 1 frente A — dashboard", () => {
  it("grade: 2 colunas só em lg (1024), 3 em xl (1280)", () => {
    // Grade com largura real (22/12/2026): breakpoints só no CSS da grade
    // única, sem matchMedia medindo a janela.
    assert.doesNotMatch(dashboardGrid, /window\.matchMedia/)
    assert.ok(dashboardGridDomain.includes("lg:grid-cols-2"))
    assert.ok(dashboardGridDomain.includes("xl:grid-cols-3"))
    assert.doesNotMatch(dashboardGridDomain, /md:grid-cols-2/)
    assert.doesNotMatch(dashboardGrid, /min-width: 768px/)
  })

  it("cabeçalho empilha no celular sem truncar o seletor de concurso", () => {
    // Garantia: no celular seletor e botão empilham em largura total (o
    // nome do concurso não trunca) e o seletor mantém 40px de toque
    // abaixo de md — a altura compacta (h-8) só vale a partir de md.
    const stack = dashboardLayout.match(
      /flex flex-col gap-([\d.]+) w-full sm:flex-row/,
    )
    assert.ok(stack && Number(stack[1]) <= 2)
    assert.ok(dashboardLayout.includes("max-sm:w-full"))
    assert.ok(
      dashboardLayout.includes(
        'className="w-full sm:flex-1 md:flex-initial md:w-[240px] lg:w-[270px] min-w-0"',
      ),
    )
    assert.ok(targetSelector.includes("h-10 md:h-8"))
    assert.doesNotMatch(targetSelector, /sm:h-/)
  })

  it("P/M/G visível no celular, com piso de toque", () => {
    assert.doesNotMatch(customization, /hidden sm:flex/)
    assert.ok(customization.includes('className="flex items-center gap-1 bg-muted'))
    assert.ok(customization.includes("max-md:min-h-10 max-md:min-w-10"))
  })

  it("alça de arrastar visível no toque", () => {
    assert.ok(sortableWidget.includes("max-md:opacity-70"))
  })
})

describe("Fase 1 frente A — toque e inputs", () => {
  it("piso de 40px só abaixo de md nas bases de botão e input", () => {
    assert.ok(button.includes("max-md:min-h-10"))
    assert.ok(button.includes("max-md:min-w-10"))
    assert.ok(input.includes("max-md:min-h-10"))
  })

  it("inputs editáveis em text-base no celular (sem zoom do iOS)", () => {
    assert.ok(input.includes("text-base"))
    assert.ok(input.includes("sm:text-sm"))
    assert.ok(textarea.includes("text-base sm:text-sm"))
    assert.ok(select.includes("text-base sm:text-sm"))
  })

  it("ações de tópico do edital visíveis no toque, não só no hover", () => {
    assert.ok(edital.includes("max-md:static"))
    assert.ok(edital.includes("max-md:opacity-100"))
  })
})
