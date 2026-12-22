// Estado inicial de CADA abertura do assistente de planejamento (A2 frente 7).
//
// Regras que este módulo trava:
// - "Criar plano" abre limpo: nenhuma disciplina selecionada e nenhum valor
//   herdado do plano atual, das preferências salvas ou de um rascunho
//   abandonado. Os únicos valores pré-preenchidos são padrões de produto,
//   rotulados no aviso (`notice`) como padrões de partida.
// - "Replanejar" parte do plano vigente de propósito — e o aviso diz
//   exatamente o que é reaproveitado e o que salvar substitui. Reabrir
//   reconstrói este estado do plano vigente: rascunho fechado sem salvar
//   nunca volta sem dizer.
// - Cancelar não escreve nada (quem garante é o modal: nenhum setter de
//   persistência roda no fechamento); como cada abertura reconstrói o
//   estado aqui, o rascunho cancelado é descartado por construção.

import {
  MAX_WEEKLY_HOURS,
  MIN_WEEKLY_HOURS,
  clamp,
  type PlanningMode,
  type SessionStyle,
} from "./planning-form"

export interface PlanningWizardBlockLike {
  disciplineName: string
  durationMinutes: number
  priorityScore?: number | undefined
}

export interface PlanningWizardNotice {
  kind: "create" | "replan" | "replan-sem-plano"
  title: string
  body: string
}

export interface PlanningWizardOpenState {
  planningMode: "ciclo" | "semanal"
  weeklyHoursInput: string
  /** true = carga exibida é padrão/sugestão, não meta do plano atual. */
  weeklySuggested: boolean
  dayConfigMode: "semana" | "escala"
  escalaTrabalho: string
  customWorkDays: number
  customOffDays: number
  firstShiftDay: number
  selectedDays: string[]
  minMinutes: number
  maxMinutes: number
  sessionStyle: SessionStyle
  selectedDisciplines: string[]
  importanceMap: Record<string, number>
  knowledgeMap: Record<string, number>
  notice: PlanningWizardNotice
}

/** Padrões de partida do plano novo — explícitos e rotulados no aviso. */
export const CREATE_PLAN_DEFAULTS = {
  weeklyHours: 25,
  selectedDays: ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"],
  minMinutes: 45,
  maxMinutes: 90,
  sessionStyle: "equilibradas" as SessionStyle,
  escalaTrabalho: "24x72",
} as const

function baseState(): Omit<PlanningWizardOpenState, "notice"> {
  return {
    planningMode: "ciclo",
    weeklyHoursInput: String(CREATE_PLAN_DEFAULTS.weeklyHours),
    weeklySuggested: true,
    dayConfigMode: "semana",
    escalaTrabalho: CREATE_PLAN_DEFAULTS.escalaTrabalho,
    customWorkDays: 3,
    customOffDays: 2,
    firstShiftDay: 2,
    selectedDays: [...CREATE_PLAN_DEFAULTS.selectedDays],
    minMinutes: CREATE_PLAN_DEFAULTS.minMinutes,
    maxMinutes: CREATE_PLAN_DEFAULTS.maxMinutes,
    sessionStyle: CREATE_PLAN_DEFAULTS.sessionStyle,
    selectedDisciplines: [],
    importanceMap: {},
    knowledgeMap: {},
  }
}

const CREATE_NOTICE: PlanningWizardNotice = {
  kind: "create",
  title: "Plano novo, do zero.",
  body:
    "Nenhuma disciplina vem selecionada e nada aqui foi copiado do seu plano atual. " +
    "Os valores já preenchidos são só padrões de partida (25h/semana, todos os dias, " +
    "sessões de 45–90 min) — ajuste antes de salvar. Fechar sem salvar descarta tudo.",
}

const REPLAN_SEM_PLANO_NOTICE: PlanningWizardNotice = {
  kind: "replan-sem-plano",
  title: "Não foi possível carregar o plano vigente.",
  body:
    "O formulário abriu com os padrões de partida, sem reaproveitar nada. " +
    "Se salvar, o planejamento gerado passa a ser o vigente. " +
    "Cancelar não altera nada.",
}

/**
 * Constrói o estado de abertura. Em "create", `initialBlocks` é ignorado
 * de propósito (defesa: mesmo que um chamador passe os blocos do plano
 * atual, o plano novo não nasce preenchido com eles). Em "edit"
 * (Replanejar), disciplinas, carga e importância vêm dos blocos vigentes;
 * dias/escala/duração de sessão são preenchidos depois, das preferências
 * salvas, pelo modal — o aviso já anuncia esse reaproveitamento.
 */
export function buildPlanningWizardOpenState(
  mode: PlanningMode,
  initialBlocks?: PlanningWizardBlockLike[] | undefined,
): PlanningWizardOpenState {
  if (mode === "create") {
    return { ...baseState(), notice: CREATE_NOTICE }
  }

  const blocks = (initialBlocks ?? []).filter((b) => b.disciplineName.trim().length > 0)
  if (blocks.length === 0) {
    return { ...baseState(), notice: REPLAN_SEM_PLANO_NOTICE }
  }

  const selectedDisciplines = Array.from(new Set(blocks.map((b) => b.disciplineName)))
  const importanceMap: Record<string, number> = {}
  const knowledgeMap: Record<string, number> = {}
  for (const block of blocks) {
    if (importanceMap[block.disciplineName] === undefined) {
      importanceMap[block.disciplineName] = clamp(
        Math.round(block.priorityScore ?? 3),
        1,
        5,
      )
      knowledgeMap[block.disciplineName] = 2.5
    }
  }
  const totalMinutes = blocks.reduce((acc, b) => acc + Math.max(0, b.durationMinutes || 0), 0)
  const weeklyHours =
    totalMinutes > 0
      ? clamp(Math.round(totalMinutes / 60), MIN_WEEKLY_HOURS, MAX_WEEKLY_HOURS)
      : CREATE_PLAN_DEFAULTS.weeklyHours

  const disciplineLabel =
    selectedDisciplines.length === 1
      ? "1 disciplina"
      : `${selectedDisciplines.length} disciplinas`

  return {
    ...baseState(),
    weeklyHoursInput: String(weeklyHours),
    weeklySuggested: false,
    selectedDisciplines,
    importanceMap,
    knowledgeMap,
    notice: {
      kind: "replan",
      title: "Replanejar parte do seu plano vigente.",
      body:
        `Reaproveita do plano atual: ${disciplineLabel} (${selectedDisciplines.join(", ")}) ` +
        `e a carga de ${weeklyHours}h/semana. Dias, escala e duração das sessões vêm das ` +
        "suas preferências salvas. Ao salvar, o novo planejamento substitui o vigente; " +
        "cancelar não altera nada e reabrir volta a partir do plano vigente, " +
        "sem o rascunho abandonado.",
    },
  }
}
