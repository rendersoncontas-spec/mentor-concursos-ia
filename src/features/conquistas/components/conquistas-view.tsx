"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Image from "next/image"

import {
  Award,
  BookMarked,
  BookOpen,
  BrainCircuit,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Clock,
  Compass,
  Crosshair,
  Filter,
  Flame,
  History,
  Hourglass,
  Layers,
  ListChecks,
  Lock,
  Medal,
  Moon,
  Play,
  RotateCcw,
  Route,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Sunset,
  Target,
  TrendingUp,
  Trophy,
  UserCheck,
} from "lucide-react"

import {
  type AchievementsFacts,
  getAchievementsAction,
} from "@/application/achievements/achievements.action"
import {
  ACHIEVEMENTS_LIST,
  ACHIEVEMENT_CATEGORIES,
  type AchievementDefinition,
  type AchievementRarity,
} from "@/domain/achievements/achievements.types"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Metric } from "@/components/ui/metric"
import { Progress } from "@/components/ui/progress"
import { pluralize, pluralWord } from "@/lib/plural"
import {
  getAchievementEmblem,
  RARITY_EMBLEM_STYLES,
} from "./conquistas-emblemas"
import { cn } from "@/lib/utils"

/** Percentual exibido em pt-BR: 72,5% (inteiro continua inteiro). */
function formatPercent(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
}

function formatHours(minutes: number): number {
  return Math.floor(minutes / 60)
}

function formatDateBR(iso: string | null): string | null {
  if (!iso) return null
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return null
    return d.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    })
  } catch {
    return null
  }
}

/**
 * Renderiza ícone semântico da Lucide baseado no nome
 */
function AchievementIcon({
  name,
  className,
  unlocked,
  strokeWidth,
}: {
  name: string
  className?: string
  unlocked: boolean
  strokeWidth?: number
}) {
  const iconProps = {
    className: cn("w-6 h-6 shrink-0 transition-transform", className),
    ...(strokeWidth !== undefined ? { strokeWidth } : {}),
  }

  switch (name) {
    case "UserCheck":
      return <UserCheck {...iconProps} />
    case "Compass":
      return <Compass {...iconProps} />
    case "CalendarDays":
      return <CalendarDays {...iconProps} />
    case "CalendarPlus":
      return <CalendarPlus {...iconProps} />
    case "CalendarCheck":
      return <CalendarCheck {...iconProps} />
    case "CalendarRange":
      return <CalendarRange {...iconProps} />
    case "Play":
      return <Play {...iconProps} className={cn(iconProps.className, "fill-current")} />
    case "CheckCircle2":
    case "CheckCircle":
      return <CheckCircle2 {...iconProps} />
    case "CheckSquare":
      return <CheckSquare {...iconProps} />
    case "RotateCcw":
      return <RotateCcw {...iconProps} />
    case "Flame":
      return (
        <Flame {...iconProps} className={cn(iconProps.className, unlocked && "fill-current")} />
      )
    case "ShieldCheck":
      return <ShieldCheck {...iconProps} />
    case "Clock":
      return <Clock {...iconProps} />
    case "Hourglass":
      return <Hourglass {...iconProps} />
    case "ListChecks":
      return <ListChecks {...iconProps} />
    case "TrendingUp":
      return <TrendingUp {...iconProps} />
    case "BrainCircuit":
      return <BrainCircuit {...iconProps} />
    case "ClipboardCheck":
      return <ClipboardCheck {...iconProps} />
    case "Target":
      return <Target {...iconProps} />
    case "Layers":
      return <Layers {...iconProps} />
    case "BookOpen":
      return <BookOpen {...iconProps} />
    case "BookMarked":
      return <BookMarked {...iconProps} />
    case "History":
      return <History {...iconProps} />
    case "Route":
      return <Route {...iconProps} />
    case "Crosshair":
      return <Crosshair {...iconProps} />
    case "Sun":
      return <Sun {...iconProps} />
    case "Sunset":
      return <Sunset {...iconProps} />
    case "Moon":
      return <Moon {...iconProps} />
    case "Sparkles":
      return <Sparkles {...iconProps} />
    case "Medal":
      return <Medal {...iconProps} />
    case "Trophy":
      return <Trophy {...iconProps} />
    case "Award":
    default:
      return <Award {...iconProps} />
  }
}

interface EvaluatedAchievement {
  def: AchievementDefinition
  unlocked: boolean
  progressPct: number
  /**
   * Rótulo do progresso no card: "37%" com base de medição; "—" quando não
   * há base (sem dias planejados, sem edital, conquista ainda não
   * acompanhada pelo app) — zero sem base não é 0% (Fase 3D).
   */
  progressLabel: string
  currentValue: number
  progressText: string
  unlockedAtText?: string | undefined
}

function getAccuracyMinSample(id: string): number {
  switch (id) {
    case "ACCURACY_70":
      return 30
    case "ACCURACY_80":
      return 50
    case "ACCURACY_85":
      return 100
    case "ACCURACY_90":
      return 250
    case "ACCURACY_95":
      return 500
    default:
      return 30
  }
}

// Fase E — estados das conquistas só por borda/contraste (sem sombra, sem
// opacidade que deixava o texto das bloqueadas difícil de ler).
function getCardBackgroundClass(unlocked: boolean, progressPct: number): string {
  if (unlocked) return "bg-card border-border"
  // Em andamento se distingue da bloqueada também pela borda (sem cadeado).
  if (progressPct > 0) return "bg-card border-primary/40"
  return "bg-muted/30 border-border"
}

function getProgressBarColor(unlocked: boolean, progressPct: number): string {
  if (unlocked) return "bg-success"
  if (progressPct > 0) return "bg-primary"
  return "bg-transparent"
}

export function evaluateAchievement(
  def: AchievementDefinition,
  facts: AchievementsFacts,
): EvaluatedAchievement {
  let currentValue = 0
  let unlocked = false
  let progressText = ""
  let unlockedAtText: string | undefined = undefined
  // Fase 3D: progresso parcial que não é currentValue/target (amostra de
  // acurácia, dias da semana planejada) e rótulo "—" sem base de medição.
  let progressPctOverride: number | null = null
  let progressLabelOverride: string | null = null

  const totalHours = formatHours(facts.totalMinutes)
  // Fase 2 (contrato do servidor): constância avalia pelo RECORDE
  // (longestStreak); `streak` é só a sequência atual do texto. Fixture
  // antigo sem longestStreak cai na sequência atual.
  const streakRecord = Math.max(facts.longestStreak ?? facts.streak, facts.streak, 0)

  switch (def.id) {
    // 1. PRIMEIRA CONQUISTA
    case "FIRST_ACCOUNT":
      currentValue = 1
      unlocked = true
      progressText = "Conta criada com sucesso."
      break
    case "FIRST_ONBOARDING":
      currentValue = facts.onboardingCompleted ? 1 : 0
      unlocked = facts.onboardingCompleted
      progressText = unlocked ? "Onboarding concluído." : "Complete seu onboarding inicial."
      break
    case "FIRST_PLAN":
      currentValue = facts.plans >= 1 ? 1 : 0
      unlocked = facts.plans >= 1
      progressText = unlocked
        ? "Planejamento criado."
        : "Crie um planejamento no menu Planejamento."
      break
    case "FIRST_SESSION":
      currentValue = facts.sessions >= 1 ? 1 : 0
      unlocked = facts.sessions >= 1
      if (unlocked && facts.firstSessionAt) {
        unlockedAtText = formatDateBR(facts.firstSessionAt) ?? undefined
      }
      progressText = unlocked ? "Primeiro estudo registrado." : "Registre sua 1ª sessão de estudo."
      break
    case "FIRST_QUESTION":
      currentValue = facts.totalQuestions >= 1 ? 1 : 0
      unlocked = facts.totalQuestions >= 1
      progressText = unlocked
        ? `${pluralize(facts.totalQuestions, "questão respondida", "questões respondidas")}.`
        : "Resolva sua primeira questão."
      break
    case "FIRST_REVIEW":
      currentValue = facts.reviews >= 1 ? 1 : 0
      unlocked = facts.reviews >= 1
      progressText = unlocked
        ? `${pluralize(facts.reviews, "revisão respondida", "revisões respondidas")}.`
        : "Responda sua primeira revisão na página de Revisões."
      break

    // 2. CONSTÂNCIA
    case "STREAK_3_DAYS":
    case "STREAK_7_DAYS":
    case "STREAK_14_DAYS":
    case "STREAK_30_DAYS":
    case "STREAK_90_DAYS":
    case "STREAK_180_DAYS":
    case "STREAK_365_DAYS":
      currentValue = streakRecord
      unlocked = streakRecord >= def.targetValue
      if (unlocked) {
        progressText = `Recorde de sequência: ${pluralize(streakRecord, "dia", "dias")}.`
      } else {
        const remaining = def.targetValue - streakRecord
        progressText = `Recorde: ${pluralize(streakRecord, "dia", "dias")} · sequência atual: ${pluralize(facts.streak, "dia", "dias")}. ${pluralWord(remaining, "Falta", "Faltam")} ${pluralize(remaining, "dia", "dias")}.`
      }
      break

    // 3. VOLUME DE ESTUDO
    case "HOURS_10":
    case "HOURS_50":
    case "HOURS_100":
    case "HOURS_250":
    case "HOURS_500":
    case "HOURS_750":
    case "HOURS_1000":
    case "HOURS_2000":
    case "HOURS_3000":
    case "HOURS_5000":
      currentValue = totalHours
      unlocked = totalHours >= def.targetValue
      if (unlocked) {
        progressText = `Você já acumulou ${totalHours}h de estudo.`
      } else {
        const remaining = def.targetValue - totalHours
        progressText = `Você já acumulou ${totalHours}h. ${pluralWord(remaining, "Falta", "Faltam")} ${remaining}h.`
      }
      break

    // 4. QUESTÕES
    case "QUESTIONS_1":
    case "QUESTIONS_50":
    case "QUESTIONS_250":
    case "QUESTIONS_500":
    case "QUESTIONS_1000":
    case "QUESTIONS_2500":
    case "QUESTIONS_5000":
    case "QUESTIONS_10000":
    case "QUESTIONS_25000":
      currentValue = facts.totalQuestions
      unlocked = facts.totalQuestions >= def.targetValue
      if (unlocked) {
        progressText = `Você já resolveu ${facts.totalQuestions.toLocaleString("pt-BR")} ${pluralWord(facts.totalQuestions, "questão", "questões")}.`
      } else {
        const remaining = def.targetValue - facts.totalQuestions
        progressText = `Você já resolveu ${facts.totalQuestions}. ${pluralWord(remaining, "Falta", "Faltam")} ${pluralize(remaining, "questão", "questões")}.`
      }
      break

    // 5. DESEMPENHO EM QUESTÕES
    case "ACCURACY_70":
    case "ACCURACY_80":
    case "ACCURACY_85":
    case "ACCURACY_90":
    case "ACCURACY_95": {
      const minSample = getAccuracyMinSample(def.id)
      currentValue = facts.overallAccuracy
      const hasSample = facts.totalQuestions >= minSample
      unlocked = hasSample && facts.overallAccuracy >= def.targetValue
      if (unlocked) {
        progressText = `Acurácia comprovada: ${formatPercent(facts.overallAccuracy)}% (${pluralize(facts.totalQuestions, "questão", "questões")}).`
      } else if (!hasSample) {
        const remainingSample = minSample - facts.totalQuestions
        // Progresso visível é o da amostra (15/30 = 50%), não 0% pela
        // acurácia ainda não comprovada.
        progressPctOverride = Math.min(
          99,
          Math.max(0, Math.round((facts.totalQuestions / minSample) * 100)),
        )
        progressText = `Amostra atual: ${facts.totalQuestions}/${minSample} ${pluralWord(minSample, "questão", "questões")} (${pluralWord(remainingSample, "falta", "faltam")} ${remainingSample}).`
      } else {
        progressText = `Acurácia atual: ${formatPercent(facts.overallAccuracy)}% (meta: ${def.targetValue}%).`
      }
      break
    }

    // 6. REVISÕES
    case "REVIEWS_1":
    case "REVIEWS_10":
    case "REVIEWS_50":
    case "REVIEWS_100":
    case "REVIEWS_250":
    case "REVIEWS_500":
    case "REVIEWS_1000":
      currentValue = facts.reviews
      unlocked = facts.reviews >= def.targetValue
      if (unlocked) {
        progressText = `Você já respondeu ${facts.reviews.toLocaleString("pt-BR")} ${pluralWord(facts.reviews, "revisão", "revisões")}.`
      } else {
        const remaining = def.targetValue - facts.reviews
        progressText = `Você já respondeu ${facts.reviews}. ${pluralWord(remaining, "Falta", "Faltam")} ${pluralize(remaining, "revisão", "revisões")}.`
      }
      break

    // 7. SIMULADOS
    case "SIMULADOS_1":
    case "SIMULADOS_5":
    case "SIMULADOS_10":
    case "SIMULADOS_25":
    case "SIMULADOS_50":
    case "SIMULADOS_100":
      currentValue = facts.simulados
      unlocked = facts.simulados >= def.targetValue
      if (unlocked) {
        progressText = `Você já realizou ${pluralize(facts.simulados, "simulado", "simulados")}.`
      } else {
        const remaining = def.targetValue - facts.simulados
        progressText = `Você já realizou ${facts.simulados}. ${pluralWord(remaining, "Falta", "Faltam")} ${pluralize(remaining, "simulado", "simulados")}.`
      }
      break

    // 8. PLANEJAMENTO
    case "PLAN_CREATED":
      currentValue = facts.plans >= 1 ? 1 : 0
      unlocked = facts.plans >= 1
      progressText = unlocked ? "Planejamento ativo." : "Crie um planejamento semanal."
      break
    case "PLAN_DAY_DONE":
      currentValue = facts.planDaysDone >= 1 ? 1 : 0
      unlocked = facts.planDaysDone >= 1
      progressText = unlocked ? "Dia planejado concluído." : "Cumpra os blocos do dia de hoje."
      break
    case "PLAN_WEEK_DONE": {
      // Fase 3D: 1 de 6 dias é progresso (17%, em andamento), não 0%/
      // bloqueada. Sem dias planejados não há base: rótulo "—", sem "0 de 0".
      const total = Math.max(0, facts.planDaysTotal || 0)
      const done = Math.min(Math.max(0, facts.planDaysDone || 0), total)
      unlocked = total > 0 && done >= total
      currentValue = total > 0 ? done / total : 0
      if (total === 0) progressLabelOverride = "—"
      if (unlocked) progressText = "Semana planejada concluída."
      else if (total > 0)
        progressText = `Você cumpriu ${done} de ${total} ${pluralWord(total, "dia planejado", "dias planejados")}.`
      else progressText = "Crie um planejamento semanal para começar."
      break
    }
    case "PLAN_ADHERENCE_80":
    case "PLAN_ADHERENCE_90":
      currentValue = facts.adherencePercentage
      unlocked = facts.planDaysTotal > 0 && facts.adherencePercentage >= def.targetValue
      if (facts.planDaysTotal <= 0) {
        // Sem dias planejados a aderência não tem base: "—", nunca 0%.
        progressLabelOverride = "—"
        progressText = "Sem dias planejados nesta semana para medir a aderência."
      } else {
        progressText = unlocked
          ? `Aderência semanal de ${formatPercent(facts.adherencePercentage)}%.`
          : `Aderência atual: ${formatPercent(facts.adherencePercentage)}% (meta: ${def.targetValue}%).`
      }
      break
    case "PLAN_MASTER_4_WEEKS": {
      // Fase H: não existe histórico de aderência semana a semana. O critério
      // verificável com os dados reais é a sequência: estudar TODOS os dias
      // por 28 dias cobre todos os dias planejados dessas 4 semanas. Antes o
      // progresso marcava "1 de 4" só pela aderência da semana atual.
      // Fase 2: progresso/desbloqueio pelo recorde (longestStreak), como
      // no domínio; o texto mostra também a sequência atual.
      const fullWeeks = Math.min(4, Math.floor(streakRecord / 7))
      unlocked = facts.adherencePercentage >= 90 && streakRecord >= 28
      currentValue = unlocked ? 4 : Math.min(3, fullWeeks)
      progressText = unlocked
        ? "4 semanas seguidas estudando todos os dias."
        : `Critério verificável: estudo diário por 4 semanas (recorde: ${pluralize(streakRecord, "dia", "dias")}; sequência atual: ${pluralize(facts.streak, "dia", "dias")}).`
      break
    }
    case "REPLAN_FAST_RECOVERY":
    case "REPLAN_ROUTE_TURN":
      // Fase H: antes desbloqueava com qualquer sequência de 7 dias e dizia
      // "Pendência recuperada" — sem nenhuma pendência verificada. O app não
      // registra se um bloco redistribuído foi estudado, então a conquista
      // fica bloqueada até existir essa medição.
      currentValue = facts.replanRecoveredCount >= 1 ? 1 : 0
      unlocked = currentValue >= 1
      if (!unlocked) progressLabelOverride = "—"
      progressText = unlocked
        ? "Pendência recuperada pelo replanejamento."
        : "Esta conquista ainda não pode ser desbloqueada: o app ainda não acompanha quando uma pendência redistribuída é estudada."
      break

    // 9. COBERTURA DO EDITAL
    case "COVERAGE_FIRST_TOPIC":
      currentValue = facts.distinctTopicsStudied
      unlocked = facts.distinctTopicsStudied >= 1
      progressText = unlocked
        ? `${pluralize(facts.distinctTopicsStudied, "tópico estudado", "tópicos estudados")}.`
        : "Estude seu primeiro tópico do edital."
      break
    case "COVERAGE_25_PCT":
    case "COVERAGE_50_PCT":
    case "COVERAGE_75_PCT":
    case "COVERAGE_90_PCT":
    case "COVERAGE_100_PCT": {
      // Fase H: denominador REAL — tópicos do edital ativo, com a mesma regra
      // de "tópicos estudados" da página Disciplinas (tópicos × domínio). Antes
      // era `max(tópicos digitados, 40)`: 40 nomes distintos = "100% do edital".
      if (facts.editalTopicsTotal <= 0) {
        currentValue = 0
        unlocked = false
        progressLabelOverride = "—"
        progressText = facts.editalCoverageUnavailable
          ? "Cobertura do edital indisponível no momento."
          : "Sem edital com tópicos cadastrados para medir a cobertura."
        break
      }
      const pct = Math.min(100, Math.round((facts.editalTopicsStudied / facts.editalTopicsTotal) * 100))
      currentValue = pct
      unlocked = pct >= def.targetValue
      progressText = unlocked
        ? `Cobertura de ${pct}% (${facts.editalTopicsStudied} de ${facts.editalTopicsTotal} ${pluralWord(facts.editalTopicsTotal, "tópico", "tópicos")}).`
        : `Cobertura atual: ${pct}% (${facts.editalTopicsStudied} de ${facts.editalTopicsTotal} ${pluralWord(facts.editalTopicsTotal, "tópico", "tópicos")} do edital).`
      break
    }

    // 10. ALTA PERFORMANCE & HORÁRIOS
    case "TIME_MORNING":
      currentValue = facts.morningSessions
      unlocked = facts.morningSessions >= 5
      progressText = unlocked
        ? `${pluralize(facts.morningSessions, "sessão matinal realizada", "sessões matinais realizadas")}.`
        : `Sessões matinais: ${facts.morningSessions}/5 (${pluralWord(5 - facts.morningSessions, "falta", "faltam")} ${5 - facts.morningSessions}).`
      break
    case "TIME_AFTERNOON":
      currentValue = facts.afternoonSessions
      unlocked = facts.afternoonSessions >= 5
      progressText = unlocked
        ? `${pluralize(facts.afternoonSessions, "sessão vespertina realizada", "sessões vespertinas realizadas")}.`
        : `Sessões vespertinas: ${facts.afternoonSessions}/5 (${pluralWord(5 - facts.afternoonSessions, "falta", "faltam")} ${5 - facts.afternoonSessions}).`
      break
    case "TIME_NIGHT":
      currentValue = facts.nightSessions
      unlocked = facts.nightSessions >= 5
      progressText = unlocked
        ? `${pluralize(facts.nightSessions, "sessão noturna realizada", "sessões noturnas realizadas")}.`
        : `Sessões noturnas: ${facts.nightSessions}/5 (${pluralWord(5 - facts.nightSessions, "falta", "faltam")} ${5 - facts.nightSessions}).`
      break
    case "DISCIPLINE_STRONG_POINT":
      currentValue = facts.bestDisciplineAcc30
      unlocked = facts.bestDisciplineAcc30 >= 85
      if (!unlocked && facts.bestDisciplineAcc30 <= 0) progressLabelOverride = "—"
      if (unlocked)
        progressText = `Desempenho forte: ${formatPercent(facts.bestDisciplineAcc30)}% em matéria com ≥30 questões.`
      else if (facts.bestDisciplineAcc30 > 0)
        progressText = `Melhor aproveitamento em matéria com 30+ questões: ${formatPercent(facts.bestDisciplineAcc30)}% (meta: 85%).`
      else progressText = "Meta: 85% de acertos em uma matéria com 30+ questões respondidas."
      break
    case "DISCIPLINE_SPECIALIST":
      currentValue = facts.bestDisciplineAcc50
      unlocked = facts.bestDisciplineAcc50 >= 90
      if (!unlocked && facts.bestDisciplineAcc50 <= 0) progressLabelOverride = "—"
      if (unlocked)
        progressText = `Especialista: ${formatPercent(facts.bestDisciplineAcc50)}% em matéria com ≥50 questões.`
      else if (facts.bestDisciplineAcc50 > 0)
        progressText = `Melhor aproveitamento em matéria com 50+ questões: ${formatPercent(facts.bestDisciplineAcc50)}% (meta: 90%).`
      else progressText = "Meta: 90% de acertos em uma matéria com 50+ questões respondidas."
      break
    case "PERFORMANCE_APPROVAL_RANGE":
      currentValue = facts.simuladoAvgScore
      unlocked = facts.simulados >= 3 && facts.simuladoAvgScore >= 90
      if (unlocked) {
        progressText = `Média em simulados: ${formatPercent(facts.simuladoAvgScore)}%.`
      } else if (facts.simulados < 3) {
        progressPctOverride = Math.min(99, Math.round((facts.simulados / 3) * 100))
        progressText = `Simulados realizados: ${facts.simulados}/3 para validação estatística.`
      } else {
        progressText = `Média atual em simulados: ${formatPercent(facts.simuladoAvgScore)}% (meta: 90%).`
      }
      break

    default:
      currentValue = 0
      unlocked = false
      progressText = "Continue estudando para desbloquear."
  }

  // Fase 2 (contrato do servidor): `unlockedAchievementIds` é a lista
  // AUTORITATIVA (derivadas ∪ persistidas). A derivação acima só calcula
  // progresso/texto — quem decide desbloqueio é a lista, então conquista
  // persistida não volta a cinza quando sequência/acurácia caem ou um
  // simulado é excluído. Sem a lista (fixture antigo), vale a derivação,
  // com persistido avulso também contando como desbloqueado.
  const persistedUnlock = facts.persistedUnlocks?.find(
    (unlock) => unlock.achievementId === def.id,
  )
  if (persistedUnlock && !unlockedAtText) {
    unlockedAtText = formatDateBR(persistedUnlock.unlockedAt) ?? undefined
  }
  const derivedUnlocked = unlocked
  if (Array.isArray(facts.unlockedAchievementIds)) {
    unlocked = facts.unlockedAchievementIds.includes(def.id)
  } else if (persistedUnlock) {
    unlocked = true
  }
  if (unlocked && !derivedUnlocked) {
    // Desbloqueada pela lista/persistência, mas os fatos atuais já não
    // derivam: o texto de progresso não pode contradizer a medalha.
    // Promessa de permanência só com unlockPersistence="persisted".
    progressText =
      facts.unlockPersistence === "persisted"
        ? "Conquista registrada na sua conta: continua desbloqueada."
        : "Conquista desbloqueada."
  }

  let progressPct = 0
  if (unlocked) {
    progressPct = 100
  } else if (progressPctOverride !== null) {
    progressPct = progressPctOverride
  } else if (def.targetValue > 0) {
    // Não desbloqueada nunca mostra 100% (ex.: valor atual acima da meta,
    // mas fora da lista autoritativa).
    progressPct = Math.min(99, Math.max(0, Math.round((currentValue / def.targetValue) * 100)))
  }

  return {
    def,
    unlocked,
    progressPct,
    progressLabel: unlocked ? "100%" : (progressLabelOverride ?? `${progressPct}%`),
    currentValue,
    progressText,
    unlockedAtText,
  }
}

/**
 * Ids desbloqueados para celebração/contagem, pelo contrato da Fase 2:
 * a lista autoritativa do servidor quando presente (filtrada ao catálogo,
 * sem duplicar); senão, a derivação da tela (fixture antigo).
 */
export function authoritativeUnlockedIds(facts: AchievementsFacts): string[] {
  if (Array.isArray(facts.unlockedAchievementIds)) {
    const unlocked = new Set(facts.unlockedAchievementIds)
    return ACHIEVEMENTS_LIST.map((def) => def.id).filter((id) => unlocked.has(id))
  }
  return ACHIEVEMENTS_LIST.filter((def) => evaluateAchievement(def, facts).unlocked).map(
    (def) => def.id,
  )
}

/**
 * Cópia de permanência: só quando o servidor confirma a persistência
 * ("persisted"). Sem a migração ("unavailable" ou campo ausente) a tela
 * não promete o que o banco ainda não garante — e também não alarma.
 */
export function unlockPermanenceNote(
  facts: Pick<AchievementsFacts, "unlockPersistence"> | null | undefined,
): string | null {
  return facts?.unlockPersistence === "persisted"
    ? "Conquistas desbloqueadas ficam registradas na sua conta e não voltam a bloquear."
    : null
}

// Fase E — raridade como rótulo discreto com um ponto de cor (antes: selos
// coloridos em caixa alta, um azul, um roxo e um âmbar, em todo card).
const RARITY_LABELS: Record<AchievementRarity, { label: string; class: string }> = {
  comum: { label: "Comum", class: "bg-muted-foreground/40" },
  rara: { label: "Rara", class: "bg-info" },
  epica: { label: "Épica", class: "bg-primary" },
  lendaria: { label: "Lendária", class: "bg-accent" },
}

/**
 * Medalha realista de cada raridade (public/conquistas/, fundo transparente,
 * altura 512px). Mapa único: card e modal de celebração leem daqui.
 */
export const RARITY_MEDALS: Record<AchievementRarity, string> = {
  comum: "/conquistas/medalha-comum.webp",
  rara: "/conquistas/medalha-rara.webp",
  epica: "/conquistas/medalha-epica.webp",
  lendaria: "/conquistas/medalha-lendaria.webp",
}

/** Texto alternativo em português: "Medalha comum", "Medalha lendária"… */
export function rarityMedalAlt(rarity: AchievementRarity): string {
  return `Medalha ${RARITY_LABELS[rarity].label.toLowerCase()}`
}

/** Situação visual da conquista no card: três desenhos bem distintos. */
export type AchievementVisualState = "concluida" | "em_andamento" | "bloqueada"

/**
 * Em andamento (progresso > 0, ainda não desbloqueada) NÃO é bloqueada:
 * medalha em cor (só um pouco dessaturada), selo de progresso e nenhum
 * cadeado. Cadeado + cinza ficam só para bloqueada sem progresso.
 */
export function achievementVisualState(
  unlocked: boolean,
  progressPct: number,
): AchievementVisualState {
  if (unlocked) return "concluida"
  if (progressPct > 0) return "em_andamento"
  return "bloqueada"
}

/**
 * Fonte do valor gravado no emblema ("1000h", "25 mil"). Antes era 8px fixo
 * no card — ilegível. Agora é 11px no card (piso de fonte do projeto,
 * também para o valor longo), sobre plaquinha escura translúcida que
 * segura o contraste em qualquer metal.
 */
export function engravingTextClass(engraving: string, size: "card" | "modal"): string {
  if (size === "modal") return engraving.length <= 4 ? "text-base" : "text-sm"
  return "text-[11px]"
}

/**
 * Medalha realista da raridade com o emblema próprio da conquista no centro
 * do disco (símbolo + valor gravado, em medalhão metálico com relevo).
 * O centro do disco fica a ~66% da altura da imagem (fita em cima) nas 4
 * medalhas. Bloqueada sem progresso: cinza/esmaecida, com cadeado. Em
 * andamento: em cor dessaturada, com selo de progresso e sem cadeado.
 */
function AchievementMedal({
  def,
  unlocked,
  progressPct = unlocked ? 100 : 0,
  size,
}: {
  def: AchievementDefinition
  unlocked: boolean
  progressPct?: number
  size: "card" | "modal"
}) {
  const emblem = getAchievementEmblem(def)
  const isModal = size === "modal"
  const visualState = achievementVisualState(unlocked, progressPct)
  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center",
        isModal ? "h-44 w-[124px]" : "h-[92px] w-16",
      )}
    >
      <div
        className={cn(
          "relative flex items-center justify-center",
          visualState === "bloqueada" && "opacity-50 grayscale",
          visualState === "em_andamento" && "opacity-90 saturate-[0.7]",
        )}
      >
        <Image
          src={RARITY_MEDALS[def.rarity]}
          alt={rarityMedalAlt(def.rarity)}
          width={332}
          height={512}
          loading="lazy"
          sizes={isModal ? "124px" : "64px"}
          className={cn("w-auto object-contain", isModal ? "h-44" : "h-[92px]")}
        />
        {/* Emblema central um pouco maior (40px no card de 92px) para o valor
            gravado caber legível; o card compensa no respiro, sem crescer
            espaço vazio. */}
        <span
          aria-hidden
          style={RARITY_EMBLEM_STYLES[def.rarity]}
          className={cn(
            "absolute left-1/2 top-[66%] flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border",
            isModal ? "h-[76px] w-[76px] gap-0.5" : "h-10 w-10",
          )}
        >
          <AchievementIcon
            name={emblem.iconName}
            unlocked={unlocked}
            strokeWidth={2.5}
            className={cn(
              "drop-shadow-[0_1px_1px_rgba(0,0,0,0.55)]",
              isModal ? "h-9 w-9" : "h-[18px] w-[18px]",
            )}
          />
          {emblem.engraving && (
            <span
              className={cn(
                "whitespace-nowrap rounded-full bg-black/30 font-extrabold leading-none tracking-tight [text-shadow:0_1px_1px_rgba(0,0,0,0.7)]",
                isModal ? "px-1.5 py-0.5" : "px-0.5 py-px",
                engravingTextClass(emblem.engraving, size),
              )}
            >
              {emblem.engraving}
            </span>
          )}
        </span>
      </div>
      {visualState === "bloqueada" && (
        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
          <Lock aria-label="Bloqueada" className="h-3.5 w-3.5" />
        </span>
      )}
      {visualState === "em_andamento" && (
        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-primary/40 bg-card text-primary">
          <TrendingUp aria-label="Em andamento" className="h-3.5 w-3.5" />
        </span>
      )}
    </div>
  )
}

/** Chave do localStorage com as conquistas já celebradas, separada por usuário. */
export function seenAchievementsStorageKey(userId: string): string {
  return `conquistas-celebradas:${userId}`
}

export interface CelebrationPlan {
  /** Ids desbloqueados nunca vistos neste aparelho: celebrar agora. */
  celebrateIds: string[]
  /** Conjunto completo a gravar como "já visto" (união do anterior com o atual). */
  nextSeenIds: string[]
  /** true quando ainda não havia registro neste aparelho para este usuário. */
  firstVisit: boolean
}

/**
 * Decide o que celebrar ao abrir /conquistas. Lógica pura (testável sem tela).
 *
 * Primeira visita neste aparelho (seenIds === null) NÃO celebra nada: marca
 * as conquistas atuais como vistas em silêncio. Sem isso, quem já tem 20
 * conquistas receberia 20 modais de uma vez ao estrear a medalha realista —
 * a opção menos irritante é celebrar só o que desbloquear daqui para frente.
 */
export function planCelebration(
  seenIds: readonly string[] | null,
  unlockedIds: readonly string[],
): CelebrationPlan {
  const unlocked = [...new Set(unlockedIds)]
  if (seenIds === null) {
    return { celebrateIds: [], nextSeenIds: unlocked, firstVisit: true }
  }
  const seen = new Set(seenIds)
  return {
    celebrateIds: unlocked.filter((id) => !seen.has(id)),
    nextSeenIds: [...new Set([...seenIds, ...unlocked])],
    firstVisit: false,
  }
}

/** Avança a fila de celebração em uma conquista. Lógica pura. */
export function advanceCelebrationQueue<T>(queue: readonly T[]): T[] {
  return queue.slice(1)
}

/**
 * Fecha a fila inteira de uma vez ("Fechar todas", Fase 3D): quem
 * desbloqueou várias conquistas não precisa clicar modal por modal. As
 * vistas já foram gravadas antes de mostrar, então nada re-celebra depois.
 */
export function dismissAllCelebrations<T>(queue: readonly T[]): T[] {
  void queue
  return []
}

/**
 * Mensagem única de falha (pt-BR, honesta): falha de leitura não é perda de
 * conquista. O texto cru do servidor nunca vai para a tela.
 */
export const ACHIEVEMENTS_LOAD_ERROR_MESSAGE =
  "Não foi possível carregar suas conquistas agora. Isso não significa que você perdeu conquistas — tente de novo em instantes."

/**
 * Resultado da carga já classificado para a tela: ou fatos confiáveis, ou
 * falha. Não existe meio-termo renderizável — fato parcial/zerado por falha
 * mostraria medalha "re-bloqueada" e envenenaria o registro de vistas.
 */
export type AchievementsLoadOutcome =
  | { kind: "success"; facts: AchievementsFacts }
  | { kind: "failure"; message: string }

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * Sinal de falha/indisponibilidade num nível da resposta. Contrato real
 * da Fase 2: `{ data, error, unavailableSources? }` — `data` só vem com
 * todas as fontes ok; falha é `data: null` + `error` + `unavailableSources`
 * não vazio. Defensivo também quanto a campos futuros de
 * erro/indisponibilidade (no envelope ou nos fatos). `unlockPersistence:
 * "unavailable"` NÃO é falha da carga: é a degradação sem a migração
 * (fatos válidos, só sem promessa de permanência). `editalCoverageUnavailable`
 * sozinho também não derruba (compatibilidade; no contrato atual a falha
 * de cobertura já vem como `unavailableSources`).
 */
function hasFailureFlag(record: Record<string, unknown>): boolean {
  const booleanFlags = [
    "unavailable",
    "factsUnavailable",
    "achievementsUnavailable",
    "isUnavailable",
    "indisponivel",
    "degraded",
    "partial",
    "partialFailure",
    "failed",
    "hasError",
  ]
  if (booleanFlags.some((flag) => record[flag] === true)) return true
  if (record["ok"] === false || record["success"] === false) return true
  const status = record["status"]
  if (
    typeof status === "string" &&
    ["error", "failed", "failure", "unavailable", "indisponivel", "partial"].includes(
      status.toLowerCase(),
    )
  ) {
    return true
  }
  const error = record["error"]
  if (
    typeof error === "string"
      ? error.trim().length > 0
      : error !== null && error !== undefined && error !== false
  ) {
    return true
  }
  const errors = record["errors"]
  if (Array.isArray(errors) && errors.length > 0) return true
  // Contrato real da Fase 2: `unavailableSources` não vazio é falha,
  // mesmo se vier junto de `data`/sem `error` (defesa: a guarda de
  // celebração do domínio é a mesma). Lista vazia = todas as fontes ok.
  // Campo presente mas malformado também é falha, nunca sucesso.
  for (const key of ["unavailableSources", "failedSources"]) {
    if (key in record) {
      const sources = record[key]
      if (!Array.isArray(sources) || sources.length > 0) return true
    }
  }
  return false
}

/** Fatos utilizáveis têm os contadores centrais como números finitos. */
function hasUsableFactsShape(record: Record<string, unknown>): boolean {
  const coreCounters = [
    "streak",
    "totalMinutes",
    "totalQuestions",
    "reviews",
    "simulados",
    "sessions",
    "plans",
  ]
  if (
    !coreCounters.every(
      (field) => typeof record[field] === "number" && Number.isFinite(record[field]),
    )
  ) {
    return false
  }
  // Campos da Fase 2 são opcionais (fixture antigo), mas se vierem têm de
  // vir íntegros: lista autoritativa malformada re-bloquearia medalha
  // persistida em silêncio — isso é falha honesta, não sucesso.
  if ("longestStreak" in record && record["longestStreak"] !== undefined) {
    const longest = record["longestStreak"]
    if (typeof longest !== "number" || !Number.isFinite(longest)) return false
  }
  if ("unlockedAchievementIds" in record && record["unlockedAchievementIds"] !== undefined) {
    const ids = record["unlockedAchievementIds"]
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return false
  }
  if ("persistedUnlocks" in record && record["persistedUnlocks"] !== undefined) {
    const unlocks = record["persistedUnlocks"]
    if (
      !Array.isArray(unlocks) ||
      !unlocks.every((unlock) => {
        const item = asRecord(unlock)
        return (
          item !== null &&
          typeof item["achievementId"] === "string" &&
          typeof item["unlockedAt"] === "string"
        )
      })
    ) {
      return false
    }
  }
  if ("unlockPersistence" in record && record["unlockPersistence"] !== undefined) {
    const persistence = record["unlockPersistence"]
    if (persistence !== "persisted" && persistence !== "unavailable") return false
  }
  return true
}

/**
 * Classifica a resposta da Server Action. Sucesso só com fatos íntegros e
 * nenhum sinal de erro em nenhum nível; qualquer outra coisa (erro no
 * envelope mesmo com `data`, flag de indisponibilidade, payload vazio ou
 * malformado) é falha — a tela mostra o erro e não avalia conquista alguma
 * a partir daí. Também aceita, por defesa, os fatos direto na resposta ou
 * aninhados em `facts`, caso o contrato mude.
 */
export function classifyAchievementsResponse(response: unknown): AchievementsLoadOutcome {
  const failure: AchievementsLoadOutcome = {
    kind: "failure",
    message: ACHIEVEMENTS_LOAD_ERROR_MESSAGE,
  }
  const envelope = asRecord(response)
  if (!envelope || hasFailureFlag(envelope)) return failure
  // Contrato da Fase 2: `data: null` é falha explícita (mesmo sem `error`
  // e sem `unavailableSources`), nunca "conta nova zerada" — conta nova é
  // `data` presente com zeros legítimos. `data` presente mas não-objeto
  // também é payload malformado.
  if ("data" in envelope && asRecord(envelope["data"]) === null) return failure
  const nested = asRecord(envelope["data"]) ?? asRecord(envelope["facts"]) ?? envelope
  if (hasFailureFlag(nested)) return failure
  const factsRecord = asRecord(nested["facts"]) ?? nested
  if (hasFailureFlag(factsRecord) || !hasUsableFactsShape(factsRecord)) return failure
  return { kind: "success", facts: factsRecord as unknown as AchievementsFacts }
}

/**
 * Plano de celebração da carga: falha não celebra nem marca vistas (retorna
 * null e quem chama não grava nada no localStorage). Assim, primeira visita
 * com falha não grava vistas parciais — quando a leitura voltar, continua
 * sendo primeira visita e nada do que já existia celebra como "novo".
 */
export function planCelebrationForOutcome(
  outcome: AchievementsLoadOutcome,
  seenIds: readonly string[] | null,
  unlockedIds: readonly string[],
): CelebrationPlan | null {
  if (outcome.kind !== "success") return null
  return planCelebration(seenIds, unlockedIds)
}

/** Rótulo do filtro de situação: contagem só com dados na mão, nunca zero enganoso. */
export function formatStatusFilterLabel(label: string, count: number | null): string {
  return count === null ? label : `${label} (${count})`
}

/** Lê os ids já celebrados; registro ausente ou corrompido = primeira visita. */
function readSeenAchievementIds(userId: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(seenAchievementsStorageKey(userId))
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return parsed.filter((id): id is string => typeof id === "string")
  } catch {
    return null
  }
}

function writeSeenAchievementIds(userId: string, ids: readonly string[]): void {
  try {
    window.localStorage.setItem(seenAchievementsStorageKey(userId), JSON.stringify(ids))
  } catch {
    // Sem espaço/permissão no aparelho: a celebração pode repetir na próxima
    // visita, mas a tela de conquistas não pode quebrar por isso.
  }
}

/**
 * Carregamento honesto: skeleton espelhando o layout (faixa de métricas +
 * grade de cards), sem contagem zerada fingindo dado. Os filtros aparecem
 * sem números e desabilitados até os fatos chegarem.
 */
function ConquistasSummarySkeleton() {
  return (
    <div
      aria-hidden
      className="grid grid-cols-3 border-y border-border lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]"
    >
      <div className="col-span-3 min-w-0 space-y-2 border-b border-border px-4 py-3 lg:col-span-1 lg:border-b-0 lg:border-r">
        <div className="h-4 w-32 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="h-2 w-full animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
      </div>
      {[0, 1, 2].map((index) => (
        <div
          key={index}
          className={cn("space-y-2 px-4 py-3", index > 0 && "border-l border-border")}
        >
          <div className="h-3 w-20 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="h-5 w-10 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  )
}

function ConquistasCardsSkeleton() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Carregando conquistas…</span>
      <div aria-hidden className="space-y-3">
        <div className="h-5 w-44 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 min-[1600px]:grid-cols-4">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div
              key={index}
              className="flex flex-col justify-between gap-2.5 rounded-lg border border-border bg-card p-3.5 sm:p-4"
            >
              <div className="flex items-center gap-3">
                <div className="h-[92px] w-16 shrink-0 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-4/5 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                  <div className="h-3 w-16 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                </div>
              </div>
              <div className="h-3 w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="h-1.5 w-full animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function ConquistasView({
  initialData = null,
}: {
  /** Resposta bruta da action, lida no servidor; classificada aqui dentro
   *  pela mesma regra da carga no navegador (falha nunca vira zero). */
  initialData?: unknown
}) {
  const [initialOutcome] = useState<AchievementsLoadOutcome | null>(() =>
    initialData ? classifyAchievementsResponse(initialData) : null,
  )
  const hasInitialFacts = initialOutcome?.kind === "success"
  const [facts, setFacts] = useState<AchievementsFacts | null>(
    hasInitialFacts ? initialOutcome.facts : null,
  )
  const [isLoading, setIsLoading] = useState(!hasInitialFacts)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Fila do modal de celebração: conquistas desbloqueadas nunca vistas neste
  // aparelho, mostradas uma por vez. Quem impede celebrar duas vezes é o
  // registro de vistas gravado antes de mostrar (planCelebration): recarga,
  // "tentar de novo" e renderização dupla leem o registro já atualizado.
  const [celebrationQueue, setCelebrationQueue] = useState<AchievementDefinition[]>([])
  // Só a carga mais recente vale: resposta atrasada de uma tentativa antiga
  // não sobrescreve a nova nem celebra/marcar vistas fora de hora.
  const loadSequence = useRef(0)

  // Filtros
  const [statusFilter, setStatusFilter] = useState<
    "todas" | "conquistadas" | "em_progresso" | "bloqueadas"
  >("todas")
  const [selectedCategory, setSelectedCategory] = useState<string>("todas")
  const [searchQuery, setSearchQuery] = useState<string>("")

  // Momento do desbloqueio: compara as desbloqueadas com as já celebradas
  // neste aparelho (localStorage por usuário, sem migração). Na primeira
  // visita marca tudo como visto sem modal (ver planCelebration); depois,
  // só o desbloqueio novo celebra, uma vez. Grava antes de mostrar: fechar
  // no Esc, no toque fora ou recarregar não repete. Só roda em sucesso
  // limpo — falha não marca vistas. Vale igual para a carga do servidor
  // (initialData) e para a carga no navegador.
  const celebrateUnlocks = useCallback(
    (data: AchievementsFacts, outcome: AchievementsLoadOutcome) => {
      const userId = data.userId
      if (!userId) return
      // Lista autoritativa do servidor (derivadas ∪ persistidas);
      // só cai na derivação da tela sem o campo (fixture antigo).
      const unlockedIds = authoritativeUnlockedIds(data)
      const plan = planCelebrationForOutcome(outcome, readSeenAchievementIds(userId), unlockedIds)
      if (!plan) return
      writeSeenAchievementIds(userId, plan.nextSeenIds)
      if (plan.celebrateIds.length === 0) return
      const celebrate = new Set(plan.celebrateIds)
      // Acrescenta à fila sem descartar o que ainda não foi mostrado
      // nem duplicar id já enfileirado.
      setCelebrationQueue((queue) => {
        const queued = new Set(queue.map((def) => def.id))
        const fresh = ACHIEVEMENTS_LIST.filter(
          (def) => celebrate.has(def.id) && !queued.has(def.id),
        )
        return [...queue, ...fresh]
      })
    },
    [],
  )

  const load = useCallback(() => {
    void (async () => {
      const sequence = ++loadSequence.current
      setIsLoading(true)
      // O erro anterior fica na tela durante a nova tentativa (botão mostra
      // "Tentando de novo…"); só some quando uma carga limpa chegar.
      let outcome: AchievementsLoadOutcome
      try {
        outcome = classifyAchievementsResponse(await getAchievementsAction())
      } catch {
        // Action rejeitou (rede/servidor): é falha, não zero. Antes, a
        // exceção escapava e a tela ficava em "carregando" para sempre.
        outcome = { kind: "failure", message: ACHIEVEMENTS_LOAD_ERROR_MESSAGE }
      }
      if (sequence !== loadSequence.current) return
      if (outcome.kind === "success") {
        const data = outcome.facts
        setFacts(data)
        setLoadError(null)
        celebrateUnlocks(data, outcome)
      } else {
        // Falha: não avalia conquista, não marca vistas, não celebra e não
        // apaga os fatos bons anteriores (se houver, eles continuam na tela
        // com o aviso; se não houver, só o estado de erro aparece).
        setLoadError(outcome.message)
      }
      setIsLoading(false)
    })()
  }, [celebrateUnlocks])

  const initialCelebrationDoneRef = useRef(false)
  useEffect(() => {
    // Fatos já vieram do servidor: só a celebração (localStorage) roda no
    // navegador, uma vez. Sem fatos iniciais (ou falha no servidor), a
    // carga normal acontece aqui, como antes.
    if (initialOutcome?.kind === "success") {
      if (!initialCelebrationDoneRef.current) {
        initialCelebrationDoneRef.current = true
        celebrateUnlocks(initialOutcome.facts, initialOutcome)
      }
      return
    }
    load()
  }, [load, initialOutcome, celebrateUnlocks])

  // Avaliação de todas as conquistas
  const evaluatedAchievements = useMemo(() => {
    if (!facts) return []
    return ACHIEVEMENTS_LIST.map((def) => evaluateAchievement(def, facts))
  }, [facts])

  const celebrating = celebrationQueue[0] ?? null
  const advanceCelebration = useCallback(() => {
    setCelebrationQueue((queue) => advanceCelebrationQueue(queue))
  }, [])
  const dismissAll = useCallback(() => {
    setCelebrationQueue((queue) => dismissAllCelebrations(queue))
  }, [])

  // Métricas gerais de progresso
  const totalCount = ACHIEVEMENTS_LIST.length
  const unlockedCount = useMemo(() => {
    return evaluatedAchievements.filter((a) => a.unlocked).length
  }, [evaluatedAchievements])

  const inProgressCount = useMemo(() => {
    return evaluatedAchievements.filter((a) => !a.unlocked && a.progressPct > 0).length
  }, [evaluatedAchievements])

  const lockedCount = totalCount - unlockedCount - inProgressCount
  const overallPercentage = totalCount > 0 ? Math.round((unlockedCount / totalCount) * 100) : 0

  // Conquistas filtradas
  const filteredAchievements = useMemo(() => {
    return evaluatedAchievements.filter((item) => {
      // Filtro de status
      if (statusFilter === "conquistadas" && !item.unlocked) return false
      if (statusFilter === "em_progresso" && (item.unlocked || item.progressPct === 0)) return false
      if (statusFilter === "bloqueadas" && (item.unlocked || item.progressPct > 0)) return false

      // Filtro de categoria
      if (selectedCategory !== "todas" && item.def.categoryId !== selectedCategory) return false

      // Busca por título ou descrição
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        const matchTitle = item.def.title.toLowerCase().includes(q)
        const matchDesc = item.def.description.toLowerCase().includes(q)
        if (!matchTitle && !matchDesc) return false
      }

      return true
    })
  }, [evaluatedAchievements, statusFilter, selectedCategory, searchQuery])

  // Agrupamento por categoria
  const categoriesWithItems = useMemo(() => {
    return ACHIEVEMENT_CATEGORIES.map((cat) => {
      const items = filteredAchievements.filter((a) => a.def.categoryId === cat.id)
      const allCategoryItems = evaluatedAchievements.filter((a) => a.def.categoryId === cat.id)
      const catUnlocked = allCategoryItems.filter((a) => a.unlocked).length
      const catTotal = allCategoryItems.length
      const catPct = catTotal > 0 ? Math.round((catUnlocked / catTotal) * 100) : 0

      return {
        ...cat,
        items,
        totalInCat: catTotal,
        unlockedInCat: catUnlocked,
        catPct,
      }
    }).filter((cat) => cat.items.length > 0)
  }, [filteredAchievements, evaluatedAchievements])

  const hasFacts = facts !== null
  const isInitialLoading = isLoading && !hasFacts && !loadError
  const showErrorCard = !hasFacts && loadError !== null

  return (
    <div className="space-y-5 pb-8" aria-busy={isLoading}>
      {/* Resumo — Fase E: o título está no cabeçalho fixo; aqui uma faixa de
          métricas (antes: H1 repetido + banner com 3 blocos coloridos).
          Métrica só com fatos na mão; carregando mostra skeleton no lugar. */}
      {isInitialLoading && <ConquistasSummarySkeleton />}
      {hasFacts && (
        <div className="grid grid-cols-3 border-y border-border lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
          <div className="col-span-3 min-w-0 space-y-2 border-b border-border px-4 py-3 lg:col-span-1 lg:border-b-0 lg:border-r">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs text-muted-foreground">Progresso geral</span>
              <span className="text-sm font-semibold tabular-nums text-foreground">
                {overallPercentage}%{" "}
                <span className="font-normal text-muted-foreground">
                  ({unlockedCount} de {totalCount})
                </span>
              </span>
            </div>
            <Progress value={overallPercentage} aria-label="Progresso geral das conquistas" />
          </div>
          <Metric className="px-4 py-3" label="Conquistadas" value={unlockedCount} />
          <Metric className="border-l border-border px-4 py-3" label="Em progresso" value={inProgressCount} />
          <Metric className="border-l border-border px-4 py-3" label="Bloqueadas" value={lockedCount} tone="muted" />
        </div>
      )}

      {/* Permanência só é prometida com unlockPersistence="persisted"
          (migração aplicada e gravação ok); sem ela, nenhum texto. */}
      {hasFacts && unlockPermanenceNote(facts) && (
        <p className="text-xs text-muted-foreground">{unlockPermanenceNote(facts)}</p>
      )}

      {/* Filtros e busca — sem fatos, sem contagem (nada de "Conquistadas
          (0)"/"Bloqueadas (70)" durante carga ou falha) e desabilitados.
          No celular cada filtro tem toque mínimo de 40px; desktop igual. */}
      {!showErrorCard && (
      <div className="flex flex-col items-stretch justify-between gap-3 md:flex-row md:items-center">
        <div
          role="group"
          aria-label="Filtrar por situação"
          className="inline-flex max-w-full items-center self-start overflow-x-auto rounded-md bg-muted p-0.5"
        >
          {(
            [
              ["todas", "Todas", totalCount],
              ["conquistadas", "Conquistadas", unlockedCount],
              ["em_progresso", "Em progresso", inProgressCount],
              ["bloqueadas", "Bloqueadas", lockedCount],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              disabled={!hasFacts}
              onClick={() => setStatusFilter(id)}
              aria-pressed={statusFilter === id}
              className={cn(
                "inline-flex items-center justify-center whitespace-nowrap rounded-[5px] px-3 py-1 text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-10 disabled:cursor-not-allowed disabled:opacity-60",
                statusFilter === id
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {formatStatusFilterLabel(label, hasFacts ? count : null)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-64">
            <Search aria-hidden className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              placeholder="Buscar conquista…"
              aria-label="Buscar conquista"
              disabled={!hasFacts}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-8 w-full rounded-md border border-input bg-card pl-8 pr-3 text-base sm:text-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-10 disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>

          <select
            value={selectedCategory}
            disabled={!hasFacts}
            onChange={(e) => setSelectedCategory(e.target.value)}
            aria-label="Filtrar por categoria"
            className="h-8 shrink-0 rounded-md border border-input bg-card px-2.5 text-base sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-10 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="todas">Todas as categorias</option>
            {ACHIEVEMENT_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.title}
              </option>
            ))}
          </select>
        </div>
      </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          ESTADOS DE CARREGAMENTO / ERRO / CONTEÚDO
          Falha sem fatos anteriores: só o erro (nenhuma medalha avaliada,
          nenhuma contagem). Falha com fatos bons anteriores: aviso + os
          fatos continuam — nada de medalha "re-bloqueada" por falha.
          ═══════════════════════════════════════════════════════════════ */}
      {isInitialLoading && <ConquistasCardsSkeleton />}

      {showErrorCard && (
        <div
          role="alert"
          className="flex flex-col items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-5 text-center"
        >
          <p className="text-sm font-medium text-destructive">{loadError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={load}
            className="max-md:min-h-10"
          >
            {isLoading ? "Tentando de novo…" : "Tentar novamente"}
          </Button>
        </div>
      )}

      {hasFacts && loadError && (
        <div
          role="alert"
          className="flex flex-col items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-center sm:flex-row sm:text-left"
        >
          <p className="text-sm font-medium text-destructive">
            {loadError} Mostrando suas conquistas da última leitura.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={load}
            className="shrink-0 max-md:min-h-10"
          >
            {isLoading ? "Tentando de novo…" : "Tentar novamente"}
          </Button>
        </div>
      )}

      {hasFacts && categoriesWithItems.length === 0 && (
        <div className="rounded-lg border border-dashed border-border">
          <EmptyState
            icon={Filter}
            title="Nenhuma conquista encontrada"
            description="Ajuste os filtros ou o termo de busca para ver as conquistas."
          />
        </div>
      )}

      {hasFacts && categoriesWithItems.length > 0 && (
        <div className="space-y-6">
          {categoriesWithItems.map((cat) => (
            <section key={cat.id} aria-label={cat.title} className="space-y-3">
              {/* Header da Categoria */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    <h2 className="type-h3 text-foreground">
                      {cat.title}
                    </h2>
                  </div>
                  <p className="text-xs text-muted-foreground">{cat.subtitle}</p>
                </div>

                <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {cat.unlockedInCat} de {cat.totalInCat}
                  </span>
                  <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${cat.catPct}%`, backgroundColor: cat.color }}
                    />
                  </div>
                </div>
              </div>

              {/* Grid dos Cards de Conquista */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 min-[1600px]:grid-cols-4">
                {cat.items.map(({ def, unlocked, progressPct, progressLabel, progressText, unlockedAtText }) => {
                  const rarity = RARITY_LABELS[def.rarity]
                  const visualState = achievementVisualState(unlocked, progressPct)

                  return (
                    <div
                      key={def.id}
                      className={cn(
                        "rounded-lg border p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 relative",
                        getCardBackgroundClass(unlocked, progressPct),
                      )}
                    >
                      {/* Topo do Card: Ícone Semântico + Rarity Badge */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {/* Medalha realista da raridade (92px, cabe no
                              celular) com o emblema próprio da conquista
                              no centro; bloqueada sem progresso em cinza com
                              cadeado, em andamento em cor e sem cadeado. */}
                          <AchievementMedal
                            def={def}
                            unlocked={unlocked}
                            progressPct={progressPct}
                            size="card"
                          />

                          <div className="min-w-0 space-y-0.5">
                            {/* Fase E: título em até 2 linhas (antes era cortado com "…") */}
                            <h3 className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
                              {def.title}
                            </h3>
                            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", rarity.class)} />
                              {rarity.label}
                            </span>
                          </div>
                        </div>

                        {/* Selo de situação: concluída ou em andamento
                            (bloqueada sem progresso já tem o cadeado). */}
                        {visualState === "concluida" && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-success">
                            <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                            Concluída
                          </span>
                        )}
                        {visualState === "em_andamento" && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary">
                            <TrendingUp aria-hidden className="h-3.5 w-3.5" />
                            Em andamento
                          </span>
                        )}
                      </div>

                      {/* Descrição */}
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {def.description}
                      </p>

                      {/* Barra de Progresso & Rótulo de Status */}
                      <div className="space-y-1.5 border-t border-border pt-2.5">
                        <div className="flex items-center justify-between gap-3 text-xs leading-tight">
                          <span
                            className={cn(
                              "min-w-0 truncate",
                              unlocked ? "text-success" : "text-muted-foreground",
                            )}
                            title={unlockedAtText ? `Conquistada em ${unlockedAtText}` : progressText}
                          >
                            {unlockedAtText ? `Conquistada em ${unlockedAtText}` : progressText}
                          </span>
                          <span className="tabular-nums font-semibold text-foreground shrink-0">
                            {progressLabel}
                          </span>
                        </div>

                        {/* Mini Barra de Progresso */}
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all duration-500",
                              getProgressBarColor(unlocked, progressPct),
                            )}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Celebração de desbloqueio novo: medalha grande, nome e raridade, uma
          por vez. Radix cuida de Esc, toque fora, X e foco (devolve ao fechar);
          sem som e sem animação para quem prefere movimento reduzido. */}
      <Dialog
        open={celebrating !== null}
        onOpenChange={(open) => {
          if (!open) advanceCelebration()
        }}
      >
        {celebrating && (
          <DialogContent className="max-w-sm gap-3 text-center motion-reduce:animate-none">
            <div className="space-y-1">
              <DialogTitle className="text-center">Conquista desbloqueada!</DialogTitle>
              <DialogDescription className="text-center">
                {celebrationQueue.length > 1
                  ? `Você desbloqueou ${pluralize(celebrationQueue.length, "conquista nova", "conquistas novas")}.`
                  : "Você desbloqueou uma conquista nova."}
              </DialogDescription>
            </div>
            <div className="mx-auto motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:duration-300">
              <AchievementMedal def={celebrating} unlocked size="modal" />
            </div>
            <div className="space-y-1">
              <p className="text-base font-semibold leading-snug text-foreground">
                {celebrating.title}
              </p>
              <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  aria-hidden
                  className={cn("h-1.5 w-1.5 rounded-full", RARITY_LABELS[celebrating.rarity].class)}
                />
                {RARITY_LABELS[celebrating.rarity].label}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {celebrating.description}
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" autoFocus onClick={advanceCelebration} className="flex-1">
                {celebrationQueue.length > 1
                  ? `Ver próxima (${celebrationQueue.length - 1} ${pluralWord(celebrationQueue.length - 1, "restante", "restantes")})`
                  : "Fechar"}
              </Button>
              {celebrationQueue.length > 1 && (
                <Button type="button" variant="outline" onClick={dismissAll}>
                  Fechar todas
                </Button>
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
