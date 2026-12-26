import type { Page } from "@playwright/test"

import { expect, expectNoHorizontalOverflow, test } from "../support/test"

// Fase 4 (qualidade, 25/12/2026) — sidebar compacta única no navegador.
//
// Padrão de 25/12/2026 (prints do Renderson): uma largura só, 232px
// (--sidebar-width), no desktop e no drawer; ícone de 18px sempre ao lado
// do rótulo; item de 32px no desktop e 40px abaixo de md (toque); SEM
// modo recolhido, sem auto-colapso em 768–1279px e sem preferência salva
// mudando o layout. Antes conviviam desktop 232px, drawer 280px e
// recolhida de 60px só com ícones — esta spec trava que não voltem.
// A trava textual complementar vive em
// src/components/layout/sidebar-compacta.test.ts; aqui é o comportamento
// renderizado (largura real, rótulo visível, drawer abre/fecha).
//
// Cadência: E2E não roda no vigia nem em todo push — ver
// docs/qualidade-e-testes.md (antes de publicar mudança de tela/layout
// e na revisão semanal, via workflow_dispatch ou npm run test:e2e).

const SIDEBAR_WIDTH = 232

async function openSidebarHarness(page: Page) {
  await page.goto("/e2e-harness/sidebar")
  await expect(page.getByRole("heading", { name: "Harness E2E — sidebar" })).toBeVisible()
  await page.waitForLoadState("networkidle")
}

async function expectCompactSidebar(page: Page, itemHeight: number) {
  const nav = page.getByRole("navigation", { name: "Menu principal" })
  await expect(nav).toBeVisible()

  // Largura única de 232px (nem drawer de 280px, nem recolhida de 60px).
  const aside = page.locator("aside").first()
  const box = await aside.boundingBox()
  expect(box, "sidebar renderizada").not.toBeNull()
  expect(Math.round(box?.width ?? 0)).toBe(SIDEBAR_WIDTH)

  // Ícone + rótulo sempre visíveis nos itens principais.
  for (const label of ["Início", "Disciplinas", "Ciclos", "Planejamento", "Simulados", "Ranking"]) {
    const link = nav.getByRole("link", { name: label, exact: true })
    await expect(link, `item ${label} visível com rótulo`).toBeVisible()
    const iconBox = await link.locator("svg").first().boundingBox()
    expect(Math.round(iconBox?.width ?? 0), `ícone de ${label} com 18px`).toBe(18)
    const linkBox = await link.boundingBox()
    expect(Math.round(linkBox?.height ?? 0), `altura do item ${label}`).toBe(itemHeight)
  }

  // Seções inteiras, sem corte lateral.
  for (const section of ["Estudos", "Preparação", "Comunidade", "Outros"]) {
    await expect(nav.getByText(section, { exact: true })).toBeVisible()
  }

  // Sem modo recolhido: nenhum botão de recolher/expandir o menu.
  await expect(page.getByRole("button", { name: /recolher|expandir|collapse/i })).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
}

test.describe("sidebar compacta — desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test("232px, ícone + rótulo, item de 32px, sem recolhida", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "o tamanho vem do próprio teste")
    await openSidebarHarness(page)
    await expectCompactSidebar(page, 32)
  })
})

test.describe("sidebar compacta — tablet (faixa do antigo auto-colapso)", () => {
  test.use({ viewport: { width: 900, height: 700 } })

  test("900px não recolhe: continua 232px com rótulo", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "o tamanho vem do próprio teste")
    await openSidebarHarness(page)
    await expectCompactSidebar(page, 32)
  })
})

test.describe("sidebar compacta — drawer mobile", () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })

  test("drawer abre com os mesmos 232px e item de 40px, e fecha", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "o tamanho vem do próprio teste")
    await openSidebarHarness(page)

    // Fechado: fora da tela (não é uma recolhida de 60px ocupando espaço).
    const aside = page.locator("aside").first()
    const closedBox = await aside.boundingBox()
    expect((closedBox?.x ?? 0) + (closedBox?.width ?? 0)).toBeLessThanOrEqual(1)

    await page.getByRole("button", { name: "Abrir menu" }).click()
    // Espera a transição do drawer terminar antes de medir.
    await expect
      .poll(async () => Math.round((await aside.boundingBox())?.x ?? -999))
      .toBe(0)
    await expectCompactSidebar(page, 40)

    await page.getByRole("button", { name: "Fechar menu" }).click()
    await expect
      .poll(async () => {
        const b = await aside.boundingBox()
        return (b?.x ?? 0) + (b?.width ?? 0)
      })
      .toBeLessThanOrEqual(1)
  })
})
