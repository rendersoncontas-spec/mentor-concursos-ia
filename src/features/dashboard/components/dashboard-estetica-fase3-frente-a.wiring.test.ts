// ============================================================================
// Fase 3 da estética (frente A — dashboard): plurais, decimais pt-BR e piso
// de fonte. Trava os textos corrigidos ("1 dia seguido", "1 resolvida esta
// semana", "Prova há 1 dia", calendário "1 dia", aria "tempo estudado: 1m"),
// o percentual com vírgula e a ausência de text-[10px] na partição.
//
// Mesmo padrão dos demais *.wiring.test.ts: sem harness de renderização
// React, lê o código-fonte real; o comportamento dos helpers puros
// (plural/formatPercentPtBr) é testado de verdade, com contagens 0, 1 e 2.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { pluralize, pluralWord } from "../../../lib/plural"
import { formatPercentPtBr, percentOrDash } from "../lib/widget-display"

function readPartitionFile(relativePath: string): string {
  return readFileSync(`src/features/dashboard/${relativePath}`, "utf8")
}

// Fase 4D (qualidade): os widgets saíram do catálogo para arquivos
// irmãos por grupo; a trava lê o conjunto inteiro (helpers + widgets +
// registro) com exatamente as mesmas asserções de antes da extração.
const catalog = [
  "components/dashboard-widget-shared.ts",
  "components/dashboard-widgets-tempo.tsx",
  "components/dashboard-widgets-questoes.tsx",
  "components/dashboard-widgets-materias.tsx",
  "components/dashboard-widget-calendario.tsx",
  "components/dashboard-widget-catalog.tsx"
].map(readPartitionFile).join("\n")
const targetSelector = readPartitionFile("components/target-selector-dropdown.tsx")

describe("Fase 3 frente A — plurais do dashboard concordam com 0, 1 e 2", () => {
  it("constância: 1 dia seguido (com espaço), 0/2 dias seguidos", () => {
    assert.equal(pluralWord(1, "dia seguido", "dias seguidos"), "dia seguido")
    assert.equal(pluralWord(0, "dia seguido", "dias seguidos"), "dias seguidos")
    assert.equal(pluralWord(2, "dia seguido", "dias seguidos"), "dias seguidos")
    // As duas variantes do widget (colSpan 1 e maior) usam o helper com
    // espaço explícito entre número e rótulo — nada de "1dias seguidos".
    const occurrences = catalog.match(/pluralWord\(streak, "dia seguido", "dias seguidos"\)/g) ?? []
    assert.equal(occurrences.length, 2)
    assert.doesNotMatch(catalog, />\s*dias seguidos\s*</)
  })

  it("questões: 1 resolvida esta semana, 0/2 resolvidas", () => {
    assert.equal(
      pluralWord(1, "resolvida esta semana", "resolvidas esta semana"),
      "resolvida esta semana",
    )
    assert.equal(
      pluralWord(0, "resolvida esta semana", "resolvidas esta semana"),
      "resolvidas esta semana",
    )
    assert.equal(pluralWord(2, "resolvida", "resolvidas"), "resolvidas")
    assert.match(catalog, /"resolvida esta semana", "resolvidas esta semana"/)
    assert.match(catalog, /\{pluralWord\(typeof achievedDisplay === "number" \? achievedDisplay : 0, "resolvida", "resolvidas"\)\}/)
    assert.doesNotMatch(catalog, /\{achievedDisplay\} resolvidas/)
  })

  it("seletor de concurso: Prova em/há 1 dia, 2 dias", () => {
    assert.equal(`Prova há ${pluralize(1, "dia", "dias")}`, "Prova há 1 dia")
    assert.equal(`Prova há ${pluralize(2, "dia", "dias")}`, "Prova há 2 dias")
    assert.equal(`Prova em ${pluralize(1, "dia", "dias")}`, "Prova em 1 dia")
    assert.match(targetSelector, /countdownStr = `Prova há \$\{pluralize\(Math\.abs\(target\.daysRemaining\), "dia", "dias"\)\}`/)
    assert.doesNotMatch(targetSelector, /Prova há \$\{Math\.abs\(target\.daysRemaining\)\} dias/)
  })

  it("calendário: stats do mês com 1 dia e aria sem 'estudados' colado", () => {
    assert.equal(pluralWord(1, "dia", "dias"), "dia")
    assert.match(catalog, /pluralWord\(monthlyStats\.daysStudied, "dia", "dias"\)/)
    assert.doesNotMatch(catalog, /daysStudied\}<\/strong> dias/)
    // "1m estudados" virou "tempo estudado: 1m" no aria-label e no title.
    assert.match(catalog, /tempo estudado: \$\{formatDurationMinutes\(mins\)\}/)
    assert.doesNotMatch(catalog, /\$\{formatDurationMinutes\(mins\)\} estudados/)
  })
})

describe("Fase 3 frente A — decimais pt-BR nos percentuais exibidos", () => {
  it("decimal com vírgula, inteiro sem casa decimal", () => {
    assert.equal(formatPercentPtBr(0), "0%")
    assert.equal(formatPercentPtBr(0.5), "0,5%")
    assert.equal(formatPercentPtBr(12.5), "12,5%")
    assert.equal(formatPercentPtBr(75), "75%")
    assert.equal(percentOrDash(12.5), "12,5%")
    assert.equal(percentOrDash(null), "—")
  })

  it("catálogo, seletor e detalhe do dia formatam o texto (não o style)", () => {
    assert.match(catalog, /formatPercentPtBr\(accuracy\)/)
    assert.match(catalog, /formatPercentPtBr\(progress\)/)
    assert.match(targetSelector, /formatPercentPtBr\(target\.editalProgress \?\? 0\)/)
    const dayDetail = readPartitionFile("components/day-detail-modal.tsx")
    assert.match(dayDetail, /formatPercentPtBr\(detail\.accuracy\)/)
    // Largura de barra continua com o número bruto.
    assert.match(catalog, /style=\{\{ width: `\$\{progressBarPct\}%` \}\}/)
  })
})

describe("Fase 3 frente A — piso de fonte e acabamento na partição", () => {
  it("nenhum text-[10px] nos arquivos do dashboard", () => {
    const files = [
      "components/dashboard-widget-catalog.tsx",
      "components/dashboard-widget-shared.ts",
      "components/dashboard-widgets-tempo.tsx",
      "components/dashboard-widgets-questoes.tsx",
      "components/dashboard-widgets-materias.tsx",
      "components/dashboard-widget-calendario.tsx",
      "components/dashboard-customization-modal.tsx",
      "components/manual-study-time-modal.tsx",
      "components/reminders-widget.tsx",
      "components/sticky-notes-widget.tsx",
      "components/target-selector-dropdown.tsx",
      "components/day-detail-modal.tsx",
      "components/dashboard-layout.tsx",
      "components/dashboard-widgets-grid.tsx",
      "components/dashboard-widgets-section.tsx",
      "components/dashboard-widgets-skeleton.tsx",
      "components/dashboard-dnd-context.tsx",
      "components/sortable-widget.tsx",
      "components/user-exam-modal.tsx",
      "components/weekly-goals-modal.tsx",
      "components/daily-message-banner.tsx",
      "lib/widget-display.ts",
    ]
    for (const file of files) {
      assert.doesNotMatch(readPartitionFile(file), /text-\[10px\]/, `${file} ainda tem text-[10px]`)
    }
  })

  it("linha de stats do calendário quebra em 320px (flex-wrap, sem nowrap)", () => {
    // Home compacta (22/12/2026): margem inferior enxuta (mb-1.5); a trava
    // é a garantia — quebra de linha + respiro curto — não a classe exata.
    assert.match(catalog, /flex flex-wrap items-center justify-center gap-x-1\.5 gap-y-0\.5 mb-(?:1\.5|2) text-xs/)
  })

  it("truncate ganha title com o texto completo", () => {
    assert.match(catalog, /className="truncate pr-2" title=\{item\.name\}/)
    assert.match(catalog, /title=\{disc\.name\}/)
    assert.match(catalog, /title=\{act\.discipline_name\}/)
    const reminders = readPartitionFile("components/reminders-widget.tsx")
    assert.match(reminders, /truncate text-foreground" title=\{item\.title\}/)
  })
})
