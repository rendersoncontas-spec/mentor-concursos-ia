// ============================================================================
// Grade do dashboard com largura real (22/12/2026): CSS grid único com
// col-span de verdade, ordem do DOM = ordem visual = tabulação, DnD com
// rectSortingStrategy e layout salvo respeitado sem migração.
//
// Mesmo padrão dos demais *.wiring.test.ts: lê o código-fonte real; o
// mapeamento P/M/G puro é testado em domain/dashboard/dashboard-grid.test.ts.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

function read(relativePath: string): string {
  return readFileSync(relativePath, "utf8")
}

const dndContext = read("src/features/dashboard/components/dashboard-dnd-context.tsx")
const sortableWidget = read("src/features/dashboard/components/sortable-widget.tsx")
const widgetsGrid = read("src/features/dashboard/components/dashboard-widgets-grid.tsx")
const skeleton = read("src/features/dashboard/components/dashboard-widgets-skeleton.tsx")
const loading = read("src/app/(protected)/dashboard/loading.tsx")

describe("grade com largura real — sem round-robin", () => {
  it("contexto não distribui em colunas nem mede a janela", () => {
    assert.doesNotMatch(dndContext, /splitIntoColumns/)
    assert.doesNotMatch(dndContext, /index % columnCount/)
    assert.doesNotMatch(dndContext, /window\.matchMedia/)
    assert.doesNotMatch(dndContext, /data-dashboard-column/)
    assert.doesNotMatch(dndContext, /style=\{\{ order:/)
    assert.doesNotMatch(dndContext, /verticalListSortingStrategy/)
  })

  it("grade única com os filhos na ordem dos itens (DOM = visual)", () => {
    assert.match(dndContext, /DASHBOARD_GRID_CLASS/)
    assert.match(dndContext, /data-dashboard-grid/)
    assert.match(dndContext, /\{children\}/)
    // Um SortableContext só, com todos os ids na ordem salva.
    assert.match(dndContext, /items=\{items\.map\(\(i\) => i\.widget_id\)\}/)
    assert.equal((dndContext.match(/<SortableContext/g) ?? []).length, 1)
  })

  it("DnD de grade com teclado e persistência de position_order", () => {
    assert.match(dndContext, /rectSortingStrategy/)
    assert.match(dndContext, /KeyboardSensor/)
    assert.match(dndContext, /sortableKeyboardCoordinates/)
    assert.match(dndContext, /position_order: index \+ 1/)
    assert.match(dndContext, /onReorder\(updatedItems\)/)
  })
})

describe("grade com largura real — span e altura da linha", () => {
  it("SortableWidget aplica o col-span real do tamanho salvo", () => {
    assert.match(sortableWidget, /widgetSpanClass\(colSpan\)/)
    assert.doesNotMatch(sortableWidget, /colSpan >= 2 && "w-full"/)
    assert.match(sortableWidget, /h-full/)
    assert.match(sortableWidget, /flex-1 flex-col/)
  })

  it("alça de arrastar continua visível no toque (Fase 1)", () => {
    assert.match(sortableWidget, /max-md:opacity-70/)
    assert.match(sortableWidget, /aria-label="Arraste para reorganizar"/)
  })

  it("grade passa o col_span salvo sem resetar layout", () => {
    assert.match(widgetsGrid, /colSpan=\{item\.col_span\}/)
    assert.match(widgetsGrid, /sort\(\(a, b\) => a\.position_order - b\.position_order\)/)
  })
})

describe("grade com largura real — skeletons espelham a grade", () => {
  it("skeleton de widgets e loading usam itens planos com span", () => {
    for (const source of [skeleton, loading]) {
      // Home compacta (22/12/2026): gap da grade <= 10px (gap-2.5),
      // espelhado nos skeletons — garantia de densidade, não classe exata.
      assert.match(source, /grid-cols-1 items-stretch gap-(?:2|2\.5) lg:grid-cols-2 xl:grid-cols-3/)
      assert.match(source, /lg:col-span-2 xl:col-span-2/)
      // Sem pilhas de coluna do round-robin antigo.
      assert.doesNotMatch(source, /\[0, 1, 2\]\.map/)
    }
  })
})
