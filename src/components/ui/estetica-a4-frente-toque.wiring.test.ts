// ============================================================================
// Fase A4, frente 2 (piso de toque, inputs crus e heatmap no toque) —
// 22/12/2026. Por inspeção de fonte, no padrão dos wiring tests do repo:
// trava as classes de piso (40px só abaixo de md) e de fonte anti-zoom do
// iOS (text-base no celular) nos pontos crus corrigidos, e a interação do
// heatmap (botão por dia com rótulo, detalhe no toque/foco, rolagem
// rotulada preservada). Não trava pixel.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const button = read("src/components/ui/button.tsx")
const input = read("src/components/ui/input.tsx")
const select = read("src/components/ui/select.tsx")
const dialog = read("src/components/ui/dialog.tsx")
const command = read("src/components/ui/command.tsx")
const heatmap = read("src/features/statistics/components/statistics-charts.tsx")
// Fase 4D (qualidade): os widgets saíram do catálogo para arquivos
// irmãos por grupo; a trava lê o conjunto inteiro (helpers + widgets +
// registro) com exatamente as mesmas asserções de antes da extração.
const catalog = [
  "src/features/dashboard/components/dashboard-widget-shared.ts",
  "src/features/dashboard/components/dashboard-widgets-tempo.tsx",
  "src/features/dashboard/components/dashboard-widgets-questoes.tsx",
  "src/features/dashboard/components/dashboard-widgets-materias.tsx",
  "src/features/dashboard/components/dashboard-widget-calendario.tsx",
  "src/features/dashboard/components/dashboard-widget-catalog.tsx"
].map(read).join("\n")

const rawPoints: Record<string, string> = {
  account: read("src/features/profile/components/account-settings-modal.tsx"),
  history: read("src/features/history/components/history-view.tsx"),
  conquistas: read("src/features/conquistas/components/conquistas-view.tsx"),
  disciplines: read("src/features/disciplines/components/disciplines-view.tsx"),
  disciplineDetail: read("src/features/disciplines/components/discipline-detail-view.tsx"),
  disciplinePopover: read("src/features/study-session/components/discipline-popover.tsx"),
  simulados: read("src/features/simulados/components/simulados-view.tsx"),
  performance: read("src/features/simulados/components/study-performance-section.tsx"),
  admin: read("src/features/admin/components/admin-dashboard-view.tsx"),
  importHistory: read("src/features/importacao/components/import-history-modal.tsx"),
  pedirEdital: read("src/features/editais/components/pedir-edital-view.tsx"),
  editalImporter: read("src/features/edital-importer/components/edital-importer.tsx"),
  sticky: read("src/features/dashboard/components/sticky-notes-widget.tsx"),
  reminders: read("src/features/dashboard/components/reminders-widget.tsx"),
  mentorChat: read("src/features/mentor/components/mentor-chat-panel.tsx"),
  login: read("src/features/auth/components/login-form.tsx"),
  planningWizard: read("src/features/planejamento/components/planning-wizard-modal.tsx"),
  weekly: read("src/features/planejamento/components/weekly-planning-view.tsx"),
  studyCalendar: read("src/features/planejamento/components/study-calendar-view.tsx"),
}

// Index signature: acesso por colchetes com guarda de undefined (tsc).
const point = (name: string): string => {
  const src = rawPoints[name]
  assert.ok(src, `${name}: arquivo não lido`)
  return src
}

describe("A4 frente toque — bases mantêm o piso da Fase 1", () => {
  it("Button/Input/Select/Dialog com piso de 40px só abaixo de md", () => {
    assert.ok(button.includes("max-md:min-h-10"))
    assert.ok(button.includes("max-md:min-w-10"))
    assert.ok(input.includes("max-md:min-h-10"))
    assert.ok(select.includes("max-md:min-h-10"))
    assert.ok(dialog.includes("max-md:h-10 max-md:w-10"))
  })

  it("fontes editáveis em text-base no celular (sem zoom do iOS)", () => {
    assert.ok(input.includes("text-base"))
    assert.ok(input.includes("sm:text-sm"))
    assert.ok(select.includes("text-base sm:text-sm"))
    assert.ok(command.includes("text-base sm:text-sm"))
  })

  it("item do Command (lista de busca) com piso de toque", () => {
    assert.match(command, /py-1\.5 text-sm outline-none max-md:min-h-10/)
  })
})

describe("A4 frente toque — heatmap de atividade utilizável no toque", () => {
  it("cada dia é botão com rótulo de dia e valor, não div só com title", () => {
    assert.ok(heatmap.includes("data-heatmap-date={d}"))
    assert.ok(heatmap.includes("aria-label={label}"))
    assert.ok(heatmap.includes("aria-pressed={isSelected}"))
    assert.match(heatmap, /min de estudo[\s\S]*?sem estudo/)
    assert.doesNotMatch(heatmap, /onMouseEnter=\{\(\) => setHover\(\{ date: d, minutes \}\)\}\s+onMouseLeave=\{\(\) => setHover\(null\)\}\s+title=/)
  })

  it("tocar ou focar fixa o detalhe do dia (não só hover)", () => {
    assert.ok(heatmap.includes("const detail = hover ?? selected"))
    assert.ok(heatmap.includes('aria-live="polite"'))
    assert.match(heatmap, /onClick=\{\(\) => \{\s+setSelected/)
    assert.match(heatmap, /onFocus=\{\(\) => \{\s+setSelected/)
  })

  it("alvo tocável maior que o quadradinho visual e rolagem rotulada preservada", () => {
    assert.ok(heatmap.includes("h-[22px] w-[22px]"))
    assert.ok(
      heatmap.includes(
        'role="region" aria-label="Calendário de atividade (rolagem horizontal)" tabIndex={0}',
      ),
    )
    assert.ok(heatmap.includes("overflow-x-auto"))
  })

  it("teclado: um ponto de tabulação na grade e setas entre dias/semanas", () => {
    assert.ok(heatmap.includes("tabIndex={(focusedDate ?? lastDate) === d ? 0 : -1}"))
    // Fase 4C: setas viraram mapa de deltas (dia/semana), mesma navegação.
    assert.ok(heatmap.includes("ArrowDown: 1,"))
    assert.ok(heatmap.includes("ArrowUp: -1,"))
    assert.ok(heatmap.includes("ArrowRight: 7,"))
    assert.ok(heatmap.includes("ArrowLeft: -7,"))
    assert.ok(heatmap.includes("const delta = deltaByKey[e.key] ?? 0"))
  })
})

describe("A4 frente toque — registro diário e calendário do dashboard", () => {
  it("quadradinhos da Constância são botões que abrem o detalhe do dia", () => {
    assert.ok(catalog.includes("const openDay = (date?: string)"))
    assert.ok(catalog.includes("onClick={() => openDay(day?.date)}"))
    assert.ok(catalog.includes("onClick={() => openDay(day.date)}"))
    assert.equal(catalog.split("DayDetailModal open={detailOpen}").length - 1, 2)
    assert.match(catalog, /min de estudo[\s\S]*?sem estudo/)
  })

  it("navegação de mês e ações do cabeçalho com piso de 40px no celular", () => {
    assert.equal(catalog.split("max-md:h-10 max-md:w-10").length - 1, 3)
    assert.ok(catalog.includes("max-md:min-h-10 max-md:px-2"))
  })

  it("dia sem estudo anuncia o valor e a ação no rótulo", () => {
    assert.ok(catalog.includes("sem estudo registrado. Toque para registrar estudo"))
  })
})

describe("A4 frente toque — botões/inputs/selects crus fora das bases", () => {
  it("campos crus com text-base no celular e piso de 40px", () => {
    const fieldFiles = [
      "account", "history", "conquistas", "disciplines", "simulados", "admin",
      "importHistory", "pedirEdital", "editalImporter", "sticky", "mentorChat",
      "weekly", "studyCalendar",
    ]
    for (const name of fieldFiles) {
      assert.ok(rawPoints[name]?.includes("text-base sm:text-"), `${name}: sem fonte anti-zoom`)
    }
    for (const [name, src] of Object.entries(rawPoints)) {
      assert.ok(
        src.includes("max-md:min-h-10") || src.includes("max-md:h-10"),
        `${name}: sem piso de toque`,
      )
    }
  })

  it("nenhum campo cru corrigido volta a text-xs/text-[13px] sem text-base", () => {
    assert.doesNotMatch(point("account"), /px-3 text-xs"/)
    assert.doesNotMatch(point("history"), /px-2\.5 text-\[13px\] border/)
    assert.doesNotMatch(point("importHistory"), /px-3 text-xs border/)
    assert.doesNotMatch(point("pedirEdital"), /border-primary text-xs font-semibold/)
    assert.doesNotMatch(point("mentorChat"), /py-2 text-sm text-foreground/)
  })

  it("botões de ícone crus com alvo de 40px no celular", () => {
    assert.ok(point("history").includes("max-md:h-10 max-md:w-10"))
    assert.ok(point("reminders").includes("max-md:h-10 max-md:w-10"))
    assert.ok(point("disciplineDetail").includes("max-md:h-10 max-md:w-10"))
    assert.ok(point("editalImporter").includes("max-md:h-10 max-md:w-10"))
  })

  it("paleta de cores das notas com área de toque expandida sem inflar o ponto", () => {
    assert.ok(point("sticky").includes("max-md:after:-inset-3"))
  })
})
