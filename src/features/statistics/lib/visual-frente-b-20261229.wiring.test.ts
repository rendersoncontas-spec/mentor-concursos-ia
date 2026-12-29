import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Auditoria visual 29/12/2026 — Frente B (dashboard/home, Estatísticas,
 * calendário, meta do dia, conquistas, ranking/pódio).
 *
 * Só densidade/toque/tabular/truncamento: nenhuma lógica muda. As decisões
 * do dono ficam travadas: calendário sem % na célula (média como está),
 * meta do dia oculta sem ciclo/plano vigente.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

const statsView = readSource("src/features/statistics/components/statistics-center-view.tsx")
const statsCharts = readSource("src/features/statistics/components/statistics-charts.tsx")
const timeline = readSource("src/features/statistics/components/statistics-timeline-section.tsx")
const ranking = readSource("src/features/ranking/components/ranking-view.tsx")
const conquistas = readSource("src/features/conquistas/components/conquistas-view.tsx")
const calendario = readSource("src/features/dashboard/components/dashboard-widget-calendario.tsx")
const goal = readSource("src/features/dashboard/components/daily-goal-card.tsx")
const historyCalendar = readSource("src/features/history/components/study-calendar.tsx")

describe("frente B — densidade (sem vazios grandes)", () => {
  it("Estatísticas, ranking, conquistas e histórico sem space-y-5/6 nem pb-8", () => {
    for (const src of [statsView, ranking, conquistas, historyCalendar]) {
      assert.ok(!src.includes('className="space-y-5"'))
      assert.ok(!src.includes('className="space-y-6"'))
    }
    assert.ok(!conquistas.includes("space-y-5 pb-8"))
    assert.ok(statsView.includes('className="space-y-3.5 print:space-y-3"'))
  })

  it("SectionCard mantém px-4 (MetricStrip -mx-4) e reduz só o respiro vertical", () => {
    assert.ok(statsCharts.includes("px-4 py-3 space-y-2.5"))
    assert.ok(!statsCharts.includes("py-6"))
  })

  it("tabelas de Estatísticas compactas (py-1.5) com números tabulares", () => {
    assert.ok(!statsView.includes("py-2.5 px-3"))
    assert.ok(statsView.includes("py-1.5 px-2.5 text-right tabular-nums"))
  })

  it("gráfico por matéria mais baixo no celular e eixos com cor do tema", () => {
    assert.ok(timeline.includes('className="h-52 w-full sm:h-72"'))
    assert.ok(timeline.includes('tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}'))
  })
})

describe("frente B — toque mínimo de 40px no celular", () => {
  it("filtros/abas/legenda de Estatísticas e ranking com max-md:min-h-10", () => {
    assert.ok(statsView.includes("max-md:min-h-10"))
    assert.ok(timeline.includes("max-md:min-h-10"))
    assert.ok(timeline.includes("max-md:h-10 max-md:w-10"))
    assert.ok(ranking.includes("max-md:min-h-10"))
    assert.ok(historyCalendar.includes("max-md:min-h-10"))
  })
})

describe("frente B — decisões do dono preservadas", () => {
  it("calendário da home sem % na célula, média como está", () => {
    assert.ok(calendario.includes("sem %"))
    assert.ok(calendario.includes("Média"))
    assert.ok(calendario.includes("max-w-full truncate"))
  })

  it("meta do dia continua oculta sem ciclo/plano vigente", () => {
    assert.ok(goal.includes("shouldShowDailyGoalCard"))
    assert.ok(goal.includes("return null"))
  })

  it("calendário do histórico mostra o tempo no celular, sem %", () => {
    assert.ok(historyCalendar.includes("min-h-14 sm:min-h-[104px]"))
    assert.ok(!historyCalendar.includes("min-h-[125px]"))
  })
})
