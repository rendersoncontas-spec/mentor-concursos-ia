import type { CycleOverview } from "@/domain/study-cycle/study-cycle.types"
import type { CycleOverviewData } from "@/domain/study-plan/study-plan.types"

/**
 * Alvos do botão "Iniciar estudo" do topo.
 *
 * Há dois sistemas de "ciclo" no produto e o botão precisa atender aos dois:
 * - Planejamento (`study_plans`, tela /planejamento): blocos do ciclo
 *   rotativo; o botão interno inicia o bloco com `planId` = item do plano.
 *   É a fonte preferida aqui, igual às sugestões da Central
 *   (getStudyCenterData: plano primeiro, ciclo só sem plano).
 * - Ciclos de Estudo (`study_cycles`, tela /ciclos): etapa atual
 *   (currentItem) com tempo restante da volta e vínculos reais do ciclo,
 *   igual ao botão interno do ActiveCyclePanel.
 */
export type HeaderCycleTarget = {
  disciplineId: string
  disciplineName: string
  plannedSeconds: number
  cycleId: string
  cycleItemId: string
  remainingMinutes: number
}

export type HeaderPlanTarget = {
  disciplineId: string
  disciplineName: string
  plannedSeconds: number
  planId: string
  planItemId: string
  remainingMinutes: number
  /** Fase 3a item 4: plano legado sem vínculo — vale, mas rotulado. */
  isLegacyPlan?: boolean
}

export function buildHeaderCycleTarget(overview: CycleOverview | null): HeaderCycleTarget | null {
  if (!overview) return null
  if (overview.cycle.status !== "ACTIVE") return null
  const current = overview.currentItem
  if (!current || !current.disciplineId) return null
  const remainingMinutes = Math.max(1, Math.ceil(current.remainingMinutesInRound || 0))
  return {
    disciplineId: current.disciplineId,
    disciplineName: current.disciplineName,
    plannedSeconds: remainingMinutes * 60,
    cycleId: overview.cycle.id,
    cycleItemId: current.itemId,
    remainingMinutes,
  }
}

/**
 * Etapa atual do plano ativo, com a mesma matemática de rodada que o
 * Planejamento exibe (planning-view.tsx): ciclos completos =
 * floor(estudado total / total do ciclo) e, por bloco, estudado na rodada =
 * estudado total - ciclos completos * meta do bloco. A etapa atual é o
 * primeiro bloco ainda incompleto na rodada, na ordem do plano.
 *
 * O plano recebido já vem no escopo do concurso ativo (data-scope.ts, via
 * getCycleOverviewData/fetchActivePlanInScope): plano de outro concurso não
 * vira alvo do topo.
 */
export function buildHeaderPlanTarget(
  overview: CycleOverviewData | null,
): HeaderPlanTarget | null {
  if (!overview || overview.blocks.length === 0) return null
  const totalMinutes = overview.blocks.reduce(
    (sum, block) => sum + Math.max(0, block.durationMinutes || 0),
    0,
  )
  if (totalMinutes <= 0) return null
  const totalStudiedMinutes = overview.blocks.reduce(
    (sum, block) => sum + Math.max(0, block.studiedMinutes || 0),
    0,
  )
  const completedCycles = Math.floor(totalStudiedMinutes / totalMinutes)
  for (const block of overview.blocks) {
    if (!block.disciplineId || !(block.durationMinutes > 0)) continue
    const studiedInRound = Math.max(
      0,
      (block.studiedMinutes || 0) - completedCycles * block.durationMinutes,
    )
    if (studiedInRound >= block.durationMinutes) continue
    const remainingMinutes = Math.max(1, Math.ceil(block.durationMinutes - studiedInRound))
    return {
      disciplineId: block.disciplineId,
      disciplineName: block.disciplineName,
      plannedSeconds: remainingMinutes * 60,
      planId: overview.planId,
      planItemId: block.id,
      remainingMinutes,
      isLegacyPlan: overview.isLegacyPlan === true,
    }
  }
  return null
}

export type HeaderStartSessionInput = {
  disciplineName: string
  disciplineId: string
  studyType: string
  technique: "LIVRE"
  plannedSeconds?: number
  source?: "CYCLE" | "PLAN"
  cycleId?: string
  cycleItemId?: string
  planItemId?: string
}

export type HeaderStartDecision =
  | { kind: "START"; session: HeaderStartSessionInput; message: string }
  | { kind: "BLOCKED"; reason: string; actionLabel: string; actionHref: string }

export const HEADER_CREATE_PLAN_HREF = "/planejamento?criar=1"
export const HEADER_PLANNING_HREF = "/planejamento"

export const HEADER_NO_TARGET_REASON =
  "Nenhum planejamento ou ciclo ativo. Selecione uma disciplina acima ou crie um planejamento para iniciar pela etapa atual."

export const HEADER_NO_STEP_REASON =
  "Seu planejamento/ciclo ativo não tem etapa atual disponível. Abra o Planejamento para revisar as matérias ou ative um ciclo em Ciclos de Estudo (/ciclos)."

export const HEADER_LOAD_ERROR_REASON =
  "Não foi possível carregar o planejamento/ciclo ativo agora. Tente novamente ou abra o Planejamento."

function planSession(target: HeaderPlanTarget): HeaderStartDecision {
  return {
    kind: "START",
    // Fase 3a item 4: legado rotulado também no topo, nunca como plano
    // do concurso atual.
    message: target.isLegacyPlan
      ? `Estudo do plano legado (sem vínculo com concurso) iniciado: ${target.disciplineName}`
      : `Estudo do planejamento iniciado: ${target.disciplineName}`,
    session: {
      disciplineName: target.disciplineName,
      disciplineId: target.disciplineId,
      studyType: "TEORIA",
      technique: "LIVRE",
      plannedSeconds: target.plannedSeconds,
      source: "PLAN",
      planItemId: target.planItemId,
    },
  }
}

function cycleSession(target: HeaderCycleTarget): HeaderStartDecision {
  return {
    kind: "START",
    message: `Estudo do ciclo iniciado: ${target.disciplineName}`,
    session: {
      disciplineName: target.disciplineName,
      disciplineId: target.disciplineId,
      studyType: "TEORIA",
      technique: "LIVRE",
      plannedSeconds: target.plannedSeconds,
      source: "CYCLE",
      cycleId: target.cycleId,
      cycleItemId: target.cycleItemId,
    },
  }
}

/**
 * Decide o que o botão do topo inicia:
 * - disciplina escolhida manualmente no seletor: estudo livre (ou vinculado
 *   ao plano/ciclo quando ela é exatamente a etapa atual; plano tem
 *   precedência, igual às sugestões da Central);
 * - nenhuma escolha manual: etapa atual do plano ativo e, sem plano,
 *   etapa atual do ciclo ativo;
 * - nenhum alvo: explica o motivo (sem plano/ciclo, sem etapa ou erro de
 *   leitura) e devolve o caminho clicável para resolver.
 */
export function resolveHeaderStudyStart(params: {
  selectedId: string | null
  selectedName: string
  cycleTarget: HeaderCycleTarget | null
  planTarget?: HeaderPlanTarget | null
  hasPlanOrCycle?: boolean
  loadError?: string | null
}): HeaderStartDecision {
  const { selectedId, selectedName, cycleTarget } = params
  const planTarget = params.planTarget ?? null
  if (selectedId && selectedName) {
    if (planTarget && planTarget.disciplineId === selectedId) return planSession(planTarget)
    if (cycleTarget && cycleTarget.disciplineId === selectedId) return cycleSession(cycleTarget)
    return {
      kind: "START",
      message: `Estudo iniciado: ${selectedName}`,
      session: {
        disciplineName: selectedName,
        disciplineId: selectedId,
        studyType: "TEORIA",
        technique: "LIVRE",
      },
    }
  }

  if (planTarget) return planSession(planTarget)
  if (cycleTarget) return cycleSession(cycleTarget)

  if (params.loadError) {
    return {
      kind: "BLOCKED",
      reason: HEADER_LOAD_ERROR_REASON,
      actionLabel: "Abrir Planejamento",
      actionHref: HEADER_PLANNING_HREF,
    }
  }
  if (params.hasPlanOrCycle) {
    return {
      kind: "BLOCKED",
      reason: HEADER_NO_STEP_REASON,
      actionLabel: "Abrir Planejamento",
      actionHref: HEADER_PLANNING_HREF,
    }
  }
  return {
    kind: "BLOCKED",
    reason: HEADER_NO_TARGET_REASON,
    actionLabel: "Criar planejamento",
    actionHref: HEADER_CREATE_PLAN_HREF,
  }
}

// ---------------------------------------------------------------------------
// A2 frente 7 — o seletor do topo acompanha a disciplina da sessão e o
// plano do concurso ativo, sem ficar preso na escolha anterior.
//
// Causa (auditoria): a escolha manual do topo (`selectedId/selectedName`)
// era grudenta — nunca era sincronizada com a sessão iniciada/trocada no
// cronômetro/Pomodoro nem limpa quando o plano vigente mudava (troca de
// concurso ativo). Resultado: topo sugerindo "Língua Portuguesa" depois de
// trocar a disciplina na sessão, e disciplina do plano anterior depois de
// trocar o concurso.
// ---------------------------------------------------------------------------

export type HeaderManualSelection = {
  id: string | null
  name: string
}

export const EMPTY_HEADER_SELECTION: HeaderManualSelection = { id: null, name: "" }

/**
 * Sessão ativa manda: se a disciplina do cronômetro/Pomodoro mudou (início
 * ou troca na Central), a seleção do topo passa a ser a da sessão — assim,
 * ao encerrar/minimizar, o seletor mostra a disciplina atual, não a
 * anterior. Sem sessão ativa (ou sem disciplina identificável), mantém a
 * seleção como está.
 */
export function syncHeaderSelectionWithSession(
  selection: HeaderManualSelection,
  session: { isActive: boolean; disciplineId?: string | null; disciplineName: string } | null,
): HeaderManualSelection {
  if (!session?.isActive || !session.disciplineId || !session.disciplineName) {
    return selection
  }
  if (selection.id === session.disciplineId && selection.name === session.disciplineName) {
    return selection
  }
  return { id: session.disciplineId, name: session.disciplineName }
}

/**
 * Identidade do alvo vigente (plano do concurso ativo + ciclo ativo).
 * Mudar de concurso troca o plano no escopo (data-scope), logo muda a
 * assinatura; avançar a etapa dentro do mesmo plano, não.
 */
export function headerTargetSignature(
  planTarget: HeaderPlanTarget | null,
  cycleTarget: HeaderCycleTarget | null,
): string {
  return `${planTarget?.planId ?? "sem-plano"}|${cycleTarget?.cycleId ?? "sem-ciclo"}`
}

/**
 * Troca de plano/ciclo vigente limpa a escolha manual anterior: ela pode
 * ter vindo do plano do concurso anterior e não pode continuar sendo a
 * sugestão do topo. Sem seleção, o topo volta a mostrar a etapa atual do
 * plano do concurso ativo (ou do ciclo). `previousSignature === null` é a
 * primeira carga — nada a limpar ainda.
 */
export function clearHeaderSelectionOnTargetChange(
  selection: HeaderManualSelection,
  previousSignature: string | null,
  nextSignature: string,
): HeaderManualSelection {
  if (previousSignature === null || previousSignature === nextSignature) {
    return selection
  }
  return EMPTY_HEADER_SELECTION
}
