import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const view = readFileSync(
  "src/features/concursos/components/concursos-manager-view.tsx",
  "utf8",
)
const dialogBase = readFileSync("src/components/ui/dialog.tsx", "utf8")

// A4 (frente modal): os modais de concursos eram div manual — sem Escape,
// sem foco preso, altura em vh e rodapé dentro da rolagem. Estes testes
// travam o padrão Radix dos outros modais, não pixel.
describe("modais de concursos no padrão Radix (A4)", () => {
  it("usa o Dialog Radix compartilhado (foco preso e Escape vêm dele)", () => {
    assert.match(dialogBase, /@radix-ui\/react-dialog/)
    assert.match(view, /from "@\/components\/ui\/dialog"/)
    assert.match(view, /<Dialog open=\{open\} onOpenChange=/)
    assert.match(view, /<DialogTitle>/)
    assert.match(view, /<DialogDescription/)
    // Sem o retorno antecipado, o Radix monta/desmonta e devolve o foco.
    // Ancorado no início da linha: o comentário da view cita o padrão
    // removido ("sem `if (!open) return null`") e não é código.
    assert.doesNotMatch(view, /^\s*if \(!open\) return null/m)
    // Nada de modal manual sobrando.
    assert.doesNotMatch(view, /role="dialog"/)
    assert.doesNotMatch(view, /role="alertdialog"/)
  })

  it("Escape/clique fora fecham pelo onOpenChange; exclusão não fecha no meio", () => {
    assert.match(view, /if \(!nextOpen\) onClose\(\)/)
    assert.match(view, /if \(!nextOpen && !isLoading\) onCancel\(\)/)
    // Foco inicial no campo Nome ao abrir o formulário.
    assert.match(view, /onOpenAutoFocus/)
    assert.match(view, /id="concurso-name-input"/)
  })

  it("altura em dvh e largura mobile calc(100vw-2rem), sem vh", () => {
    assert.doesNotMatch(view, /\dvh\]/)
    assert.doesNotMatch(view, /90vh/)
    assert.match(view, /max-h-\[calc\(100dvh-2rem\)\]/)
    assert.match(view, /w-\[calc\(100vw-2rem\)\] max-w-xl/)
    assert.match(view, /w-\[calc\(100vw-2rem\)\] max-w-sm/)
  })

  it("rodapé de ações fora da rolagem, sempre visível no celular", () => {
    const scrollStart = view.indexOf("overflow-y-auto p-4")
    const footerStart = view.indexOf("<DialogFooter")
    assert.ok(scrollStart > -1 && footerStart > scrollStart)
    assert.match(view, /<DialogFooter className="shrink-0 flex-row/)
    assert.match(view, /grid-rows-\[auto_minmax\(0,1fr\)\]/)
  })

  it("fluxo preservado: catálogo, idioma, data passada, ativar e excluir", () => {
    assert.match(view, /CONCURSO_CATALOG\.map/)
    assert.match(view, /FOREIGN_LANGUAGE_OPTIONS\.map/)
    assert.match(view, /validateExamDateInput\(/)
    assert.match(view, /setActiveConcursoAction\(/)
    assert.match(view, /Excluir Concurso/)
    assert.match(view, /Esta ação não pode ser desfeita\./)
  })
})
