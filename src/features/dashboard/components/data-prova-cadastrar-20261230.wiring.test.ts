// Cartão "Data da prova" com ação — 30/12/2026 (decisão do dono, com
// print): sem prova cadastrada o cartão era um beco sem saída, porque o
// UserExamModal existia montado no DashboardLayout mas nada abria ele.
// Trava: estado vazio com "Cadastrar prova", com prova com "Editar
// prova", os dois abrindo o mesmo modal do concurso ativo pelo evento
// global (padrão do botão "Metas"), e o modal remontando a cada abertura
// para os campos nascerem dos dados atuais. Sem harness de renderização,
// a garantia é estrutural, no padrão dos wiring tests do repo.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const widgets = read(
  "src/features/dashboard/components/dashboard-widgets-materias.tsx",
)
const layout = read("src/features/dashboard/components/dashboard-layout.tsx")
const modal = read("src/features/dashboard/components/user-exam-modal.tsx")
const action = read("src/application/dashboard/user-exam.action.ts")

const card = widgets.slice(widgets.indexOf("export function WidgetDataProva"))
const emptyState = card.slice(
  card.indexOf("{!targetDate && !targetUnavailable && ("),
)
const unavailableState = card.slice(
  card.indexOf("{!targetDate && targetUnavailable && ("),
  card.indexOf("{!targetDate && !targetUnavailable && ("),
)

describe("cartão Data da prova com ação (30/12/2026)", () => {
  it("estado vazio oferece cadastrar, abrindo o modal da prova", () => {
    assert.ok(emptyState.includes("Nenhuma prova cadastrada."))
    assert.match(emptyState, />\s*<Plus aria-hidden \/> Cadastrar prova/)
    assert.ok(emptyState.includes("onClick={openExamModal}"))
    assert.ok(
      card.includes(
        'window.dispatchEvent(new CustomEvent("open-dashboard-exam-modal"))',
      ),
    )
  })

  it("com prova cadastrada mantém editar pelo mesmo fluxo", () => {
    assert.ok(card.includes("{targetDate && ("))
    assert.match(card, /<Pencil aria-hidden \/> Editar prova/)
    // Um botão de cada: cadastrar só no vazio, editar só com prova.
    assert.equal(card.split("Cadastrar prova").length - 1, 1)
    assert.equal(card.split("Editar prova").length - 1, 1)
    assert.equal(card.split("onClick={openExamModal}").length - 1, 2)
  })

  it("falha de leitura não oferece cadastrar por cima do desconhecido", () => {
    assert.ok(
      unavailableState.includes("Não foi possível carregar sua prova agora."),
    )
    assert.doesNotMatch(unavailableState, /Cadastrar prova|openExamModal/)
  })

  it("DashboardLayout escuta o evento e abre o modal do concurso ativo", () => {
    assert.ok(
      layout.includes(
        'window.addEventListener("open-dashboard-exam-modal", handleOpenExamModal)',
      ),
    )
    assert.ok(layout.includes("const handleOpenExamModal = () => setIsExamModalOpen(true)"))
    assert.ok(layout.includes("initialData={snapshot?.activeTarget}"))
    assert.ok(
      layout.includes(
        'key={`${isExamModalOpen}-${snapshot?.activeTarget?.exam_date ?? "sem-prova"}`}',
      ),
    )
  })

  it("modal e action são o fluxo genérico de cadastro/edição existente", () => {
    assert.ok(modal.includes('"Editar Data da Prova" : "Cadastrar Data da Prova"'))
    assert.ok(modal.includes("saveUserExamAction({"))
    // Salva no concurso ativo e cria um se ainda não houver.
    assert.ok(action.includes('.eq("is_active", true)'))
    assert.ok(action.includes("exam_date: input.examDate"))
  })
})
