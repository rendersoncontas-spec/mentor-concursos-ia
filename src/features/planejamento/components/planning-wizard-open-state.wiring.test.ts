// A2 frente 7 — wiring do assistente de planejamento.
// Por inspeção de fonte, no padrão dos wiring tests do repo: o modal
// reconstrói o estado a cada abertura, o create não lê preferências do
// plano atual, cancelar não persiste nada e o aviso é visível.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const wizard = readFileSync(
  "src/features/planejamento/components/planning-wizard-modal.tsx",
  "utf8",
)

describe("A2 frente 7 — assistente reabre limpo / reaproveita rotulado", () => {
  it("cada abertura reconstrói o formulário via buildPlanningWizardOpenState", () => {
    // Fase 4C: remount por abertura (key) + initializers do openState,
    // em vez de reconstruir com setState dentro de efeito.
    assert.match(wizard, /buildPlanningWizardOpenState\(mode, initialBlocks\)/)
    assert.match(wizard, /key=\{props\.open \? "aberto" : "fechado"\}/)
    assert.match(wizard, /useState<string\[\]>\(\s*openState\.selectedDisciplines/)
    assert.match(wizard, /useState\(openState\.weeklyHoursInput\)/)
    assert.match(wizard, /openNotice[^=]*= openState\.notice/)
  })

  it("create não lê preferências/localStorage do plano atual", () => {
    // A leitura de preferências salvas é exclusiva do Replanejar (edit).
    assert.match(wizard, /mode === "edit"\) \{[\s\S]*?getPlanningPreferencesAction/)
    // Duração/escala salvas só são lidas no edit (inicialização preguiçosa).
    assert.match(wizard, /mode === "edit" \? readSavedSessionMinutes/)
    assert.match(wizard, /mode === "edit" \? readSavedSessionStyle/)
    // Initializers não vazam escala/meta salvas para o plano novo.
    assert.doesNotMatch(wizard, /useState[^\n]*localStorage\.getItem/)
    // Nenhuma disciplina fixa pré-selecionada no mount.
    assert.doesNotMatch(wizard, /useState<string\[\]>\(\[\s*"Contabilidade Geral"/)
  })

  it("resposta atrasada de abertura anterior não contamina o formulário", () => {
    // Fase 4C: cancelamento no cleanup do efeito (a instância anterior
    // desmonta no remount) substitui a guarda de geração.
    assert.match(wizard, /let cancelled = false/)
    assert.match(wizard, /if \(cancelled \|\| !res\.data\) return/)
    assert.match(wizard, /cancelled = true/)
  })

  it("aviso visível do que reaproveita e botão de salvar nomeia a substituição", () => {
    assert.match(wizard, /openNotice && \(/)
    assert.match(wizard, /\{openNotice\.title\}/)
    assert.match(wizard, /\{openNotice\.body\}/)
    assert.match(wizard, /"Substituir plano vigente"/)
  })

  it("cancelar não altera nada: persistência só dentro do salvar", () => {
    const saveStart = wizard.indexOf("const handleSave")
    const saveEnd = wizard.indexOf("const handleNextStep")
    assert.ok(saveStart > 0 && saveEnd > saveStart)
    const outsideSave =
      wizard.slice(0, saveStart) + wizard.slice(saveEnd)
    assert.doesNotMatch(outsideSave, /localStorage\.setItem/)
    assert.doesNotMatch(outsideSave, /savePlanningPreferencesAction\(/)
    assert.doesNotMatch(outsideSave, /generateStudyPlanAction\(/)
    // Cancelar só fecha (e continua bloqueado durante o salvamento).
    assert.match(wizard, /if \(!nextOpen && isSaving\) return/)
    assert.match(wizard, />\s*Cancelar\s*</)
  })

  it("passo 1 avança sem disciplina; passos seguintes exigem ao menos 1", () => {
    assert.match(wizard, /currentStep === 1\s*\n?\s*\? true/)
    assert.match(wizard, /selectedDisciplines\.length > 0/)
  })
})
