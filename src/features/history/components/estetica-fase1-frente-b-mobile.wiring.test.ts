// ============================================================================
// Estética Fase 1 — frente B: estouros mobile por tela (itens 5–8).
// Por inspeção de fonte, no padrão dos wiring tests do repo: trava as classes
// que impedem fileiras nowrap, calendários espremidos, tabelas sem min-w e
// rolagem aninhada de voltarem no celular. Desktop denso preservado via sm:.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const activeCycle = read("src/features/study-cycle/components/active-cycle-panel.tsx")
const cyclesView = read("src/features/study-cycle/components/study-cycles-view.tsx")
const createCycle = read("src/features/study-cycle/components/create-cycle-modal.tsx")
const editCycle = read("src/features/study-cycle/components/edit-cycle-modal.tsx")
const historyView = read("src/features/history/components/history-view.tsx")
const historyCalendar = read("src/features/history/components/study-calendar.tsx")
const weekly = read("src/features/planejamento/components/weekly-planning-view.tsx")
const planningView = read("src/features/planejamento/components/planning-view.tsx")
const planningCalendar = read(
  "src/features/planejamento/components/study-calendar-view.tsx",
)
const reviews = read("src/features/reviews/components/reviews-view.tsx")
const biblioteca = read("src/features/biblioteca/components/biblioteca-view.tsx")
const edital = read("src/features/edital/components/edital-accordion.tsx")
// Fase 4D (qualidade): helpers e subcomponentes saíram da view para
// arquivos irmãos; a trava lê o conjunto inteiro (format + view +
// sections) com exatamente as mesmas asserções de antes da extração.
const statistics = [
  "src/features/statistics/components/statistics-center-format.ts",
  "src/features/statistics/components/statistics-center-view.tsx",
  "src/features/statistics/components/statistics-center-sections.tsx"
].map(read).join("\n")
const ranking = read("src/features/ranking/components/ranking-view.tsx")
const planos = read("src/features/planos/components/planos-view.tsx")
const disciplineDetail = read(
  "src/features/disciplines/components/discipline-detail-view.tsx",
)
const subscription = read("src/features/subscription/components/subscription-view.tsx")

describe("Estética Fase 1 frente B — item 5: fileiras de botões quebram", () => {
  it("ações do ciclo ativo e Iniciar/Pular não estouram", () => {
    assert.ok(activeCycle.includes('className="flex flex-wrap items-center gap-1"'))
    assert.ok(
      activeCycle.includes(
        'className="mt-auto flex flex-col gap-2 pt-1 sm:flex-row sm:items-center"',
      ),
    )
  })

  it("detalhe do ciclo, rodapé de revisões e toolbar da biblioteca quebram", () => {
    assert.ok(
      cyclesView.includes(
        'className="flex flex-wrap items-center justify-between gap-2"',
      ),
    )
    assert.ok(reviews.includes('className="flex flex-wrap items-center gap-2"'))
    assert.ok(biblioteca.includes('className="flex flex-wrap items-center gap-2"'))
  })

  it("legenda da semana quebra e grade vira lista por dia abaixo de sm", () => {
    assert.ok(weekly.includes("flex flex-wrap items-center justify-between"))
    assert.ok(weekly.includes("grid grid-cols-1"))
    assert.ok(weekly.includes("sm:min-w-[720px] sm:grid-cols-7"))
    assert.ok(!weekly.includes("grid grid-cols-7 min-w-[720px]"))
  })

  it("form de adicionar disciplina do edital tem min-w-0 no input", () => {
    assert.ok(edital.includes("min-w-0 flex-1"))
    assert.ok(edital.includes("max-sm:basis-full"))
  })

  it("segmentado de período e abas do ranking rolam na horizontal", () => {
    assert.ok(statistics.includes("max-w-full items-center overflow-x-auto"))
    assert.ok(ranking.includes("max-w-full items-center self-start overflow-x-auto"))
  })

  it("modal de detalhes do plano usa p-4 no mobile e sem FECHAR duplicado", () => {
    // Fase 2 padronizou o respiro do modal em p-4 (antes sm:p-8 no desktop);
    // a A4 alinhou ao token p-4 sm:p-6. A garantia da Fase 1 é o p-4 no
    // celular, que continua — o sm:p-6 é só o respiro maior no desktop.
    assert.ok(planos.includes("space-y-4 bg-slate-900 p-4 sm:p-6 text-white"))
    assert.ok(planos.includes("space-y-5 bg-background p-4 sm:p-6"))
    assert.ok(!planos.includes("FECHAR"))
  })
})

describe("Estética Fase 1 frente B — item 6: calendários compactos no mobile", () => {
  it("histórico: número, pontos e tempo abaixo de sm, detalhe no toque", () => {
    // Auditoria visual 29/12/2026: célula mais compacta
    // (min-h-14/sm:min-h-[104px]) e o TEMPO do dia visível também no
    // celular, de propósito — só atividades/questões seguem escondidas
    // abaixo de sm, com o detalhe completo no toque.
    assert.ok(historyCalendar.includes("min-h-14 sm:min-h-[104px]"))
    assert.ok(
      historyCalendar.includes(
        'className="flex items-center gap-1 truncate text-[11px] font-semibold tabular-nums text-foreground"',
      ),
    )
    assert.ok(
      historyCalendar.includes(
        'className="hidden text-[11px] font-semibold text-foreground sm:flex sm:items-center sm:gap-1 sm:truncate"',
      ),
    )
    assert.ok(historyCalendar.includes("setSelectedDate(dayStr)"))
    assert.ok(historyCalendar.includes('aria-label="Mês anterior"'))
    assert.ok(historyCalendar.includes('aria-label="Próximo mês"'))
  })

  it("planejamento: célula baixa, ponto de intensidade e detalhe no toque", () => {
    assert.ok(planningCalendar.includes("h-14 cursor-pointer"))
    assert.ok(planningCalendar.includes("sm:h-28"))
    assert.ok(planningCalendar.includes("rounded-full sm:hidden"))
    assert.ok(planningCalendar.includes("setSelectedDayDetail"))
  })
})

describe("Estética Fase 1 frente B — item 7: tabelas com min-w e rolagem própria", () => {
  it("detalhe da disciplina (11 e 9 colunas)", () => {
    assert.ok(disciplineDetail.includes("min-w-[720px]"))
    assert.ok(disciplineDetail.includes("min-w-[640px]"))
    assert.ok(disciplineDetail.includes("overflow-x-auto"))
  })

  it("edital (8 colunas) e assinatura (8 colunas) com nowrap", () => {
    assert.ok(edital.includes("min-w-[720px]"))
    assert.ok(edital.includes("whitespace-nowrap px-3 py-2.5"))
    assert.ok(subscription.includes("min-w-[720px]"))
    assert.ok(subscription.includes("whitespace-nowrap px-4 py-3"))
  })

  it("Eu×Eu e Horários das estatísticas", () => {
    // Eu × Eu compacto (30/12/2026): a tabela min-w-[720px] com rolagem
    // foi substituída por grade responsiva sem largura mínima (trava
    // própria em eu-x-eu-compacto-20261230.wiring.test.ts); Horários
    // mantém a tabela larga com rolagem própria.
    assert.ok(!statistics.includes("min-w-[720px]"))
    assert.ok(statistics.includes("min-w-[640px]"))
    assert.ok(
      statistics.includes(
        "lg:grid-cols-[minmax(0,1.5fr)_repeat(7,minmax(0,1fr))]",
      ),
    )
  })
})

describe("Estética Fase 1 frente B — item 8: popover e rolagem aninhada", () => {
  it("popover de filtros do histórico tem teto de altura e rolagem", () => {
    assert.ok(historyView.includes("max-h-[70dvh]"))
    assert.ok(historyView.includes("overflow-y-auto overscroll-contain"))
    assert.ok(historyView.includes("w-[min(360px,calc(100vw-2rem))]"))
  })

  it("modal de ciclo: listas internas só rolam a partir de sm", () => {
    assert.ok(createCycle.includes("sm:max-h-48 sm:overflow-y-auto"))
    assert.ok(createCycle.includes("sm:max-h-72 sm:overflow-y-auto"))
    assert.ok(editCycle.includes("sm:max-h-80 sm:overflow-y-auto"))
    assert.ok(!createCycle.includes('className="max-h-48 overflow-y-auto'))
    assert.ok(!editCycle.includes('className="space-y-2 max-h-80 overflow-y-auto'))
  })

  it("sequência do planejamento sem rolagem interna no mobile", () => {
    assert.ok(planningView.includes("sm:max-h-[420px] sm:overflow-y-auto"))
    assert.ok(!planningView.includes("max-h-[420px] overflow-y-auto"))
  })

  it("listas internas das estatísticas sem rolagem vertical no mobile", () => {
    assert.ok(statistics.includes("overflow-x-auto sm:max-h-96 sm:overflow-auto"))
    assert.ok(statistics.includes("sm:max-h-56 sm:overflow-auto"))
  })
})
