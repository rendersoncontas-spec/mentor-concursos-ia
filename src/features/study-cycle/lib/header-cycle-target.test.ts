import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { CycleOverview, StudyCycle } from "@/domain/study-cycle/study-cycle.types"
import type { CycleOverviewData } from "@/domain/study-plan/study-plan.types"

import {
  buildHeaderCycleTarget,
  buildHeaderPlanTarget,
  HEADER_LOAD_ERROR_REASON,
  HEADER_NO_STEP_REASON,
  HEADER_NO_TARGET_REASON,
  resolveHeaderStudyStart,
} from "./header-cycle-target"

function overview(status: StudyCycle["status"], remainingMinutesInRound: number): CycleOverview {
  const cycle = {
    id: "cycle-1",
    user_id: "user-1",
    name: "Ciclo",
    status,
    current_item_index: 0,
    current_round: 1,
    total_rounds: 3,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  } as unknown as StudyCycle
  const item = {
    itemId: "item-1",
    disciplineId: "disc-1",
    disciplineName: "Direito Constitucional",
    disciplineArea: "Jurídica",
    disciplineColorHex: "#2563EB",
    order: 1,
    priority: "ALTA",
    difficulty: "MEDIA",
    plannedMinutes: 60,
    studiedMinutesInRound: 20,
    remainingMinutesInRound,
    extraMinutesInRound: 0,
    isCompletedInRound: false,
    isSkippedInRound: false,
    isCurrent: true,
    status: "IN_PROGRESS",
    totalStudiedHistoricalMinutes: 20,
  }
  return {
    cycle,
    items: [item],
    totalPlannedMinutesPerRound: 60,
    totalStudiedMinutesInRound: 20,
    totalExtraMinutesInRound: 0,
    roundProgressPercentage: 33,
    totalHistoricalMinutes: 20,
    currentRound: 1,
    totalRoundsDone: 0,
    currentItem: item,
    nextItem: null,
  } as unknown as CycleOverview
}

function planOverview(
  blocks: { id: string; disciplineId: string; disciplineName: string; durationMinutes: number; studiedMinutes: number }[],
): CycleOverviewData {
  return {
    planId: "plan-1",
    version: 1,
    planType: "CICLO_ROTATIVO",
    totalCycleMinutes: blocks.reduce((sum, b) => sum + b.durationMinutes, 0),
    completedMinutes: 0,
    progressPercentage: 0,
    currentBlockIndex: 0,
    totalBlocksCount: blocks.length,
    completedBlocksCount: 0,
    blocks: blocks.map((block, index) => ({
      ...block,
      studyPlanId: "plan-1",
      disciplineArea: null,
      executionOrder: index + 1,
      status: "PENDENTE" as const,
      priorityScore: 3,
    })),
  }
}

describe("header-cycle-target (botão Iniciar estudo do topo)", () => {
  it("extrai a etapa atual do ciclo ativo com tempo restante e vínculos reais", () => {
    const target = buildHeaderCycleTarget(overview("ACTIVE", 39.4))
    assert.deepEqual(target, {
      disciplineId: "disc-1",
      disciplineName: "Direito Constitucional",
      plannedSeconds: 40 * 60,
      cycleId: "cycle-1",
      cycleItemId: "item-1",
      remainingMinutes: 40,
    })
  })

  it("ignora ciclo pausado/arquivado e ausência de etapa atual", () => {
    assert.equal(buildHeaderCycleTarget(null), null)
    assert.equal(buildHeaderCycleTarget(overview("PAUSED", 30)), null)
    assert.equal(buildHeaderCycleTarget(overview("ARCHIVED", 30)), null)
    const semItem = { ...overview("ACTIVE", 30), currentItem: null }
    assert.equal(buildHeaderCycleTarget(semItem), null)
  })

  it("sem seleção manual e com ciclo ativo inicia a etapa atual (source CYCLE)", () => {
    const target = buildHeaderCycleTarget(overview("ACTIVE", 25))
    assert.ok(target, "ciclo ativo com etapa atual gera alvo")
    const decision = resolveHeaderStudyStart({
      selectedId: null,
      selectedName: "",
      cycleTarget: target,
    })
    assert.equal(decision.kind, "START")
    if (decision.kind !== "START") return
    assert.equal(decision.session.disciplineId, "disc-1")
    assert.equal(decision.session.disciplineName, "Direito Constitucional")
    assert.equal(decision.session.source, "CYCLE")
    assert.equal(decision.session.cycleId, "cycle-1")
    assert.equal(decision.session.cycleItemId, "item-1")
    assert.equal(decision.session.plannedSeconds, 25 * 60)
  })

  it("seleção manual da mesma disciplina do ciclo mantém o vínculo com o ciclo", () => {
    const target = buildHeaderCycleTarget(overview("ACTIVE", 25))
    assert.ok(target, "ciclo ativo com etapa atual gera alvo")
    const decision = resolveHeaderStudyStart({
      selectedId: "disc-1",
      selectedName: "Direito Constitucional",
      cycleTarget: target,
    })
    assert.equal(decision.kind, "START")
    if (decision.kind !== "START") return
    assert.equal(decision.session.source, "CYCLE")
    assert.equal(decision.session.cycleItemId, "item-1")
  })

  it("seleção manual de outra disciplina inicia estudo livre, sem vínculo falso de ciclo", () => {
    const target = buildHeaderCycleTarget(overview("ACTIVE", 25))
    assert.ok(target, "ciclo ativo com etapa atual gera alvo")
    const decision = resolveHeaderStudyStart({
      selectedId: "disc-2",
      selectedName: "Português",
      cycleTarget: target,
    })
    assert.equal(decision.kind, "START")
    if (decision.kind !== "START") return
    assert.equal(decision.session.disciplineId, "disc-2")
    assert.equal(decision.session.source, undefined)
    assert.equal(decision.session.cycleId, undefined)
  })

  it("sem plano/ciclo e sem seleção explica o motivo e o caminho para resolver", () => {
    const decision = resolveHeaderStudyStart({
      selectedId: null,
      selectedName: "",
      cycleTarget: null,
      planTarget: null,
      hasPlanOrCycle: false,
    })
    assert.equal(decision.kind, "BLOCKED")
    if (decision.kind !== "BLOCKED") return
    assert.equal(decision.reason, HEADER_NO_TARGET_REASON)
    assert.equal(decision.actionLabel, "Criar planejamento")
    assert.equal(decision.actionHref, "/planejamento?criar=1")
  })

  it("sem ciclo mas com disciplina escolhida manualmente inicia estudo livre", () => {
    const decision = resolveHeaderStudyStart({
      selectedId: "disc-3",
      selectedName: "Informática",
      cycleTarget: null,
    })
    assert.equal(decision.kind, "START")
    if (decision.kind !== "START") return
    assert.equal(decision.session.disciplineId, "disc-3")
    assert.equal(decision.session.source, undefined)
  })

  it("extrai a etapa atual do plano ativo (primeiro bloco incompleto da rodada)", () => {
    const target = buildHeaderPlanTarget(
      planOverview([
        { id: "item-a", disciplineId: "disc-a", disciplineName: "Português", durationMinutes: 60, studiedMinutes: 60 },
        { id: "item-b", disciplineId: "disc-b", disciplineName: "Matemática", durationMinutes: 45, studiedMinutes: 15 },
        { id: "item-c", disciplineId: "disc-c", disciplineName: "Informática", durationMinutes: 30, studiedMinutes: 0 },
      ]),
    )
    assert.deepEqual(target, {
      disciplineId: "disc-b",
      disciplineName: "Matemática",
      plannedSeconds: 30 * 60,
      planId: "plan-1",
      planItemId: "item-b",
      remainingMinutes: 30,
      // Fase 3a item 4: escopo do plano acompanha o alvo do topo.
      isLegacyPlan: false,
    })
  })

  it("plano: rodada seguinte usa o restante da rodada, não o estudado total", () => {
    // Total do ciclo 90, estudado 105 = 1 ciclo completo + 15 na rodada atual
    // (tudo no primeiro bloco): etapa atual volta a ser o primeiro bloco.
    const target = buildHeaderPlanTarget(
      planOverview([
        { id: "item-a", disciplineId: "disc-a", disciplineName: "Português", durationMinutes: 60, studiedMinutes: 75 },
        { id: "item-b", disciplineId: "disc-b", disciplineName: "Matemática", durationMinutes: 30, studiedMinutes: 30 },
      ]),
    )
    assert.equal(target?.planItemId, "item-a")
    assert.equal(target?.remainingMinutes, 45)
  })

  it("plano sem blocos não tem etapa; rodada cumprida recomeça no primeiro bloco", () => {
    assert.equal(buildHeaderPlanTarget(null), null)
    assert.equal(buildHeaderPlanTarget(planOverview([])), null)
    // Total 90, estudado 120 = 1 ciclo completo + 30 na rodada atual (no
    // primeiro bloco): a etapa atual é ele de novo, faltando 30.
    const target = buildHeaderPlanTarget(
      planOverview([
        { id: "item-a", disciplineId: "disc-a", disciplineName: "Português", durationMinutes: 60, studiedMinutes: 90 },
        { id: "item-b", disciplineId: "disc-b", disciplineName: "Matemática", durationMinutes: 30, studiedMinutes: 30 },
      ]),
    )
    assert.equal(target?.planItemId, "item-a")
    assert.equal(target?.remainingMinutes, 30)
  })

  it("sem seleção manual e só com plano ativo inicia a etapa do planejamento (source PLAN)", () => {
    const planTarget = buildHeaderPlanTarget(
      planOverview([
        { id: "item-a", disciplineId: "disc-a", disciplineName: "Português", durationMinutes: 60, studiedMinutes: 20 },
      ]),
    )
    const decision = resolveHeaderStudyStart({
      selectedId: null,
      selectedName: "",
      cycleTarget: null,
      planTarget,
      hasPlanOrCycle: true,
    })
    assert.equal(decision.kind, "START")
    if (decision.kind !== "START") return
    assert.equal(decision.session.source, "PLAN")
    assert.equal(decision.session.planItemId, "item-a")
    assert.equal(decision.session.plannedSeconds, 40 * 60)
    assert.equal(decision.session.cycleId, undefined)
  })

  it("com plano e ciclo ativos, o planejamento tem precedência (igual à Central)", () => {
    const planTarget = buildHeaderPlanTarget(
      planOverview([
        { id: "item-a", disciplineId: "disc-a", disciplineName: "Português", durationMinutes: 60, studiedMinutes: 0 },
      ]),
    )
    const cycleTarget = buildHeaderCycleTarget(overview("ACTIVE", 25))
    const decision = resolveHeaderStudyStart({
      selectedId: null,
      selectedName: "",
      cycleTarget,
      planTarget,
      hasPlanOrCycle: true,
    })
    assert.equal(decision.kind, "START")
    if (decision.kind !== "START") return
    assert.equal(decision.session.source, "PLAN")
    assert.equal(decision.session.disciplineId, "disc-a")
  })

  it("seleção manual da disciplina da etapa do plano mantém o vínculo com o plano", () => {
    const planTarget = buildHeaderPlanTarget(
      planOverview([
        { id: "item-a", disciplineId: "disc-a", disciplineName: "Português", durationMinutes: 60, studiedMinutes: 0 },
      ]),
    )
    const decision = resolveHeaderStudyStart({
      selectedId: "disc-a",
      selectedName: "Português",
      cycleTarget: null,
      planTarget,
      hasPlanOrCycle: true,
    })
    assert.equal(decision.kind, "START")
    if (decision.kind !== "START") return
    assert.equal(decision.session.source, "PLAN")
    assert.equal(decision.session.planItemId, "item-a")
  })

  it("plano/ciclo ativo sem etapa explica o motivo e abre o Planejamento", () => {
    const decision = resolveHeaderStudyStart({
      selectedId: null,
      selectedName: "",
      cycleTarget: null,
      planTarget: null,
      hasPlanOrCycle: true,
    })
    assert.equal(decision.kind, "BLOCKED")
    if (decision.kind !== "BLOCKED") return
    assert.equal(decision.reason, HEADER_NO_STEP_REASON)
    assert.equal(decision.actionHref, "/planejamento")
  })

  it("erro de leitura não vira 'sem plano': motivo próprio e caminho para o Planejamento", () => {
    const decision = resolveHeaderStudyStart({
      selectedId: null,
      selectedName: "",
      cycleTarget: null,
      planTarget: null,
      hasPlanOrCycle: false,
      loadError: "falha de rede",
    })
    assert.equal(decision.kind, "BLOCKED")
    if (decision.kind !== "BLOCKED") return
    assert.equal(decision.reason, HEADER_LOAD_ERROR_REASON)
    assert.equal(decision.actionHref, "/planejamento")
  })
})
