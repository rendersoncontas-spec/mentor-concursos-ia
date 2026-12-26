// ============================================================================
// Meta do dia inteligente — motor puro e GENÉRICO (qualquer usuário, qualquer
// concurso, qualquer plano/ciclo). Nenhum texto, padrão ou cálculo aqui assume
// um concurso, uma banca ou um aluno específico: o nome do escopo, as
// matérias e os tempos vêm sempre dos dados de quem está usando.
//
// Regras (determinísticas, sem IA e sem promessa de aprovação):
//   1. Revisões vencidas vêm primeiro, sem estourar o tempo disponível do
//      dia (e sem tomar o dia inteiro quando há ciclo/plano para seguir).
//   2. O restante segue a ordem vigente do plano de hoje / ciclo, respeitando
//      o que já foi estudado hoje.
//   3. Dia de descanso/plantão só pausa a meta quando não há bloco agendado
//      para hoje — bloco do servidor vence o rótulo de descanso.
//   4. Erro de leitura essencial = sugestão indisponível (nunca zero falso);
//      revisão indisponível entra como aviso, fora da conta.
// ============================================================================

import { pluralize, pluralWord } from "@/lib/plural"

/** Estimativa transparente por revisão vencida, só para dimensionar o bloco. */
export const DAILY_GOAL_REVIEW_MINUTES_PER_ITEM = 5
export const DAILY_GOAL_MIN_AVAILABLE_MINUTES = 15
export const DAILY_GOAL_MAX_AVAILABLE_MINUTES = 720
/** Valor apenas sugerido quando nada foi configurado nem dá para derivar. */
export const DAILY_GOAL_SUGGESTED_MINUTES = 120

export type DailyGoalAvailableSource =
  | "configurado"
  | "meta-semanal"
  | "plano-hoje"
  | "sugerido"

export type DailyGoalStatus =
  | "sugerida"
  | "cumprida"
  | "descanso"
  | "plantao"
  | "sem-plano"
  | "indisponivel"

export interface DailyGoalBlockInput {
  disciplineName: string
  /** Minutos ainda pendentes deste bloco (já descontado o estudado dele). */
  remainingMinutes: number
  /** Ordem vigente (plano de hoje / ciclo); desempate determinístico. */
  order: number
  source: "plano" | "ciclo"
}

export interface DailyGoalAllocation {
  kind: "revisao" | "bloco"
  label: string
  minutes: number
  /** Só em revisão: quantas revisões vencidas cabem neste bloco. */
  reviewCount?: number
  source?: "plano" | "ciclo"
}

export interface DailyGoalInput {
  /** Rótulo do escopo já resolvido (nome do concurso do aluno ou legado). */
  scopeLabel: string
  availableMinutes: number
  availableSource: DailyGoalAvailableSource
  /** Null = leitura indisponível (nunca tratar como zero). */
  studiedTodayMinutes: number | null
  /** Null = leitura de revisões indisponível (fora da conta, com aviso). */
  overdueReviews: number | null
  blocks: readonly DailyGoalBlockInput[]
  hasPlan: boolean
  /** Minutos agendados pelo servidor para hoje (vence descanso/plantão). */
  scheduledTodayMinutes: number
  restKind?: "descanso" | "plantao" | null
  /** Falha em leitura essencial (ciclo/plano de hoje/histórico/perfil). */
  dataUnavailable?: boolean
}

export interface DailyGoalSuggestion {
  status: DailyGoalStatus
  scopeLabel: string
  availableMinutes: number
  availableSource: DailyGoalAvailableSource
  studiedTodayMinutes: number | null
  /** Null quando indisponível — a tela mostra "—", nunca zero inventado. */
  remainingMinutes: number | null
  allocations: DailyGoalAllocation[]
  totalSuggestedMinutes: number
  /** Explicação em uma linha, sem promessa de aprovação. */
  reason: string
  warnings: string[]
}

/**
 * O cartão só aparece quando há ciclo ou plano vigente para distribuir.
 * Sem ciclo/plano ele nem entra na home — nada de cartão vazio com
 * "Sugestão: 0 min" pedindo planejamento (correção de 26/12/2026).
 * Revisão vencida sozinha, sem ciclo/plano, também não traz o cartão.
 * Única exceção: se a leitura do ciclo/plano falhou, não dá para afirmar
 * que não há plano; o cartão fica no estado indisponível, sem zero falso.
 */
export function shouldShowDailyGoalCard(input: {
  hasPlan: boolean
  planDataUnavailable?: boolean
}): boolean {
  return input.hasPlan || input.planDataUnavailable === true
}

function cleanMinutes(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0
  return Math.max(0, Math.round(value))
}

/** Valida o tempo disponível configurado pelo aluno (persistido em preferences). */
export function parseDailyGoalAvailableMinutes(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isInteger(raw)) return null
  if (raw < DAILY_GOAL_MIN_AVAILABLE_MINUTES) return null
  if (raw > DAILY_GOAL_MAX_AVAILABLE_MINUTES) return null
  return raw
}

function roundToQuarter(minutes: number): number {
  return Math.max(30, Math.min(480, Math.round(minutes / 15) * 15))
}

/**
 * Tempo disponível do dia: o configurado pelo aluno vence; sem ele, deriva da
 * meta semanal (horas ÷ dias ativos) ou do plano de hoje, sempre rotulado
 * como sugestão — nunca apresentado como escolha do aluno.
 */
export function deriveDailyGoalAvailableMinutes(input: {
  configuredMinutes: number | null | undefined
  weeklyStudyHours: number | null | undefined
  weeklyStudyDaysGoal: number | null | undefined
  plannedTodayMinutes: number
}): { minutes: number; source: DailyGoalAvailableSource } {
  const configured = parseDailyGoalAvailableMinutes(input.configuredMinutes)
  if (configured !== null) return { minutes: configured, source: "configurado" }

  const hours = input.weeklyStudyHours
  const days = input.weeklyStudyDaysGoal
  if (
    typeof hours === "number" &&
    Number.isFinite(hours) &&
    hours > 0 &&
    typeof days === "number" &&
    Number.isFinite(days) &&
    days >= 1 &&
    days <= 7
  ) {
    return { minutes: roundToQuarter((hours * 60) / days), source: "meta-semanal" }
  }

  const planned = cleanMinutes(input.plannedTodayMinutes)
  if (planned > 0) return { minutes: roundToQuarter(planned), source: "plano-hoje" }

  return { minutes: DAILY_GOAL_SUGGESTED_MINUTES, source: "sugerido" }
}

/** Blocos pendentes agrupados por matéria, na ordem vigente (determinístico). */
function pendingBlocks(blocks: readonly DailyGoalBlockInput[]): DailyGoalBlockInput[] {
  const byName = new Map<string, DailyGoalBlockInput>()
  const sorted = [...blocks].sort((a, b) => a.order - b.order)
  for (const block of sorted) {
    const name = block.disciplineName.trim()
    const remaining = cleanMinutes(block.remainingMinutes)
    if (!name || remaining <= 0) continue
    const existing = byName.get(name)
    if (existing) {
      existing.remainingMinutes += remaining
    } else {
      byName.set(name, { ...block, disciplineName: name, remainingMinutes: remaining })
    }
  }
  return [...byName.values()].sort((a, b) => a.order - b.order)
}

export function buildDailyGoalSuggestion(input: DailyGoalInput): DailyGoalSuggestion {
  const scopeLabel = input.scopeLabel.trim() || "seu plano atual"
  const availableMinutes = Math.max(
    0,
    Math.min(DAILY_GOAL_MAX_AVAILABLE_MINUTES, cleanMinutes(input.availableMinutes)),
  )
  const base = {
    scopeLabel,
    availableMinutes,
    availableSource: input.availableSource,
  }
  const warnings: string[] = []
  if (input.overdueReviews === null) {
    warnings.push("Revisões indisponíveis agora; elas não entraram nesta conta.")
  }

  if (input.dataUnavailable || input.studiedTodayMinutes === null) {
    return {
      ...base,
      status: "indisponivel",
      studiedTodayMinutes: null,
      remainingMinutes: null,
      allocations: [],
      totalSuggestedMinutes: 0,
      reason:
        "Não foi possível carregar todos os dados agora; recarregue para ver a sugestão sem números inventados.",
      warnings,
    }
  }

  const studiedTodayMinutes = cleanMinutes(input.studiedTodayMinutes)
  const remainingMinutes = Math.max(0, availableMinutes - studiedTodayMinutes)
  const scheduledTodayMinutes = cleanMinutes(input.scheduledTodayMinutes)

  // Descanso/plantão só sem bloco agendado hoje (sem contradição com o plano).
  if (input.restKind && scheduledTodayMinutes <= 0) {
    const isDuty = input.restKind === "plantao"
    return {
      ...base,
      status: input.restKind,
      studiedTodayMinutes,
      remainingMinutes,
      allocations: [],
      totalSuggestedMinutes: 0,
      reason: isDuty
        ? "Hoje é dia de plantão na sua escala e não há bloco agendado; a meta fica pausada sem apagar as pendências."
        : "Hoje é dia de descanso no seu planejamento e não há bloco agendado; a meta fica pausada sem apagar as pendências.",
      warnings,
    }
  }

  if (availableMinutes > 0 && studiedTodayMinutes >= availableMinutes) {
    return {
      ...base,
      status: "cumprida",
      studiedTodayMinutes,
      remainingMinutes: 0,
      allocations: [],
      totalSuggestedMinutes: 0,
      reason: `Você já estudou ${pluralize(studiedTodayMinutes, "minuto", "minutos")} hoje e cumpriu o tempo que separou para o dia.`,
      warnings,
    }
  }

  const blocks = pendingBlocks(input.blocks)
  const overdueReviews =
    input.overdueReviews === null ? 0 : cleanMinutes(input.overdueReviews)

  if (!input.hasPlan && blocks.length === 0 && overdueReviews <= 0) {
    return {
      ...base,
      status: "sem-plano",
      studiedTodayMinutes,
      remainingMinutes,
      allocations: [],
      totalSuggestedMinutes: 0,
      reason:
        "Sem ciclo ou plano vigente, monte um planejamento para a meta distribuir seu tempo pelas matérias do seu concurso.",
      warnings,
    }
  }

  if (blocks.length === 0 && overdueReviews <= 0) {
    return {
      ...base,
      status: "cumprida",
      studiedTodayMinutes,
      remainingMinutes,
      allocations: [],
      totalSuggestedMinutes: 0,
      reason: `Nada pendente no ciclo ou plano de ${scopeLabel} para hoje; use o tempo restante como quiser.`,
      warnings,
    }
  }

  const allocations: DailyGoalAllocation[] = []
  let left = remainingMinutes

  // 1) Revisões vencidas primeiro, sem estourar o dia. Com ciclo/plano para
  // seguir, elas ocupam no máximo metade do tempo que resta.
  if (overdueReviews > 0 && left > 0) {
    const reviewNeed = overdueReviews * DAILY_GOAL_REVIEW_MINUTES_PER_ITEM
    const cap = blocks.length > 0 ? Math.max(1, Math.ceil(left / 2)) : left
    const minutes = Math.min(left, reviewNeed, cap)
    if (minutes > 0) {
      const reviewCount = Math.min(
        overdueReviews,
        Math.max(1, Math.ceil(minutes / DAILY_GOAL_REVIEW_MINUTES_PER_ITEM)),
      )
      allocations.push({
        kind: "revisao",
        label: `${pluralize(reviewCount, "revisão vencida", "revisões vencidas")}`,
        minutes,
        reviewCount,
      })
      left -= minutes
    }
  }

  // 2) Restante na ordem vigente do plano de hoje / ciclo.
  for (const block of blocks) {
    if (left <= 0) break
    const minutes = Math.min(left, block.remainingMinutes)
    if (minutes <= 0) continue
    allocations.push({
      kind: "bloco",
      label: block.disciplineName,
      minutes,
      source: block.source,
    })
    left -= minutes
  }

  const totalSuggestedMinutes = allocations.reduce((acc, item) => acc + item.minutes, 0)
  const reviewAllocation = allocations.find((item) => item.kind === "revisao")
  const blockNames = allocations
    .filter((item) => item.kind === "bloco")
    .map((item) => item.label)

  let reason: string
  if (reviewAllocation && blockNames.length > 0) {
    reason = `Prioriza ${pluralize(reviewAllocation.reviewCount ?? 0, "revisão vencida", "revisões vencidas")} e depois segue a ordem vigente de ${scopeLabel} (${blockNames.join(", ")}).`
  } else if (reviewAllocation) {
    reason = `Prioriza ${pluralize(reviewAllocation.reviewCount ?? 0, "revisão vencida", "revisões vencidas")} dentro do tempo que você separou para hoje.`
  } else if (blockNames.length > 0) {
    const studiedNote =
      studiedTodayMinutes > 0
        ? `descontando ${pluralize(studiedTodayMinutes, "minuto já estudado", "minutos já estudados")} hoje, `
        : ""
    reason = `Segue a ordem vigente de ${scopeLabel} (${blockNames.join(", ")}), ${studiedNote}sem passar do seu tempo de hoje.`
  } else {
    reason = `Sugestão dentro do tempo que você separou para hoje em ${scopeLabel}.`
  }
  // Concordância quando só há 1 minuto restante e nada coube além disso.
  if (remainingMinutes === 1 && allocations.length > 0) {
    reason = `Resta ${pluralize(1, "minuto", "minutos")} da sua meta de hoje em ${scopeLabel}; ${pluralWord(1, "ele vai", "eles vão")} para ${allocations[0]?.label ?? "o próximo bloco"}.`
  }

  return {
    ...base,
    status: "sugerida",
    studiedTodayMinutes,
    remainingMinutes,
    allocations,
    totalSuggestedMinutes,
    reason,
    warnings,
  }
}
