// ============================================================================
// Estética Fase 2 — frente B: ordem e espaçamento (disciplinas, planejamento,
// histórico, revisões e ciclos). Por inspeção de fonte, no padrão dos wiring
// tests do repo: trava tokens únicos, faixas de métricas, ordem das ações e
// a remoção do conteúdo morto (mini-calendário de agosto).
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const disciplines = read("src/features/disciplines/components/disciplines-view.tsx")
const disciplineDetail = read(
  "src/features/disciplines/components/discipline-detail-view.tsx",
)
const editDiscipline = read(
  "src/features/disciplines/components/edit-discipline-modal.tsx",
)
const planning = read("src/features/planejamento/components/planning-view.tsx")
const daily = read("src/features/planejamento/components/daily-planning-view.tsx")
const weekly = read("src/features/planejamento/components/weekly-planning-view.tsx")
const wizard = read("src/features/planejamento/components/planning-wizard-modal.tsx")
const history = read("src/features/history/components/history-view.tsx")
const reviews = read("src/features/reviews/components/reviews-view.tsx")
const activeCycle = read("src/features/study-cycle/components/active-cycle-panel.tsx")
const cycleCard = read("src/features/study-cycle/components/cycle-card.tsx")
const cyclesView = read("src/features/study-cycle/components/study-cycles-view.tsx")

describe("Estética Fase 2 frente B — tokens únicos", () => {
  it("seções em space-y-5 sem respiro inferior somado (pb-8/pb-12)", () => {
    assert.ok(disciplines.includes('className="space-y-5"'))
    assert.ok(!disciplines.includes("pb-8"))
    assert.ok(disciplineDetail.includes('className="space-y-5"'))
    assert.ok(!disciplineDetail.includes("pb-12"))
    assert.ok(!disciplineDetail.includes("space-y-6"))
    assert.ok(!planning.includes("space-y-6"))
    assert.ok(!weekly.includes("space-y-6"))
    assert.ok(!history.includes("space-y-6"))
    assert.ok(!reviews.includes("space-y-6"))
  })

  it("cartões p-4 rounded-lg no detalhe da disciplina", () => {
    assert.ok(disciplineDetail.includes("rounded-lg border bg-card p-4"))
    assert.ok(!disciplineDetail.includes("rounded-xl"))
    assert.ok(!disciplineDetail.includes("sm:p-6"))
  })
})

describe("Estética Fase 2 frente B — faixas de métricas", () => {
  it("detalhe, histórico, revisões e ciclo reusam MetricStrip compartilhado", () => {
    for (const src of [disciplineDetail, history, reviews, activeCycle]) {
      assert.ok(src.includes('from "@/components/ui/metric"'))
      assert.ok(src.includes("<MetricStrip"))
    }
    // Sem MetricStrip local sombreando o compartilhado no painel do ciclo.
    assert.ok(!activeCycle.includes("function MetricStrip"))
    assert.ok(!activeCycle.includes("grid-cols-3 sm:grid-cols-5"))
  })

  it("grade ímpar sem célula vazia: último item ocupa a linha no mobile", () => {
    // Garantia: o último item ímpar ocupa a linha inteira no mobile e
    // volta a 1 coluna no desktop — sem célula vazia. O padding da faixa
    // do dia acompanha a home compacta (abaixo de px-4/py-3).
    assert.ok(activeCycle.includes('className="col-span-2 lg:col-span-1"'))
    const last = daily.match(
      /"col-span-2 flex min-w-0 flex-col px-([\d.]+) py-([\d.]+) transition-colors sm:col-span-1"/,
    )
    assert.ok(last && Number(last[1]) <= 3 && Number(last[2]) <= 2)
    assert.ok(!daily.includes("grid-cols-3 sm:grid-cols-5"))
  })

  it("divisória 2×2 correta e número no mesmo tamanho (text-lg)", () => {
    assert.ok(daily.includes("max-sm:[&>*:nth-child(even)]:border-l"))
    assert.ok(daily.includes("max-sm:[&>*:nth-child(n+3)]:border-t"))
    assert.ok(planning.includes("text-lg font-semibold text-foreground tabular-nums"))
    assert.ok(!planning.includes("text-xl font-semibold"))
  })
})

describe("Estética Fase 2 frente B — cartões e linhas alinhados", () => {
  it("disciplinas e ciclo: h-full flex flex-col + mt-auto", () => {
    assert.ok(disciplines.includes("flex h-full flex-col rounded-lg"))
    assert.ok(disciplines.includes('className="mt-auto self-start"'))
    assert.ok(cycleCard.includes("flex h-full cursor-pointer flex-col"))
    assert.ok(cycleCard.includes("mt-auto flex items-center justify-between"))
    assert.ok(activeCycle.includes("mt-auto flex flex-col gap-2"))
    assert.ok(planning.includes("mt-auto w-full space-y-1.5"))
  })

  it("linha de revisão com texto flex-1 min-w-0 (ação em posição fixa)", () => {
    assert.ok(reviews.includes('<div className="min-w-0 flex-1">'))
    assert.ok(!reviews.includes("flex flex-wrap items-center justify-between gap-2 px-4 py-3"))
  })

  it("botões do dia não espremem o nome no mobile", () => {
    assert.ok(daily.includes("w-24 px-0 text-xs cursor-pointer justify-center sm:w-[110px]"))
    assert.ok(!daily.includes('className="h-8 w-[110px]'))
  })

  it("resumo do wizard sem item órfão", () => {
    assert.ok(wizard.includes("col-span-2 flex items-center justify-between gap-0.5 sm:col-span-1"))
  })
})

describe("Estética Fase 2 frente B — convenção de ações", () => {
  it("dia: Iniciar antes de Concluir", () => {
    const iniciar = daily.indexOf('"Continuar" : "Iniciar"')
    const concluir = daily.indexOf("Concluir\n                              </Button>")
    assert.ok(iniciar > -1 && concluir > iniciar)
  })

  it("planejamento: um caminho só, sem Editar ciclo duplicado", () => {
    assert.ok(!planning.includes("Editar ciclo"))
    assert.ok(planning.includes("Replanejar"))
    // Destrutivo separado e com peso menor; primário à direita.
    assert.ok(planning.lastIndexOf("Remover") < planning.indexOf("Recomeçar ciclo"))
    assert.ok(planning.indexOf("Recomeçar ciclo") < planning.lastIndexOf("Replanejar"))
  })

  it("primário à direita no histórico e no detalhe da disciplina", () => {
    assert.ok(history.indexOf("Filtros") < history.lastIndexOf("Adicionar estudo"))
    assert.ok(
      disciplineDetail.indexOf("targetName") <
        disciplineDetail.lastIndexOf("Adicionar Estudo"),
    )
  })

  it("revisões: Iniciar revisão é o primário, à direita da secundária", () => {
    assert.ok(reviews.indexOf("Adicionar tópico") < reviews.lastIndexOf("Iniciar revisão"))
  })

  it("rodapés de modal consistentes (gap-2, sem rounded-xl)", () => {
    assert.ok(daily.includes('<DialogFooter className="gap-2">'))
    assert.ok(!daily.includes("rounded-xl"))
    assert.ok(!wizard.includes("flex-col-reverse"))
    assert.ok(editDiscipline.includes('variant="ghost"'))
    assert.ok(editDiscipline.includes("text-destructive"))
  })
})

describe("Estética Fase 2 frente B — ordem e duplicações", () => {
  it("mini-calendário de agosto e checkboxes locais removidos da semana", () => {
    assert.ok(!weekly.includes("AGO."))
    assert.ok(!weekly.includes("02/08"))
    assert.ok(!weekly.includes("MINHAS AGENDAS"))
    assert.ok(!weekly.includes("activeAgendas"))
  })

  it("metas numa fonte visual só: cartão fora da aba Ciclo", () => {
    const occurrences = planning.split("<PlanningGoalsProgressCard").length - 1
    assert.equal(occurrences, 1)
  })

  it("donut com legenda, sem barra duplicando a distribuição", () => {
    assert.ok(!planning.includes("w-full h-3 rounded-full overflow-hidden flex"))
    assert.ok(planning.includes("Distribuição do ciclo"))
  })

  it("ações da sequência visíveis sem hover no toque", () => {
    assert.ok(planning.includes('isSelected ? "flex" : "flex lg:hidden"'))
  })
})

describe("Estética Fase 2 frente B — skeletons espelham o layout", () => {
  it("dia, histórico e ciclos usam animate-skeleton no lugar de spinner solto", () => {
    assert.ok(daily.includes("animate-skeleton"))
    assert.ok(history.includes("animate-skeleton"))
    assert.ok(cyclesView.includes("animate-skeleton"))
    assert.ok(!cyclesView.includes("Carregando seus ciclos de estudo…</p>\n        </div>"))
  })
})
