// Sidebar compacta única (25/12/2026, prints do Renderson): uma tela
// mostrava menu compacto com ícones, outra menu largo sem ícones visíveis,
// itens espaçados e texto cortado na lateral. Causa: três padrões
// convivendo (desktop 232px/item 32px, drawer 280px/item 40px, recolhida
// 60px só com ícones via auto-colapso e preferência salva). Este teste
// trava o padrão único em toda rota/largura.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const sidebar = readFileSync("src/components/layout/sidebar.tsx", "utf8")
const shell = readFileSync(
  "src/components/layout/protected-layout-client.tsx",
  "utf8",
)

describe("sidebar compacta única", () => {
  it("uma largura só: --sidebar-width no desktop e no drawer", () => {
    assert.ok(sidebar.includes("w-[var(--sidebar-width)]"))
    assert.ok(sidebar.includes("max-w-[85vw]"))
    assert.doesNotMatch(sidebar, /w-\[280px\]/)
    assert.doesNotMatch(sidebar, /w-\[60px\]/)
    assert.doesNotMatch(sidebar, /md:w-\[/)
  })

  it("sem modo recolhido, auto-colapso nem preferência salva", () => {
    assert.doesNotMatch(sidebar, /collapsed/i)
    assert.doesNotMatch(sidebar, /localStorage/)
    assert.doesNotMatch(sidebar, /innerWidth/)
    // 28/12/2026: matchMedia voltou só para acessibilidade (drawer fechado
    // no celular fica inert/fora do foco) — não muda largura nem layout.
    assert.ok(sidebar.includes('matchMedia("(max-width: 767px)")'))
    assert.match(sidebar, /inert=\{drawerClosed\}/)
  })

  it("ícone de 18px e rótulo sempre visíveis, sem corte lateral", () => {
    assert.ok(sidebar.includes("style={{ width: 18, height: 18 }}"))
    assert.ok(sidebar.includes('<span className="min-w-0 truncate">{item.label}</span>'))
    assert.ok(sidebar.includes("overflow-x-hidden"))
    assert.doesNotMatch(sidebar, /!effectiveCollapsed/)
    assert.doesNotMatch(sidebar, /justify-center gap-0/)
  })

  it("item compacto: 32px no desktop, 40px só no toque mobile", () => {
    assert.ok(sidebar.includes("h-10 min-w-0 items-center gap-2.5"))
    assert.ok(sidebar.includes("md:h-8"))
    assert.ok(sidebar.includes("px-2.5 text-[13px]"))
    // 29/12/2026: respiro inferior soma a safe-area (último item do
    // drawer não fica sob o indicador de início do celular).
    assert.ok(
      sidebar.includes(
        "space-y-2.5 overflow-x-hidden overflow-y-auto px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]",
      ),
    )
    assert.ok(sidebar.includes("space-y-0.5"))
  })

  it("seções inteiras, sem cortar Estudos/Preparação", () => {
    for (const label of ["Estudos", "Preparação", "Comunidade", "Outros"]) {
      assert.ok(sidebar.includes(`label: "${label}"`), `seção ${label}`)
    }
    assert.ok(sidebar.includes('className="type-label truncate px-2.5 pb-0.5"'))
  })

  it("item ativo no mesmo estilo e sidebar única no shell", () => {
    assert.ok(sidebar.includes('aria-current={active ? "page" : undefined}'))
    assert.ok(sidebar.includes("bg-primary/[0.08] text-foreground"))
    assert.equal(shell.match(/<AppSidebar/g)?.length, 1)
  })
})
