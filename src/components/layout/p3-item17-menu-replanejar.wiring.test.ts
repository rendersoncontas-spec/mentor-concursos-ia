// ============================================================================
// P3 item 17 — menu em português + modal Replanejar.
// Por inspeção de fonte, no padrão dos wiring tests do repo.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const sidebar = readFileSync("src/components/layout/sidebar.tsx", "utf8")
const header = readFileSync("src/components/layout/header.tsx", "utf8")
const planningView = readFileSync(
  "src/features/planejamento/components/planning-view.tsx",
  "utf8",
)
const wizard = readFileSync(
  "src/features/planejamento/components/planning-wizard-modal.tsx",
  "utf8",
)
const rankingView = readFileSync(
  "src/features/ranking/components/ranking-view.tsx",
  "utf8",
)

describe("P3 item 17 — menu principal em português", () => {
  it("rótulos do menu sem mistura de inglês", () => {
    for (const label of [
      "Início",
      "Disciplinas",
      "Ciclos",
      "Planejamento",
      "Revisões",
      "Histórico",
      "Estatísticas",
      "Concursos",
      "Biblioteca",
      "Conquistas",
    ]) {
      assert.match(sidebar, new RegExp(`label: "${label}"`), `menu deve ter "${label}"`)
    }
    assert.doesNotMatch(sidebar, /label: "(Home|Cycles|Reviews|History|Dashboard|Settings)"/)
  })

  it("destinos do menu preservados", () => {
    for (const href of [
      "/dashboard",
      "/disciplines",
      "/ciclos",
      "/planejamento",
      "/dashboard/reviews",
      "/dashboard/history",
      "/estatisticas",
      "/ranking",
    ]) {
      assert.match(sidebar, new RegExp(`href: "${href.replace(/\//g, "\\/")}"`))
    }
  })

  it("avatar do header com texto alternativo em português", () => {
    // Fase 3E: alt com o nome padronizado (mesma fonte das outras telas)
    assert.match(header, /alt=\{`Foto de \$\{displayName\}`\}/)
    assert.doesNotMatch(header, /alt="User"/)
  })
})

describe("P3 item 17 — modal Replanejar abre, fecha e reabre limpo", () => {
  it("botão Replanejar abre o assistente em modo edit com o mesmo nome", () => {
    assert.match(planningView, /setWizardTitle\("Replanejar"\)/)
    assert.match(planningView, /onClick=\{openEditWizard\}/)
  })

  it("cada abertura reseta passo, erro e busca (só na transição fechado -> aberto)", () => {
    // Fase 4C: remount por key na transição fechado<->aberto em vez de
    // reset com setState em efeito (wasOpenRef saiu). Cada abertura nasce
    // do buildPlanningWizardOpenState, passo 1, sem erro e sem busca.
    assert.match(wizard, /key=\{props\.open \? "aberto" : "fechado"\}/)
    assert.match(wizard, /useState\(\(\) => buildPlanningWizardOpenState\(mode, initialBlocks\)\)/)
    assert.match(wizard, /useState<1 \| 2 \| 3 \| 4>\(1\)/)
    assert.match(wizard, /useState<string \| null>\(null\)/)
    assert.match(wizard, /const \[searchTerm, setSearchTerm\] = useState\(""\)/)
  })

  it("título e descrição reais do Dialog", () => {
    assert.match(wizard, /<DialogTitle/)
    assert.match(wizard, /<DialogDescription/)
  })

  it("não fecha durante o salvamento e tem Cancelar no rodapé", () => {
    assert.match(wizard, /if \(!nextOpen && isSaving\) return/)
    assert.match(wizard, /onOpenChange=\{handleOpenChange\}/)
    assert.match(wizard, />\s*Cancelar\s*</)
  })

  it("erro de salvamento continua visível e acionável", () => {
    assert.match(wizard, /saveError &&/)
    assert.match(wizard, /Tentar novamente/)
  })
})

describe("P3 item 17 — ranking sem comparação absurda", () => {
  it("sem linguagem de liderança para participante único", () => {
    assert.doesNotMatch(rankingView, /message = "Você é o líder absoluto/)
    assert.match(rankingView, /único participante neste período/)
    assert.match(rankingView, /participationNotice\(/)
    assert.match(rankingView, /averageMultiplierLabel\(/)
  })
})
