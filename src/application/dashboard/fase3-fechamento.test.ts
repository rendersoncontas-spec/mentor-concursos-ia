import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

// Fase 3 (fechamento, 25/12/2026) — resíduos das 5 frentes.
// Fase 4 (fechamento): travas de widgets leem o conjunto de arquivos.
// 2) Marcos listava só 2 itens com contador "3 / 4" no widget estreito;
// 4) semana do Dashboard sem teto (>= início) divergia de Estatísticas;
// 5) goals.*.percentage do snapshot travado em 100%.

describe("fase3 fechamento — dashboard", () => {
  it("Marcos lista todos os itens do contador, sem corte por largura", () => {
    // Fase 4D: widgets divididos em arquivos irmãos; a trava lê o conjunto.
    const catalog = [
      "dashboard-widget-catalog.tsx",
      "dashboard-widgets-tempo.tsx",
      "dashboard-widgets-questoes.tsx",
      "dashboard-widgets-materias.tsx",
      "dashboard-widget-calendario.tsx",
      "dashboard-widget-shared.ts",
    ]
      .map((f) => readFileSync(`src/features/dashboard/components/${f}`, "utf8"))
      .join("\n")
    assert.doesNotMatch(catalog, /badges\.slice\(0, colSpan/)
    assert.match(catalog, /\{badges\.map\(\(b, idx\) => \(/)
    assert.match(catalog, /badges\.filter\(\(b\) => b\.unlocked\)\.length\} \/ \$\{badges\.length\}/)
  })

  it("semana é janela fechada início..início+6, igual a Estatísticas", () => {
    const service = readFileSync("src/application/dashboard/dashboard.service.ts", "utf8")
    assert.match(service, /weekWindow: true/)
    assert.match(
      service,
      /dateKey >= weekRange\.mondayKey && dateKey <= weekRange\.sundayKey/,
    )
    assert.match(service, /inWeekWindow\(a\.answered_at \|\| a\.created_at\)/)
    assert.match(service, /inWeekWindow\(session\.started_at\)/)
  })

  it("metas do snapshot sem teto de 100% na fonte (só a barra satura)", () => {
    const service = readFileSync("src/application/dashboard/dashboard.service.ts", "utf8")
    assert.doesNotMatch(service, /Math\.min\(100, Math\.round\(\(weekly/)
    assert.match(service, /Math\.round\(\(weeklyQuestions \/ targetQuestions\) \* 100\)/)
    assert.match(service, /Math\.round\(\(weeklyRevisions \/ targetRevisions\) \* 100\)/)
    assert.match(service, /Math\.round\(\(weeklyStudyDays \/ targetDays\) \* 100\)/)
  })

  it("textos de comparação em pt-BR, sem 'vs' exibido ao usuário", () => {
    const engine = readFileSync(
      "src/application/study-analytics/engine/stats-engine.ts",
      "utf8",
    )
    const view = readFileSync(
      "src/features/statistics/components/statistics-center-view.tsx",
      "utf8",
    )
    const labels = readFileSync("src/features/statistics/lib/statistics-trend-labels.ts", "utf8")
    for (const src of [engine, view, labels]) {
      assert.doesNotMatch(src, /"[^"\n]* vs [^"\n]*"/)
      assert.doesNotMatch(src, /`[^`\n]* vs [^`\n]*`/)
    }
    assert.match(labels, /em relação à 1ª metade/)
  })
})
