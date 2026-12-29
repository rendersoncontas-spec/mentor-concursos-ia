import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Auditoria visual 29/12/2026 — Frente C (modais, formulários,
 * ciclos/planejamento/study-plan, disciplinas/edital, simulados,
 * biblioteca, perfil/assinatura, onboarding, importação,
 * revisões/sessão de estudo).
 *
 * Só densidade/toque/zoom/foco/aria: nenhuma lógica muda. Desktop denso
 * preservado — os pisos de toque e a fonte de 16px valem só abaixo de
 * md/sm, como nos primitivos de components/ui.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

const register = readSource("src/features/study-session/components/study-register-modal.tsx")
const simulado = readSource("src/features/simulados/components/simulado-record-modal.tsx")
const account = readSource("src/features/profile/components/account-settings-modal.tsx")
const biblioteca = readSource("src/features/biblioteca/components/biblioteca-view.tsx")
const calendar = readSource("src/features/planejamento/components/study-calendar-view.tsx")
const cycleCard = readSource("src/features/study-cycle/components/cycle-card.tsx")
const importer = readSource("src/features/edital-importer/components/edital-importer.tsx")
const wizard = readSource("src/features/planejamento/components/planning-wizard-modal.tsx")

describe("frente C — inputs sem zoom no celular (fonte >= 16px)", () => {
  it("registro de estudo e simulado: text-xs do Input não apaga o text-base", () => {
    // cn() usa tailwind-merge: className text-xs substituía o text-base
    // anti-zoom do primitivo Input e o iOS ampliava a tela ao focar.
    assert.ok(register.includes("h-8 text-base sm:text-xs"))
    assert.ok(!register.includes('className="h-8 text-xs'))
    assert.ok(simulado.includes("h-10 sm:h-8 text-base sm:text-xs"))
    assert.ok(biblioteca.includes("text-base sm:text-sm"))
  })
})

describe("frente C — modais sem estourar no celular", () => {
  it("tetos de altura em dvh, não vh (barra do navegador mobile)", () => {
    for (const src of [register, simulado, importer]) {
      assert.ok(!/max-h-\[\d+vh\]/.test(src))
    }
    assert.ok(register.includes("max-h-[82dvh]"))
    assert.ok(importer.includes("max-h-[85dvh]"))
  })

  it("densidade: padding do modal menor no celular, desktop igual", () => {
    assert.ok(account.includes("overflow-y-auto p-4 sm:p-6"))
    assert.ok(account.includes("grid grid-cols-2 sm:grid-cols-3"))
  })
})

describe("frente C — toque mínimo de 40px e teclado", () => {
  it("ações de ícone da biblioteca e abas do perfil com alvo de 40px", () => {
    assert.ok(biblioteca.includes("max-md:h-10 max-md:w-10"))
    assert.ok(account.includes("py-2 max-md:min-h-10 rounded-lg text-xs"))
  })

  it("célula do calendário e card de ciclo operáveis por teclado", () => {
    assert.ok(calendar.includes("Ver detalhes de"))
    assert.ok(calendar.includes('e.key === "Enter"'))
    assert.ok(cycleCard.includes("Selecionar ciclo"))
  })

  it("sliders do wizard com nome acessível e alvo de toque", () => {
    assert.ok(wizard.includes("Importância de ${disc}"))
    assert.ok(wizard.includes("Conhecimento de ${disc}"))
    assert.ok(wizard.includes("accent-primary max-md:h-10"))
  })

  it("notificações do perfil são label clicável com checkbox de 20px", () => {
    assert.ok(account.includes("cursor-pointer hover:bg-muted/30"))
    assert.ok(account.includes("h-5 w-5 shrink-0 rounded accent-primary"))
  })
})
