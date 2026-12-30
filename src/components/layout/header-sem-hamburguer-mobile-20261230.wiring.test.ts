// Header sem hambúrguer no celular — 30/12/2026 (decisão do dono, com
// print): a barra inferior já tem "Menu" abrindo o mesmo drawer, então o
// ícone superior duplicava a ação e roubava largura do seletor de matéria.
// Trava: header sem botão/prop de menu, "Menu" inferior como único abridor
// do drawer (com aria-expanded/controls e foco entrando no drawer),
// seletor aproveitando os 48px liberados e desktop intacto (sidebar fixa,
// tetos md: iguais). Sem harness de renderização, a garantia é estrutural,
// no padrão dos wiring tests do repo.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const header = read("src/components/layout/header.tsx")
const bottomNav = read("src/components/layout/mobile-bottom-nav.tsx")
const layout = read("src/components/layout/protected-layout-client.tsx")
const sidebar = read("src/components/layout/sidebar.tsx")
const studyControl = read("src/components/study/study-header-control.tsx")

describe("header sem hambúrguer no celular (30/12/2026)", () => {
  it("header não tem botão, ícone nem prop de abrir menu", () => {
    assert.doesNotMatch(header, /onOpenMenu/)
    assert.doesNotMatch(header, /Abrir menu de navegação/)
    assert.doesNotMatch(header, /<Menu[\s/>]/)
    assert.doesNotMatch(header, /^\s*Menu,$/m)
    // O menu do usuário (avatar) continua — só o de navegação saiu.
    assert.ok(header.includes('aria-label="Menu do usuário"'))
  })

  it("layout não passa abridor de menu para o header", () => {
    const headerUsage = layout.slice(
      layout.indexOf("<AppHeader"),
      layout.indexOf("/>", layout.indexOf("<AppHeader")),
    )
    assert.ok(headerUsage.length > 0)
    assert.doesNotMatch(headerUsage, /onOpenMenu/)
  })

  it("Menu da barra inferior abre o drawer, com aria e foco corretos", () => {
    assert.ok(bottomNav.includes("onClick={onOpenMenu}"))
    assert.ok(bottomNav.includes('aria-label="Abrir menu de navegação"'))
    assert.ok(bottomNav.includes("aria-expanded={isMenuOpen}"))
    assert.ok(bottomNav.includes('aria-controls="app-sidebar"'))
    assert.match(bottomNav, />\s*Menu\s*</)
    assert.ok(
      layout.includes("onOpenMenu={() => setIsSidebarOpen(true)}"),
    )
    assert.ok(layout.includes("isMenuOpen={isSidebarOpen}"))
    // Drawer alvo do aria-controls, inerte fechado e foco no fechar ao abrir.
    assert.ok(sidebar.includes('id="app-sidebar"'))
    assert.ok(sidebar.includes("inert={drawerClosed}"))
    assert.ok(sidebar.includes("closeButtonRef.current?.focus()"))
  })

  it("seletor de matéria aproveita o espaço e o desktop não muda", () => {
    // Header sem buraco: Central de Estudos flex-1 ocupando a esquerda.
    assert.ok(header.includes("flex min-w-0 flex-1 items-center"))
    assert.ok(header.includes("<StudyHeaderControl />"))
    // Tetos mobile +48px (40px do ícone + gap); md: iguais aos de antes.
    assert.ok(studyControl.includes("max-w-[328px] md:max-w-[420px]"))
    assert.ok(
      studyControl.includes(
        "max-w-[208px] sm:max-w-[248px] md:max-w-[240px]",
      ),
    )
    assert.doesNotMatch(studyControl, /max-w-\[280px\]/)
    assert.doesNotMatch(studyControl, /max-w-\[160px\]/)
    // Desktop: sidebar fixa visível e barra inferior só abaixo de md.
    assert.ok(sidebar.includes("md:relative"))
    assert.ok(sidebar.includes("md:translate-x-0"))
    assert.match(bottomNav, /md:hidden/)
  })
})
