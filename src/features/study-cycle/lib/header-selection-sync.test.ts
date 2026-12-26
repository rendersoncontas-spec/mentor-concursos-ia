// A2 frente 7 — barra superior acompanha a disciplina selecionada.
// Trocar a disciplina no cronômetro/Pomodoro atualiza o topo; trocar o
// concurso ativo (plano no escopo muda) limpa a escolha do plano anterior.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  EMPTY_HEADER_SELECTION,
  clearHeaderSelectionOnTargetChange,
  headerTargetSignature,
  syncHeaderSelectionWithSession,
  type HeaderCycleTarget,
  type HeaderPlanTarget,
} from "./header-cycle-target"

const PORTUGUES = { id: "disc-portugues", name: "Língua Portuguesa" }
const CONSTITUCIONAL = { id: "disc-constitucional", name: "Direito Constitucional" }

function planTarget(planId: string): HeaderPlanTarget {
  return {
    disciplineId: PORTUGUES.id,
    disciplineName: PORTUGUES.name,
    plannedSeconds: 3600,
    planId,
    planItemId: "item-1",
    remainingMinutes: 60,
  }
}

function cycleTarget(cycleId: string): HeaderCycleTarget {
  return {
    disciplineId: CONSTITUCIONAL.id,
    disciplineName: CONSTITUCIONAL.name,
    plannedSeconds: 3600,
    cycleId,
    cycleItemId: "cycle-item-1",
    remainingMinutes: 60,
  }
}

describe("A2 frente 7 — topo acompanha a disciplina da sessão", () => {
  it("trocar a disciplina na sessão atualiza a seleção do topo", () => {
    const synced = syncHeaderSelectionWithSession(PORTUGUES, {
      isActive: true,
      disciplineId: CONSTITUCIONAL.id,
      disciplineName: CONSTITUCIONAL.name,
    })
    assert.deepEqual(synced, CONSTITUCIONAL)
  })

  it("sessão na mesma disciplina mantém a seleção (sem churn)", () => {
    const synced = syncHeaderSelectionWithSession(PORTUGUES, {
      isActive: true,
      disciplineId: PORTUGUES.id,
      disciplineName: PORTUGUES.name,
    })
    assert.equal(synced, PORTUGUES)
  })

  it("sem sessão ativa, a escolha manual do topo é respeitada", () => {
    assert.equal(syncHeaderSelectionWithSession(PORTUGUES, null), PORTUGUES)
    assert.equal(
      syncHeaderSelectionWithSession(PORTUGUES, {
        isActive: false,
        disciplineId: CONSTITUCIONAL.id,
        disciplineName: CONSTITUCIONAL.name,
      }),
      PORTUGUES,
    )
  })
})

describe("A2 frente 7 — troca de concurso/plano vigente limpa a escolha anterior", () => {
  it("assinatura muda com o plano do concurso ativo, não ao avançar a etapa", () => {
    const before = headerTargetSignature(planTarget("plano-receita"), null)
    const advancedStep = headerTargetSignature(
      { ...planTarget("plano-receita"), planItemId: "item-2" },
      null,
    )
    const otherConcurso = headerTargetSignature(planTarget("plano-prf"), null)
    assert.equal(before, advancedStep)
    assert.notEqual(before, otherConcurso)
    assert.notEqual(
      headerTargetSignature(null, cycleTarget("ciclo-1")),
      headerTargetSignature(null, cycleTarget("ciclo-2")),
    )
  })

  it("plano vigente mudou: seleção do plano anterior é limpa", () => {
    const cleared = clearHeaderSelectionOnTargetChange(
      PORTUGUES,
      headerTargetSignature(planTarget("plano-receita"), null),
      headerTargetSignature(planTarget("plano-prf"), null),
    )
    assert.deepEqual(cleared, EMPTY_HEADER_SELECTION)
  })

  it("mesmo plano vigente e primeira carga mantêm a seleção", () => {
    const signature = headerTargetSignature(planTarget("plano-prf"), null)
    assert.equal(
      clearHeaderSelectionOnTargetChange(PORTUGUES, signature, signature),
      PORTUGUES,
    )
    assert.equal(clearHeaderSelectionOnTargetChange(PORTUGUES, null, signature), PORTUGUES)
  })
})

describe("A2 frente 7 — wiring do controle do topo", () => {
  const control = readFileSync("src/components/study/study-header-control.tsx", "utf8")

  it("controle sincroniza com a sessão e limpa na troca de alvo vigente", () => {
    assert.match(control, /syncHeaderSelectionWithSession\(/)
    assert.match(control, /clearHeaderSelectionOnTargetChange\(/)
    assert.match(control, /headerTargetSignature\(planTarget, cycleTarget\)/)
    // Primeira carga não limpa: só fixa a assinatura de referência.
    // Fase 4C: ajuste derivado no render (sem efeito); a guarda é a mesma.
    assert.match(control, /if \(!targetsLoading && previousTargetSignature !== targetSignature\)/)
  })

  it("disciplina da sessão ativa continua sendo a exibida no topo", () => {
    assert.match(control, /const displayDiscipline = session\?\.disciplineName/)
  })
})
