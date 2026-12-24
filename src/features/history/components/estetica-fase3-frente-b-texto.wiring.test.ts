// ============================================================================
// Estética Fase 3 — frente B: plurais, decimais pt-BR e texto legível.
// Telas: disciplinas, ciclos, planejamento, revisões e histórico.
// Por inspeção de fonte, no padrão dos wiring tests do repo, mais o
// comportamento do helper de pluralização nas contagens 0, 1 e 2.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { pluralize, pluralWord } from "../../../lib/plural.ts"

const read = (path: string) => readFileSync(path, "utf8")

const disciplines = read("src/features/disciplines/components/disciplines-view.tsx")
const disciplineDetail = read(
  "src/features/disciplines/components/discipline-detail-view.tsx",
)
const cycleCard = read("src/features/study-cycle/components/cycle-card.tsx")
const createCycle = read("src/features/study-cycle/components/create-cycle-modal.tsx")
const activeCycle = read("src/features/study-cycle/components/active-cycle-panel.tsx")
const cycleWidget = read(
  "src/features/study-cycle/components/intelligent-cycle-widget.tsx",
)
const daily = read("src/features/planejamento/components/daily-planning-view.tsx")
const planning = read("src/features/planejamento/components/planning-view.tsx")
const goals = read("src/features/planejamento/components/planning-goals-progress-card.tsx")
const wizard = read("src/features/planejamento/components/planning-wizard-modal.tsx")
const reviews = read("src/features/reviews/components/reviews-view.tsx")
const reviewSession = read("src/features/reviews/components/review-session-modal.tsx")
const history = read("src/features/history/components/history-view.tsx")
const historyCalendar = read("src/features/history/components/study-calendar.tsx")

const partitionFiles = [
  "src/features/disciplines/components/disciplines-view.tsx",
  "src/features/disciplines/components/discipline-detail-view.tsx",
  "src/features/disciplines/components/edit-discipline-modal.tsx",
  "src/features/study-cycle/components/active-cycle-panel.tsx",
  "src/features/study-cycle/components/create-cycle-modal.tsx",
  "src/features/study-cycle/components/cycle-card.tsx",
  "src/features/study-cycle/components/edit-cycle-modal.tsx",
  "src/features/study-cycle/components/intelligent-cycle-widget.tsx",
  "src/features/study-cycle/components/study-cycles-view.tsx",
  "src/features/planejamento/components/daily-planning-view.tsx",
  "src/features/planejamento/components/planning-goals-progress-card.tsx",
  "src/features/planejamento/components/planning-view.tsx",
  "src/features/planejamento/components/planning-wizard-modal.tsx",
  "src/features/planejamento/components/study-calendar-view.tsx",
  "src/features/planejamento/components/weekly-planning-view.tsx",
  "src/features/reviews/components/add-to-review-modal.tsx",
  "src/features/reviews/components/review-session-modal.tsx",
  "src/features/reviews/components/reviews-view.tsx",
  "src/features/history/components/history-view.tsx",
  "src/features/history/components/study-calendar.tsx",
]

describe("Estética Fase 3 frente B — plurais concordam em 0, 1 e 2", () => {
  it("helper: singular só no 1, plural no 0 e no 2", () => {
    assert.equal(pluralize(0, "sessão", "sessões"), "0 sessões")
    assert.equal(pluralize(1, "sessão", "sessões"), "1 sessão")
    assert.equal(pluralize(2, "sessão", "sessões"), "2 sessões")
    assert.equal(pluralWord(1, "Falta", "Faltam"), "Falta")
    assert.equal(pluralWord(2, "Falta", "Faltam"), "Faltam")
    assert.equal(pluralWord(1, "matéria organizada", "matérias organizadas"), "matéria organizada")
    assert.equal(pluralWord(0, "atrasada", "atrasadas"), "atrasadas")
    assert.equal(pluralWord(1, "respondida", "respondidas"), "respondida")
    assert.equal(pluralWord(1, "registro exibido", "registros exibidos"), "registro exibido")
    assert.equal(pluralWord(1, "concluída", "concluídas"), "concluída")
    assert.equal(pluralWord(1, "estudado", "estudados"), "estudado")
  })

  it("disciplinas e ciclos usam o helper nos particípios", () => {
    assert.ok(disciplines.includes('pluralWord(nextPriority.totalMinutes || 0, "estudado", "estudados")'))
    assert.ok(!disciplines.includes("} estudados"))
    assert.ok(cycleCard.includes('pluralWord(totalRoundsDone, "concluída", "concluídas")'))
    assert.ok(!cycleCard.includes("{totalRoundsDone} concluídas"))
    assert.ok(
      createCycle.includes(
        'pluralWord(selectedItems.length, "matéria organizada", "matérias organizadas")',
      ),
    )
    assert.ok(!createCycle.includes("{selectedItems.length} matérias organizadas"))
  })

  it('"Falta 1 min" nos três lugares (e no resumo da volta)', () => {
    for (const source of [daily, activeCycle, cycleWidget]) {
      assert.ok(source.includes('"Falta", "Faltam"'))
      assert.ok(!source.includes("Faltam ${"))
      assert.ok(!source.includes("` · Faltam "))
    }
    assert.ok(activeCycle.includes('pluralWord(Math.round(remainingRoundMinutes), "Falta", "Faltam")'))
    assert.ok(daily.includes('pluralWord(studied || 0, "estudado", "estudados")'))
    assert.ok(!daily.includes("min estudados"))
    assert.ok(!daily.includes("min planejados"))
  })

  it("revisões e histórico concordam", () => {
    assert.ok(reviews.includes('pluralWord(counts.overdue, "atrasada", "atrasadas")'))
    assert.ok(!reviews.includes("${counts.overdue} atrasadas"))
    assert.ok(reviewSession.includes('pluralWord(answered, "respondida", "respondidas")'))
    assert.ok(!reviewSession.includes("${done} respondidas"))
    assert.ok(history.includes('"registro exibido"'))
    assert.ok(history.includes('pluralWord(activeFilterCount, "ativo", "ativos")'))
    assert.ok(!history.includes("${activeFilterCount} ativos"))
    assert.ok(historyCalendar.includes('pluralize(daySessions.length, "sessão", "sessões")'))
    assert.ok(!historyCalendar.includes("${daySessions.length} sessões"))
  })
})

describe("Estética Fase 3 frente B — decimais em pt-BR", () => {
  it("páginas por hora com vírgula e singular no 1,0", () => {
    assert.ok(disciplineDetail.includes("formatPagesPerHour(statsPages, statsMinutes)"))
    assert.ok(disciplineDetail.includes('pluralWord(rounded === 1 ? 1 : 2, "página", "páginas")'))
    assert.ok(!disciplineDetail.includes("toFixed(1)} páginas"))
    const label = (1).toLocaleString("pt-BR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })
    assert.equal(`${label} página por hora`, "1,0 página por hora")
  })

  it("percentuais e médias exibidos usam vírgula, sem tocar em style", () => {
    assert.ok(disciplines.includes('value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })'))
    assert.ok(!disciplines.includes("${disc.accuracy}%"))
    assert.ok(planning.includes('toFixed(1).replace(".", ",")'))
    assert.ok(goals.includes('totalPercentage.toLocaleString("pt-BR"'))
    assert.ok(wizard.includes("(importanceMap[disc] ?? 2.5).toLocaleString(\"pt-BR\""))
    assert.ok(wizard.includes("(knowledgeMap[disc] ?? 2.5).toLocaleString(\"pt-BR\""))
    // Larguras de barra continuam com ponto (atributo, não texto).
    assert.ok(wizard.includes("style={{ width: `${(currentStep / 4) * 100}%` }}"))
  })
})

describe("Estética Fase 3 frente B — piso de fonte e acabamento", () => {
  it("nenhum text-[10px] resta na partição", () => {
    for (const path of partitionFiles) {
      assert.ok(!read(path).includes("text-[10px]"), path)
    }
  })

  it("conteúdo que era 11px subiu para text-xs", () => {
    assert.ok(wizard.includes('DialogDescription className="text-xs'))
    // Home compacta 2 (24/12/2026): piso de toque max-md:min-h-10 somado, text-xs mantido.
    assert.ok(daily.includes('className="h-7 max-md:min-h-10 px-2.5 text-xs font-semibold text-primary'))
    assert.ok(history.includes('<p className="text-xs text-muted-foreground truncate">'))
    assert.ok(reviewSession.includes('<span className="text-xs font-normal">{preview?.preview}</span>'))
  })

  it("truncate de nome ganha title e nowrap que estourava saiu", () => {
    assert.ok(cycleCard.includes("title={cycle.name}"))
    assert.ok(daily.includes("title={task.disciplineName}"))
    assert.ok(reviews.includes("title={reviewItemLabel(item)}"))
    assert.ok(!historyCalendar.includes("whitespace-nowrap text-base"))
    assert.ok(!disciplines.includes("flex-1 whitespace-nowrap"))
  })
})
