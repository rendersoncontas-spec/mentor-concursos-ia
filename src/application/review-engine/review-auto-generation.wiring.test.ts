// ============================================================================
// P1 item 6 — wiring da geração automática e da tela que não trava.
//
// O comportamento da geração é testado executando em auto-review.test.ts e o
// agendamento em fsrs-scheduler.test.ts. Aqui ficam as ligações que só
// existem em Server Actions/componentes (exigem contexto do Next): quem
// chama a geração, em que condição, e as proteções contra o modal preso em
// "Carregando…" da auditoria de 21/12/2026.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

function read(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), "utf-8")
}

describe("P1 item 6 — quem gera revisão automaticamente", () => {
  it("sessão de estudo salva gera; replay e sessão de revisão não", () => {
    const src = read("src/application/study-session/study-session.action.ts")
    assert.match(src, /ensureAutoReview\(/)
    assert.match(src, /!result\.idempotentReplay/)
    assert.match(src, /studySource !== "REVIEW"/)
    assert.match(src, /wrongCount: totals\.wrong/)
  })

  it("simulado manual só gera na criação e só matéria com erro", () => {
    const src = read("src/application/simulados/simulado-records.actions.ts")
    assert.match(src, /ensureAutoReviews\(/)
    assert.match(src, /if \(!input\.id\)/)
    assert.match(src, /Number\(s\.wrongCount\) > 0/)
  })

  it("simulado interno só gera na finalização real, a partir dos erros", () => {
    const src = read("src/application/simulados/simulados.actions.ts")
    assert.match(src, /ensureAutoReviews\(/)
    assert.match(src, /outcome\.status === "FINALIZED"/)
    assert.match(src, /c\.answered && c\.isCorrect === false/, "em branco não é erro")
  })

  it("a migração da origem DISCIPLINE existe e é idempotente", () => {
    const sql = read("supabase/migrations/20261222_p1_review_discipline_source.sql")
    assert.match(sql, /drop constraint if exists review_items_source_type_check/)
    assert.match(sql, /'EDITAL_TOPIC', 'EDITAL_SUBTOPIC', 'DISCIPLINE'/)
  })
})

describe("P1 item 6 — 'Bom' agenda para dia futuro, conforme o botão", () => {
  it("passos de (re)aprendizagem são diários, não em minutos", () => {
    const src = read("src/infrastructure/reviews/fsrs-scheduler.ts")
    assert.match(src, /learning_steps: \["1d", "1d"\]/)
    assert.match(src, /relearning_steps: \["1d", "1d"\]/)
  })
})

describe("P1 item 6 — tela atualiza sem reload e sem travar em carregamento", () => {
  it("modal: load tem catch/finally e não depende da identidade do callback", () => {
    const src = read("src/features/reviews/components/review-session-modal.tsx")
    assert.match(src, /onOpenChangeRef/, "callback inline do pai não recarrega a sessão")
    const loadStart = src.indexOf("const load = useCallback")
    const loadEnd = src.indexOf("useEffect", loadStart)
    const load = src.slice(loadStart, loadEnd)
    assert.match(load, /try \{/)
    assert.match(load, /catch \{/)
    assert.match(load, /finally \{[^}]*setLoading\(false\)/)
    assert.match(load, /\[itemId, reviewRef\]/, "load estável entre renders do pai")
  })

  it("modal: responder/encerrar têm catch (throw não prende a tela)", () => {
    const src = read("src/features/reviews/components/review-session-modal.tsx")
    assert.match(src, /Não foi possível registrar a resposta/)
    assert.match(src, /Não foi possível encerrar a sessão/)
    assert.match(src, /Não foi possível carregar a revisão/)
  })

  it("lista: refresh tem catch e o texto anuncia a geração automática", () => {
    const src = read("src/features/reviews/components/reviews-view.tsx")
    assert.match(src, /Não foi possível atualizar as revisões/)
    assert.equal(src.includes("Nada é agendado automaticamente"), false)
    assert.match(src, /entram automaticamente na revisão, vencendo no dia/)
  })
})
