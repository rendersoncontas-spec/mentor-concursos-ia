"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import { type Resolver, useForm, useWatch } from "react-hook-form"

import { useRouter } from "next/navigation"

import { zodResolver } from "@hookform/resolvers/zod"
import * as Sentry from "@sentry/nextjs"
import {
  Brain,
  BookMarked,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  Gavel,
  Headphones,
  Languages,
  Layers,
  type LucideIcon,
  ListChecks,
  Minimize2,
  MoreHorizontal,
  Newspaper,
  NotebookPen,
  Pause,
  PenLine,
  Play,
  Radio,
  RotateCcw,
  Scale,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Users,
  Video,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { z } from "zod"

import { updateStudySessionAction } from "@/application/study-history/study-history.actions"
import { useDisciplineData } from "@/features/study-session/hooks/use-discipline-data"
import { saveStudySessionWithOfflineSupport } from "@/infrastructure/offline"
import { createCustomTopicAction } from "@/application/topic-catalog/topic-catalog.actions"
import {
  buildIsoFromSaoPauloDateTime,
  currentTimeInSaoPaulo,
  getDayInSaoPaulo,
  getTimeInSaoPaulo,
  todayKeyInSaoPaulo,
} from "@/lib/sao-paulo"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { disciplineColorHex } from "@/domain/disciplines/discipline-colors"
import type { StudyTechnique } from "@/domain/study-history/study-history.types"
import {
  type SavedStudySession,
  dispatchStudySessionQueued,
  dispatchStudySessionSaved,
} from "@/features/study-session/lib/study-session-events"
import { TopicAutocomplete } from "@/features/topic-catalog/components/topic-autocomplete"
import { nextTabIndex } from "@/lib/a11y/tab-keyboard"
import { cn } from "@/lib/utils"

import { FocusSoundControl } from "./focus-sound-control"
import { DisciplinePopover } from "./discipline-popover"
import { useGlobalStudy } from "./study-provider"
import { ResetTimerDialog } from "./reset-timer-dialog"

const sessionSchema = z
  .object({
    studyType: z.string().min(1, "Obrigatório"),
    technique: z.string().min(1, "Obrigatório"),
    discipline_name: z.string().min(1, "Disciplina é obrigatória"),
    discipline_id: z.string().optional(),
    topic_name: z.string().optional().default(""),
    pages_read: z.coerce.number().min(0).optional(),
    questions_answered: z.coerce.number().min(0).optional(),
    questions_correct: z.coerce.number().min(0).optional(),
    flashcards_reviewed: z.coerce.number().min(0).optional(),
    flashcards_correct: z.coerce.number().min(0).optional(),
    audio_name: z.string().optional(),
    audio_author: z.string().optional(),
    audio_platform: z.string().optional(),
    audio_speed: z.string().optional(),
    audio_url: z.string().url("URL inválida").optional().or(z.literal("")),
    notes: z.string().optional(),
    is_manual_mode: z.boolean().default(false),
    manual_hours: z.coerce.number().min(0).max(23).optional(),
    manual_minutes_field: z.coerce.number().min(0).max(59).optional(),
    manual_seconds: z.coerce.number().min(0).max(59).optional(),
    study_date: z.string().optional(),
    study_time: z.string().optional(),
    duration_minutes: z.coerce.number().min(1).optional(),
  })
  .refine(
    (data) => {
      if (data.questions_answered && data.questions_correct)
        return data.questions_correct <= data.questions_answered
      return true
    },
    { message: "Acertos não podem ser maiores que as questões", path: ["questions_correct"] },
  )
  .refine(
    (data) => {
      if (data.flashcards_reviewed && data.flashcards_correct)
        return data.flashcards_correct <= data.flashcards_reviewed
      return true
    },
    { message: "Acertos não podem ser maiores que os revisados", path: ["flashcards_correct"] },
  )
  .refine(
    (data) => {
      if (data.is_manual_mode) {
        const totalSec =
          (data.manual_hours || 0) * 3600 +
          (data.manual_minutes_field || 0) * 60 +
          (data.manual_seconds || 0)
        return totalSec > 0
      }
      return true
    },
    {
      message: "Duração deve ser maior que zero",
      path: ["manual_minutes_field"],
    },
  )

export type SessionFormValues = z.infer<typeof sessionSchema>

interface StudyRegisterModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sessionToEdit?: SavedStudySession | null
  mode?: "create" | "edit"
  initialDisciplineName?: string | null
  initialDisciplineId?: string | null
  initialTimeSeconds?: number | null
}

import {
  buildSavedSessionSummary,
  describeSavedSession,
  formatSavedDuration,
  type SavedSessionSummary,
} from "../lib/post-save-confirmation"
import { breakSecondsAt, focusPercent } from "../lib/session-timing"
import { formatRemainingClock, remainingBlockSeconds, timerConfigForTechnique } from "../lib/pomodoro"

function formatClock(seconds: number) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

const CancelSessionDialog = ResetTimerDialog

// Fase 4C: lista vazia estável para plan/allDisciplines (ver uso abaixo).
const EMPTY_DISCIPLINES: never[] = []

function clockLabelFor(phase: string, label: string | null, cycles: number, pausedFrom: string | null | undefined) {
  if (phase === "SHORT_BREAK") return `Descanso · ciclo ${cycles} concluído`
  if (phase === "PAUSED" && label) return pausedFrom === "SHORT_BREAK" ? "Descanso pausado" : "Foco pausado"
  if (phase === "STUDYING" && label) return `Foco · ciclo ${cycles + 1}`
  if (phase === "PAUSED") return "Tempo congelado"
  return label ? `${label} · pronto para iniciar` : "Tempo ativo"
}

function formatDateBR(dateStr?: string) {
  if (!dateStr) return ""
  try {
    const [y, m, d] = dateStr.split("-")
    if (y && m && d) return `${d}/${m}/${y}`
    return dateStr
  } catch {
    return dateStr
  }
}

const STUDY_TYPE_LABELS: Record<string, string> = {
  TEORIA: "Teoria",
  QUESTOES: "Questões",
  REVISAO: "Revisão",
  LEI_SECA: "Lei Seca",
  JURISPRUDENCIA: "Jurisprudência",
  INFORMATIVOS: "Informativos",
  DOUTRINA: "Doutrina",
  FLASHCARDS: "Flashcards",
  RESUMO: "Resumo",
  MAPA_MENTAL: "Mapa Mental",
  LEITURA: "Leitura / PDF",
  VIDEOAULA: "Videoaula",
  AUDIO: "Áudio / Podcast",
  SIMULADO: "Simulado",
  DISCURSIVA: "Discursiva / Redação",
  AULA_VIVO: "Aula ao Vivo",
  ESTUDO_IA: "Estudo com IA",
  MONITORIA: "Monitoria / Mentoria",
  DUOLINGO: "Duolingo",
  OUTRO: "Outro",
}

// Um ícone por categoria no dropdown "Formato do Estudo" (existia como emoji
// antes de ser removido sem querer; restaurado aqui com ícones lucide-react
// para ficar consistente com o resto do app).
const STUDY_TYPE_ICONS: Record<string, LucideIcon> = {
  TEORIA: BookOpen,
  QUESTOES: ListChecks,
  REVISAO: RotateCcw,
  LEI_SECA: Scale,
  JURISPRUDENCIA: Gavel,
  INFORMATIVOS: Newspaper,
  DOUTRINA: BookMarked,
  FLASHCARDS: Layers,
  RESUMO: NotebookPen,
  MAPA_MENTAL: Brain,
  LEITURA: FileText,
  VIDEOAULA: Video,
  AUDIO: Headphones,
  SIMULADO: ClipboardCheck,
  DISCURSIVA: PenLine,
  AULA_VIVO: Radio,
  ESTUDO_IA: Sparkles,
  MONITORIA: Users,
  DUOLINGO: Languages,
  OUTRO: MoreHorizontal,
}

// Mesma ordem que já era usada manualmente na lista de <SelectItem> do
// "Formato do Estudo" — centralizada aqui para não precisar manter rótulo,
// ícone e ordem em três lugares separados.
const STUDY_TYPE_ORDER = [
  "AUDIO",
  "AULA_VIVO",
  "DISCURSIVA",
  "DOUTRINA",
  "DUOLINGO",
  "ESTUDO_IA",
  "FLASHCARDS",
  "INFORMATIVOS",
  "JURISPRUDENCIA",
  "LEI_SECA",
  "LEITURA",
  "MAPA_MENTAL",
  "MONITORIA",
  "QUESTOES",
  "RESUMO",
  "REVISAO",
  "SIMULADO",
  "TEORIA",
  "VIDEOAULA",
  "OUTRO",
] as const

export function StudyRegisterModal({
  open,
  onOpenChange,
  sessionToEdit,
  mode = "create",
  initialDisciplineName,
  initialDisciplineId,
  initialTimeSeconds,
}: StudyRegisterModalProps) {
  const router = useRouter()
  // G2.21: ids para associar rótulos a controles (o modal pode existir em mais
  // de um lugar da página — ids fixos colidiriam).
  const a11yId = useId()
  const durationLabelId = `${a11yId}-duracao`
  const techniqueId = `${a11yId}-tecnica`
  const disciplineLabelId = `${a11yId}-disciplina-rotulo`
  const disciplineTriggerId = `${a11yId}-disciplina`
  const topicInputId = `${a11yId}-topico`
  // G2.22: abas Cronômetro/Manual com painel associado e teclado do padrão APG.
  const timerTabId = `${a11yId}-aba-cronometro`
  const manualTabId = `${a11yId}-aba-manual`
  const modePanelId = `${a11yId}-painel-modo`
  const isEditMode = mode === "edit" && !!sessionToEdit
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  // Item 11 P2: confirmação pós-salvamento dentro do próprio modal
  // (disciplina/tempo/questões + Ver histórico/Voltar). Antes o modal só
  // fechava com um toast genérico e, sobre a tela do cronômetro, o usuário
  // caía em conteúdo vazio sem saber o que tinha sido registrado.
  const [savedConfirmation, setSavedConfirmation] = useState<SavedSessionSummary | null>(null)
  const { data: disciplineData } = useDisciplineData()
  // Fase 4C: array vazio estável (módulo) — `?? []` invalidava o
  // useMemo de selectedDiscipline a cada render.
  const planDisciplines = disciplineData?.planDisciplines ?? EMPTY_DISCIPLINES
  const allDisciplines = disciplineData?.allDisciplines ?? EMPTY_DISCIPLINES

  // Sessão global (StudyProvider). Precisa vir ANTES do efeito de pré-preenchimento
  // abaixo, pois quando a Central abre para uma sessão já ativa (ex.: ciclo iniciado
  // via "Iniciar ciclo"), a disciplina/tópico/vínculo já estão aqui e devem ser
  // reaproveitados em vez de reconstruídos.
  const {
    session,
    startSession,
    pauseSession,
    resumeSession,
    endSession,
    resetSession,
    minimizeSession,
    toggleFloatingTimer,
    floatingTimerEnabled,
    finalizeAndSaveSession,
    focusSound: focusSoundId,
    focusSoundVolume,
    focusSoundIsPlaying,
    selectFocusSound,
    changeFocusSoundVolume,
  } = useGlobalStudy()

  const form = useForm<SessionFormValues>({
    resolver: zodResolver(sessionSchema) as Resolver<SessionFormValues>,
    defaultValues: {
      studyType: "TEORIA",
      technique: "LIVRE",
      discipline_name: "",
      discipline_id: "",
      topic_name: "",
      pages_read: 0,
      questions_answered: 0,
      questions_correct: 0,
      audio_name: "",
      audio_author: "",
      audio_platform: "",
      audio_speed: "1x",
      audio_url: "",
      notes: "",
      is_manual_mode: false,
      manual_hours: 0,
      manual_minutes_field: 0,
      manual_seconds: 0,
      study_date: todayKeyInSaoPaulo(),
      study_time: currentTimeInSaoPaulo(),
    },
  })

  const watchType = useWatch({ control: form.control, name: "studyType" })
  const watchTechnique = useWatch({ control: form.control, name: "technique" }) as StudyTechnique
  const isManualMode = useWatch({ control: form.control, name: "is_manual_mode" })
  const watchDisciplineId = useWatch({ control: form.control, name: "discipline_id" })
  const watchDisciplineName = useWatch({ control: form.control, name: "discipline_name" })
  const watchManualHours = useWatch({ control: form.control, name: "manual_hours" }) || 0
  const watchManualMinutes = useWatch({ control: form.control, name: "manual_minutes_field" }) || 0
  const watchStudyDate = useWatch({ control: form.control, name: "study_date" })
  const watchStudyTime = useWatch({ control: form.control, name: "study_time" })

  // Pré-preenchimento roda UMA vez por abertura. Antes ele dependia de
  // session.disciplineId/topicName: iniciar a sessão (ou trocar a
  // disciplina da sessão) com a Central aberta reexecutava o form.reset e
  // apagava a técnica escolhida (25/5 voltava para Livre), notas e campos.
  // Fase 4C: primitivos da sessão para as deps do efeito — incluir o
  // objeto `session` reexecutaria o efeito a cada tick do cronômetro.
  const sessionIsActive = session?.isActive
  const sessionDisciplineId = session?.disciplineId
  const sessionDisciplineName = session?.disciplineName
  const sessionTopicName = session?.topicName
  const sessionStudyType = session?.studyType
  const sessionTechnique = session?.technique
  const prefilledForRef = useRef<string | null>(null)
  useEffect(() => {
    if (!open) {
      prefilledForRef.current = null
      return
    }
    const prefillKey = isEditMode ? `edit:${sessionToEdit?.id ?? ""}` : "create"
    if (prefilledForRef.current === prefillKey) return
    prefilledForRef.current = prefillKey
    if (isEditMode && sessionToEdit && open) {
      const metadata = sessionToEdit.metadata || {}
      form.reset({
        studyType: sessionToEdit.study_type ?? "TEORIA",
        technique: sessionToEdit.technique ?? "LIVRE",
        discipline_name: sessionToEdit.disciplines?.name ?? "",
        discipline_id: sessionToEdit.discipline_id,
        topic_name: typeof metadata["topic_name"] === "string" ? metadata["topic_name"] : "",
        pages_read: Number(metadata["pages_read"]) || 0,
        questions_answered: Number(metadata["questions_answered"]) || 0,
        questions_correct: Number(metadata["questions_correct"]) || 0,
        audio_name: typeof metadata["audio_name"] === "string" ? metadata["audio_name"] : "",
        audio_author: typeof metadata["audio_author"] === "string" ? metadata["audio_author"] : "",
        audio_platform:
          typeof metadata["audio_platform"] === "string" ? metadata["audio_platform"] : "",
        audio_speed: typeof metadata["audio_speed"] === "string" ? metadata["audio_speed"] : "1x",
        audio_url: typeof metadata["audio_url"] === "string" ? metadata["audio_url"] : "",
        flashcards_reviewed: Number(metadata["flashcards_reviewed"]) || 0,
        flashcards_correct: Number(metadata["flashcards_correct"]) || 0,
        notes: sessionToEdit.notes || "",
        is_manual_mode: true,
        manual_hours: Math.floor((sessionToEdit.duration_minutes || 0) / 60),
        manual_minutes_field: (sessionToEdit.duration_minutes || 0) % 60,
        manual_seconds: 0,
        study_date: sessionToEdit.started_at
          ? getDayInSaoPaulo(sessionToEdit.started_at)
          : todayKeyInSaoPaulo(),
        study_time: sessionToEdit.started_at
          ? getTimeInSaoPaulo(sessionToEdit.started_at)
          : currentTimeInSaoPaulo(),
      })
    } else if (open && !isEditMode) {
      // Fonte preferencial: sessão ativa (ex.: "Iniciar ciclo" já chamou startSession()
      // com disciplineId/disciplineName/topicName/source/cycleId/cycleItemId). O nome
      // isolado (initialDisciplineName) é só fallback visual — a fonte de verdade é o id.
      // Se não houver sessão ativa (ex.: abrir a Central direto de uma tela de disciplina),
      // cai para os props initialDisciplineId/initialDisciplineName, como antes.
      const hasActiveSessionDiscipline = Boolean(sessionIsActive && sessionDisciplineId)
      // Fase 4C: sem non-null assertion — id/nome vêm dos primitivos
      // da sessão ativa capturados acima.
      const resolvedDisciplineId = hasActiveSessionDiscipline
        ? (sessionDisciplineId ?? "")
        : (initialDisciplineId ?? "")
      const resolvedDisciplineName = hasActiveSessionDiscipline
        ? (sessionDisciplineName ?? "")
        : (initialDisciplineName ?? "")
      // Tópico: nunca inventar. Só pré-seleciona se a sessão ativa já tiver um.
      const resolvedTopicName = (sessionIsActive && sessionTopicName) || ""
      const hasInitial = !!(resolvedDisciplineName && resolvedDisciplineId)
      const manualMinutes = initialTimeSeconds ? Math.floor(initialTimeSeconds / 60) : 0
      const manualSecs = initialTimeSeconds ? initialTimeSeconds % 60 : 0
      form.reset({
        studyType: sessionIsActive && sessionStudyType ? sessionStudyType : "TEORIA",
        technique: sessionIsActive && sessionTechnique ? sessionTechnique : "LIVRE",
        discipline_name: resolvedDisciplineName,
        discipline_id: resolvedDisciplineId,
        topic_name: resolvedTopicName,
        pages_read: 0,
        questions_answered: 0,
        questions_correct: 0,
        flashcards_reviewed: 0,
        flashcards_correct: 0,
        audio_name: "",
        audio_author: "",
        audio_platform: "",
        audio_speed: "1x",
        audio_url: "",
        notes: "",
        is_manual_mode: hasInitial && !!initialTimeSeconds,
        manual_hours: hasInitial && initialTimeSeconds ? Math.floor(initialTimeSeconds / 3600) : 0,
        manual_minutes_field: manualMinutes,
        manual_seconds: manualSecs,
        study_date: todayKeyInSaoPaulo(),
        study_time: currentTimeInSaoPaulo(),
      })
    }
  }, [
    form,
    open,
    isEditMode,
    sessionToEdit,
    initialDisciplineName,
    initialDisciplineId,
    initialTimeSeconds,
    sessionIsActive,
    sessionDisciplineId,
    sessionDisciplineName,
    sessionTopicName,
    sessionStudyType,
    sessionTechnique,
  ])

  const phase = session?.phase ?? "IDLE"
  const activeSeconds = session?.activeSeconds ?? 0
  const pausedSeconds = session?.pausedSeconds ?? 0
  const focusPercentage = focusPercent(activeSeconds, pausedSeconds)
  const timerConfig = timerConfigForTechnique(
    session?.isActive ? session.technique : watchTechnique,
  )
  const remaining = session?.isActive && timerConfig ? remainingBlockSeconds(session, Date.now()) : null
  // Fase 4C: sem ternário aninhado.
  let clockSeconds = activeSeconds
  if (timerConfig) {
    clockSeconds = remaining !== null ? remaining : timerConfig.focusSeconds
  }
  const breakSeconds = session?.isActive ? breakSecondsAt(session, Date.now()) : 0
  const completedCycles = session?.completedCycles ?? 0
  const clockLabel = clockLabelFor(phase, timerConfig?.label ?? null, completedCycles, session?.pausedFromPhase)

  const handleMinimize = () => {
    setSavedConfirmation(null)
    minimizeSession()
    onOpenChange(false)
    window.dispatchEvent(new CustomEvent("close-study-session-modal"))
  }

  // Fecha a confirmação voltando à tela anterior íntegra (ou ao Histórico).
  const closeSavedConfirmation = (goToHistory: boolean) => {
    setSavedConfirmation(null)
    form.reset()
    onOpenChange(false)
    window.dispatchEvent(new CustomEvent("close-study-session-modal"))
    if (goToHistory) router.push("/dashboard/history")
  }

  const handleClose = () => {
    if (phase !== "IDLE") {
      // Timer ativo/pausado: minimizar para a barra flutuante continuar visível
      handleMinimize()
      return
    }
    setSavedConfirmation(null)
    endSession()
    form.reset()
    onOpenChange(false)
    window.dispatchEvent(new CustomEvent("close-study-session-modal"))
  }

  // Cancelar é descartar (com confirmação), diferente de minimizar/fechar
  // no X, que mantém a sessão rodando. Nada é salvo no descarte.
  const handleCancel = () => {
    if (!isEditMode && session?.isActive) {
      setCancelDialogOpen(true)
      return
    }
    handleClose()
  }

  const confirmCancel = () => {
    setCancelDialogOpen(false)
    endSession()
    form.reset()
    onOpenChange(false)
    window.dispatchEvent(new CustomEvent("close-study-session-modal"))
    toast.success("Sessão descartada. Nada foi salvo no Histórico.")
  }

  const setMode = (manual: boolean) => {
    if (manual === isManualMode) return
    form.setValue("is_manual_mode", manual, { shouldDirty: true, shouldValidate: true })
  }

  const onSubmit = async (data: SessionFormValues) => {
    // G1.16: trava de reentrância — o submit manual não tem operationId
    // (P15 G1.14); duplo Enter aplicava a edição duas vezes.
    if (isSubmitting) return
    setIsSubmitting(true)
    // Fase C (offline-first): true quando o salvamento (cronômetro OU
    // lançamento manual) foi enfileirado localmente em vez de confirmado
    // pelo servidor — muda só o texto do toast final, nada mais.
    let wasPending = false
    // Item 11 P2: resumo do que foi registrado, para a confirmação.
    let savedSummary: SavedSessionSummary | null = null
    // Fase A2: sucesso parcial (gravado, falha posterior) — aviso sem bloquear.
    let savedWarning: string | null = null
    try {
      if (isEditMode && sessionToEdit) {
        // Modo EDIÇÃO: atualizar sessão existente
        const metadata: Record<string, unknown> = {
          ...(sessionToEdit.metadata || {}),
          topic_name: data.topic_name || null,
          pages_read: data.pages_read || 0,
          questions_answered: data.questions_answered || 0,
          questions_correct: data.questions_correct || 0,
          flashcards_reviewed: data.flashcards_reviewed || 0,
          flashcards_correct: data.flashcards_correct || 0,
          audio_name: data.audio_name || null,
          audio_author: data.audio_author || null,
          audio_platform: data.audio_platform || null,
          audio_speed: data.audio_speed || null,
          audio_url: data.audio_url || null,
        }

        const updatePayload: Record<string, unknown> = {
          discipline_id: data.discipline_id || sessionToEdit.discipline_id,
          study_type: data.studyType,
          technique: data.technique,
          notes: data.notes || null,
          metadata,
        }

        const totalMinutes =
          (Number(data.manual_hours) || 0) * 60 +
          (Number(data.manual_minutes_field) || 0) +
          Math.round((Number(data.manual_seconds) || 0) / 60)

        updatePayload["duration_minutes"] = totalMinutes
        updatePayload["active_minutes"] = totalMinutes
        updatePayload["paused_minutes"] = 0

        if (data.study_date) {
          const startedAt = buildIsoFromSaoPauloDateTime(data.study_date, data.study_time)
          updatePayload["started_at"] = startedAt
          updatePayload["finished_at"] = new Date(
            new Date(startedAt).getTime() + totalMinutes * 60 * 1000,
          ).toISOString()
        } else if (sessionToEdit.started_at) {
          updatePayload["finished_at"] = new Date(
            new Date(sessionToEdit.started_at).getTime() + totalMinutes * 60 * 1000,
          ).toISOString()
        }

        if (sessionToEdit.metadata?.["focus_percentage"] !== undefined) {
          updatePayload["metadata"] = {
            ...metadata,
            focus_percentage: sessionToEdit.metadata["focus_percentage"],
          }
        }

        const res = await updateStudySessionAction(sessionToEdit.id, updatePayload)

        if (res.error) {
          toast.error("Erro ao atualizar: " + res.error)
          return
        }

        toast.success("Sessão atualizada com sucesso!")
        if (res.warning) toast.warning(res.warning)
        registerTopicInCatalog(data.topic_name, data.discipline_id)
        if (res.data) {
          // Fase F.2: a resposta desta Server Action (que chamou revalidatePath)
          // já traz a página atual re-renderizada com dados novos.
          dispatchStudySessionSaved(res.data as SavedStudySession, { serverRefresh: true })
        }
        form.reset()
        onOpenChange(false)
        window.dispatchEvent(new CustomEvent("close-study-session-modal"))
        // Fase F.2: sem router.refresh() aqui. updateStudySessionAction chama
        // revalidatePath() ao salvar e, no Next 16, uma Server Action que
        // revalida já devolve a página atual re-renderizada na própria resposta
        // (server-action-reducer: FreshnessPolicy.RefreshAll). O router.refresh()
        // que vinha depois fazia uma SEGUNDA renderização completa da página.
      } else {
        // Modo CRIAÇÃO
        if (!data.discipline_id || !data.discipline_name) {
          toast.error("Selecione uma disciplina existente na lista antes de salvar.")
          return
        }

        if (session && session.isActive) {
          const res = await finalizeAndSaveSession({
            pages_read: data.pages_read,
            questions_answered: data.questions_answered,
            questions_correct: data.questions_correct,
            flashcards_reviewed: data.flashcards_reviewed,
            flashcards_correct: data.flashcards_correct,
            audio_name: data.audio_name,
            audio_author: data.audio_author,
            audio_platform: data.audio_platform,
            audio_speed: data.audio_speed,
            audio_url: data.audio_url,
            notes: data.notes,
            topic_name: data.topic_name,
            studyType: data.studyType,
            technique: data.technique,
            discipline_id: data.discipline_id,
          })

          if (!res || !res.success) {
            const errMsg = res?.error || "Erro desconhecido ao salvar a sessão."
            console.error("[STUDY_SAVE_CLIENT] Falha ao salvar:", errMsg, res)
            // Erro não descarta: sessão e formulário continuam para tentar de novo.
            toast.error(`${errMsg} Nada foi descartado — confira e tente salvar de novo.`, {
              duration: 8000,
            })
            return
          }

          savedWarning = res.warning ?? null
          savedSummary =
            res.summary ??
            buildSavedSessionSummary({
              disciplineName: data.discipline_name,
              durationSeconds: session.activeSeconds,
              questionsAnswered: data.questions_answered,
              questionsCorrect: data.questions_correct,
              pending: res.pending === true,
            })

          if (res.pending) {
            // O StudyProvider (finalizeAndSaveSession) já disparou
            // dispatchStudySessionQueued com o item pendente; aqui só marcamos
            // o estado para a mensagem de "salvo offline".
            wasPending = true
          } else if (res.session) {
            // Fase F.2: a resposta da Server Action (que chamou revalidatePath)
            // já traz a página atual re-renderizada com dados novos.
            dispatchStudySessionSaved(res.session as SavedStudySession, { serverRefresh: true })
          }
        } else {
          // Modo manual: salvar diretamente sem cronômetro ativo
          const manualTotalMinutes =
            (Number(data.manual_hours) || 0) * 60 +
            (Number(data.manual_minutes_field) || 0) +
            Math.round((Number(data.manual_seconds) || 0) / 60)

          const directPayload = {
            is_manual_mode: true,
            discipline_id: data.discipline_id,
            discipline_name: data.discipline_name,
            topic_name: data.topic_name,
            studyType: data.studyType,
            technique: data.technique,
            notes: data.notes,
            pages_read: data.pages_read || 0,
            questions_answered: data.questions_answered || 0,
            questions_correct: data.questions_correct || 0,
            flashcards_reviewed: data.flashcards_reviewed || 0,
            flashcards_correct: data.flashcards_correct || 0,
            audio_name: data.audio_name || null,
            audio_author: data.audio_author || null,
            audio_platform: data.audio_platform || null,
            audio_speed: data.audio_speed || null,
            audio_url: data.audio_url || null,
            activeMinutes: manualTotalMinutes,
            pausedMinutes: 0,
            focusPercentage: null,
            completedCycles: 0,
            study_date: data.study_date,
            study_time: data.study_time,
          }

          const res = await saveStudySessionWithOfflineSupport(directPayload)

          if (!res || !res.success) {
            const errMsg = res?.error || "Erro desconhecido ao salvar a sessão."
            console.error("[STUDY_SAVE_CLIENT] Falha ao salvar direto:", errMsg, res)
            toast.error(`${errMsg} Nada foi descartado — confira e tente salvar de novo.`, {
              duration: 8000,
            })
            return
          }

          savedWarning = res.warning ?? res.cycleSyncError ?? null
          savedSummary = buildSavedSessionSummary({
            disciplineName: data.discipline_name,
            durationSeconds:
              (Number(data.manual_hours) || 0) * 3600 +
              (Number(data.manual_minutes_field) || 0) * 60 +
              (Number(data.manual_seconds) || 0),
            questionsAnswered: data.questions_answered,
            questionsCorrect: data.questions_correct,
            pending: res.pending === true,
          })

          if (res.pending) {
            wasPending = true
            if (res.pendingSession) {
              dispatchStudySessionQueued(
                res.pendingSession as SavedStudySession & { _offlinePending: true; _operationId: string },
              )
            }
          } else if (res.session) {
            // Fase F.2: a resposta da Server Action (que chamou revalidatePath)
            // já traz a página atual re-renderizada com dados novos.
            dispatchStudySessionSaved(res.session as SavedStudySession, { serverRefresh: true })
          }
        }

        registerTopicInCatalog(data.topic_name, data.discipline_id)
        // Item 11 P2: em vez de fechar direto com toast genérico, mostra a
        // confirmação do que foi registrado (online ou offline) dentro do
        // modal; "Voltar" fecha para a tela anterior íntegra e "Ver
        // histórico" navega — nunca cai em tela em branco.
        if (savedSummary) {
          setSavedConfirmation(savedSummary)
          toast.success(wasPending ? "Estudo salvo offline." : "Estudo salvo com sucesso!", {
            description: describeSavedSession(savedSummary),
            duration: 8000,
          })
        } else {
          form.reset()
          onOpenChange(false)
          window.dispatchEvent(new CustomEvent("close-study-session-modal"))
        }
        // Fase A2: aviso de sucesso parcial, sem bloquear o fluxo de sucesso.
        if (savedWarning) toast.warning(savedWarning)
        // Fase F.2: salvamento confirmado no servidor → saveStudySessionAction
        // já chamou revalidatePath() e a resposta da Server Action já trouxe a
        // página atual re-renderizada; um router.refresh() aqui repetiria toda
        // a renderização. Só o caminho offline (pendente) mantém o refresh de
        // antes, sem mudança de comportamento.
        if (wasPending) router.refresh()
      }
    } catch (error: unknown) {
      console.error("[STUDY_SAVE_CLIENT] Exceção:", error)
      Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
        tags: { feature: "study-session" },
      })
      toast.error(
        `${error instanceof Error ? error.message : "Erro ao salvar a sessão."} Nada foi descartado — confira e tente salvar de novo.`,
        { duration: 8000 },
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const selectedDiscipline = useMemo(() => {
    if (!watchDisciplineId) return null
    return (
      allDisciplines.find((d) => d.id === watchDisciplineId) ||
      planDisciplines.find((d) => d.id === watchDisciplineId) ||
      null
    )
  }, [allDisciplines, planDisciplines, watchDisciplineId])

  const selectedColor = useMemo(() => {
    if (!watchDisciplineId) return "#2563EB"
    return disciplineColorHex(watchDisciplineId, selectedDiscipline?.color_hex)
  }, [selectedDiscipline, watchDisciplineId])

  const registerTopicInCatalog = (
    topicName: string | undefined,
    disciplineId: string | undefined,
  ) => {
    if (!topicName?.trim() || !disciplineId) return
    void createCustomTopicAction(disciplineId, topicName)
  }

  // Resumo dos minutos manuais
  const manualTotalMinutes = useMemo(() => {
    return Number(watchManualHours) * 60 + Number(watchManualMinutes)
  }, [watchManualHours, watchManualMinutes])

  const renderDynamicFields = () => {
    if (
      watchType === "TEORIA" ||
      watchType === "REVISAO" ||
      watchType === "LEITURA" ||
      watchType === "RESUMO" ||
      watchType === "LEI_SECA" ||
      watchType === "JURISPRUDENCIA" ||
      watchType === "INFORMATIVOS" ||
      watchType === "DOUTRINA" ||
      watchType === "MAPA_MENTAL"
    ) {
      return (
        <div className="grid grid-cols-3 gap-2">
          <FormField
            control={form.control}
            name="pages_read"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium truncate block" title="Páginas / Artigos Estudados">
                  Páginas/Artigos
                </FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    className="h-8 text-base sm:text-xs tabular-nums"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="questions_answered"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium truncate block" title="Questões Respondidas">
                  Questões
                </FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    className="h-8 text-base sm:text-xs tabular-nums"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="questions_correct"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium truncate block" title="Acertos">
                  Acertos
                </FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    className="h-8 text-base sm:text-xs tabular-nums"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      )
    }
    if (
      watchType === "QUESTOES" ||
      watchType === "SIMULADO" ||
      watchType === "VIDEOAULA" ||
      watchType === "DISCURSIVA" ||
      watchType === "AULA_VIVO" ||
      watchType === "ESTUDO_IA" ||
      watchType === "MONITORIA" ||
      watchType === "DUOLINGO" ||
      watchType === "OUTRO"
    ) {
      return (
        <div className="grid grid-cols-2 gap-3">
          <FormField
            control={form.control}
            name="questions_answered"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">
                  Questões Respondidas
                </FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    className="h-8 text-base sm:text-xs tabular-nums"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="questions_correct"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">Acertos</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    className="h-8 text-base sm:text-xs tabular-nums"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      )
    }
    if (watchType === "FLASHCARDS") {
      return (
        <div className="grid grid-cols-2 gap-3">
          <FormField
            control={form.control}
            name="flashcards_reviewed"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">
                  Flashcards Revisados
                </FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    className="h-8 text-base sm:text-xs tabular-nums"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="flashcards_correct"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">Acertos</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    className="h-8 text-base sm:text-xs tabular-nums"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      )
    }
    if (watchType === "AUDIO") {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <FormField
            control={form.control}
            name="audio_name"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">
                  Nome do Áudio/Podcast
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="Ex: Aula 03 - Direito Penal"
                    className="h-8 text-base sm:text-xs"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="audio_author"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">
                  Autor / Professor
                </FormLabel>
                <FormControl>
                  <Input placeholder="Ex: Prof. Silva" className="h-8 text-base sm:text-xs" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="audio_platform"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">
                  Plataforma (ex: Spotify)
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="Spotify, Gran, YouTube..."
                    className="h-8 text-base sm:text-xs"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="audio_url"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-medium">
                  Link (Opcional)
                </FormLabel>
                <FormControl>
                  <Input type="url" placeholder="https://..." className="h-8 text-base sm:text-xs" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      )
    }
    return null
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        // Fase E: acompanha monitores grandes (960 → 1080 → 1180px) sem virar tela cheia.
        className="max-w-[960px] xl:max-w-[1080px] min-[1600px]:max-w-[1180px] w-[calc(100vw-32px)] max-h-[82dvh] p-0 flex flex-col overflow-hidden bg-background border-border shadow-xl rounded-lg z-[150]"
        overlayOnClick={handleMinimize}
        hideCloseButton
      >
        <TooltipProvider delayDuration={200}>
          {/* ═══════════════════════════════════════════════════════════════
              HEADER REFINADO
              ═══════════════════════════════════════════════════════════════ */}
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-card shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex flex-col min-w-0">
                <DialogTitle className="text-[15px] font-semibold text-foreground truncate">
                  Central de estudos
                </DialogTitle>
                <p className="text-xs text-muted-foreground truncate hidden sm:block">
                  Cronômetro ou lançamento manual de uma sessão de estudo.
                </p>
              </div>
            </div>

            {/* Ações do Header */}
            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={handleMinimize}
                    className="w-8 h-8 rounded-lg text-muted-foreground hover:text-foreground"
                    aria-label="Minimizar Central"
                  >
                    <Minimize2 className="w-4 h-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Minimizar</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={toggleFloatingTimer}
                    className={cn(
                      "w-8 h-8 rounded-lg transition-colors",
                      floatingTimerEnabled
                        ? "text-primary bg-primary/10 hover:bg-primary/15"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                    aria-label={
                      floatingTimerEnabled ? "Desativar balão flutuante" : "Ativar balão flutuante"
                    }
                  >
                    {floatingTimerEnabled ? (
                      <ToggleRight className="w-4 h-4" />
                    ) : (
                      <ToggleLeft className="w-4 h-4" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {floatingTimerEnabled ? "Balão flutuante ativado" : "Ativar balão flutuante"}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={handleClose}
                    className="w-8 h-8 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted"
                    aria-label="Fechar"
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Fechar</TooltipContent>
              </Tooltip>
            </div>
          </div>

          {/* ═══════════════════════════════════════════════════════════════
              BODY (FORMULÁRIO PRINCIPAL)
              ═══════════════════════════════════════════════════════════════ */}
          {savedConfirmation ? (
            <div className="flex flex-col items-center text-center gap-4 px-4 py-6">
              <CheckCircle2 aria-hidden className="w-8 h-8 text-success" />
              <div className="space-y-1.5">
                <h3 className="text-[15px] font-semibold text-foreground">Sessão concluída</h3>
                <p className="text-[13px] text-muted-foreground">
                  {describeSavedSession(savedConfirmation)}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-border border-y border-border w-full max-w-md">
                <div className="p-3">
                  <div className="text-xs text-muted-foreground">Disciplina</div>
                  <div className="font-semibold text-sm truncate" title={savedConfirmation.disciplineName}>{savedConfirmation.disciplineName}</div>
                </div>
                <div className="p-3">
                  <div className="text-xs text-muted-foreground">Tempo</div>
                  <div className="font-semibold text-sm tabular-nums">
                    {formatSavedDuration(savedConfirmation.durationSeconds)}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-xs text-muted-foreground">Questões</div>
                  <div className="font-semibold text-sm tabular-nums">{savedConfirmation.questionsAnswered}</div>
                </div>
                <div className="p-3">
                  <div className="text-xs text-muted-foreground">Acertos</div>
                  <div className="font-semibold text-sm tabular-nums">{savedConfirmation.questionsCorrect}</div>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5 w-full max-w-md">
                <Button type="button" variant="outline" className="flex-1" onClick={() => closeSavedConfirmation(true)}>
                  Ver histórico
                </Button>
                <Button type="button" className="flex-1" onClick={() => closeSavedConfirmation(false)}>
                  Voltar
                </Button>
              </div>
            </div>
          ) : (
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit, (errors) => {
                // G2.21: só as mensagens (antes saíam também os nomes internos
                // dos campos, ex.: "discipline_name: Disciplina é obrigatória").
                const messages = Object.values(errors)
                  .map((err) => (err as { message?: string } | undefined)?.message)
                  .filter((m): m is string => !!m)
                  .join("; ")
                toast.error(`Verifique os campos obrigatórios: ${messages}`)
              })}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="flex flex-col md:flex-row flex-1 overflow-y-auto p-3 sm:p-4 gap-3 lg:gap-4">
                {/* ═══════════════════════════════════════════════════════════════
                    COLUNA ESQUERDA — CENTRAL DE CONTROLE (320px - 340px)
                    ═══════════════════════════════════════════════════════════════ */}
                <div className="w-full md:w-[280px] lg:w-[300px] xl:w-[320px] shrink-0 flex flex-col gap-2.5">
                  {/* Segmented Mode Switcher */}
                  <div
                    role="tablist"
                    aria-label="Modo de registro"
                    aria-orientation="horizontal"
                    className="p-0.5 rounded-md bg-muted grid grid-cols-2 gap-0.5 shrink-0"
                    onKeyDown={(event) => {
                      // ← → Home End: muda de aba e leva o foco junto (ativação automática).
                      const next = nextTabIndex(event.key, isManualMode ? 1 : 0, 2)
                      if (next === null) return
                      event.preventDefault()
                      setMode(next === 1)
                      document.getElementById(next === 1 ? manualTabId : timerTabId)?.focus()
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      id={timerTabId}
                      aria-selected={!isManualMode}
                      aria-controls={modePanelId}
                      tabIndex={isManualMode ? -1 : 0}
                      onClick={() => setMode(false)}
                      className={cn(
                        "flex items-center justify-center gap-1.5 py-1.5 max-md:min-h-10 px-3 rounded-[5px] text-[13px] font-medium transition-colors select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        !isManualMode
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Clock aria-hidden className="w-3.5 h-3.5" />
                      <span>Cronômetro</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id={manualTabId}
                      aria-selected={isManualMode}
                      aria-controls={modePanelId}
                      tabIndex={isManualMode ? 0 : -1}
                      onClick={() => setMode(true)}
                      className={cn(
                        "flex items-center justify-center gap-1.5 py-1.5 max-md:min-h-10 px-3 rounded-[5px] text-[13px] font-medium transition-colors select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isManualMode
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <FileText aria-hidden className="w-3.5 h-3.5" />
                      <span>Manual</span>
                    </button>
                  </div>

                  {/* Card da Central de Controle — painel das abas acima. */}
                  <div
                    role="tabpanel"
                    id={modePanelId}
                    aria-labelledby={isManualMode ? manualTabId : timerTabId}
                    className="rounded-lg border border-border bg-card p-3.5 flex flex-col gap-3"
                  >
                    {/* Topo do Card: Status Pill & Disciplina */}
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-center justify-between">
                        {!isManualMode ? (
                          (() => {
                            let badgeColor = "text-muted-foreground"
                            let dotColor = "bg-muted-foreground/60"
                            let label = "Pronto para estudar"

                            if (phase === "STUDYING") {
                              badgeColor = "text-foreground"
                              dotColor = "bg-primary"
                              label = "Estudando"
                            } else if (phase === "SHORT_BREAK") {
                              badgeColor = "text-foreground"
                              dotColor = "bg-sky-500"
                              label = "Descanso"
                            } else if (phase === "PAUSED") {
                              badgeColor = "text-foreground"
                              dotColor = "bg-warning"
                              label = "Pausado"
                            }

                            return (
                              <span
                                className={cn(
                                  "text-xs font-medium flex items-center gap-1.5",
                                  badgeColor,
                                )}
                              >
                                <span className={cn("w-1.5 h-1.5 rounded-full", dotColor)} />
                                {label}
                              </span>
                            )
                          })()
                        ) : (
                          <span className="text-xs font-medium flex items-center gap-1.5 text-foreground">
                            <span className="w-1.5 h-1.5 rounded-full bg-info" />
                            Lançamento manual
                          </span>
                        )}

                      </div>

                      {/* Disciplina Selecionada Badge */}
                      {watchDisciplineName && (
                        <div
                          className="flex items-center gap-2 min-h-[28px]"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: selectedColor }}
                          />
                          <span className="text-[15px] font-semibold text-foreground truncate" title={watchDisciplineName}>
                            {watchDisciplineName}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Meio do Card: Display do Tempo / Inputs Manuais */}
                    {!isManualMode ? (
                      /* ─── CRONÔMETRO DISPLAY ─── */
                      <div className="flex flex-col items-center justify-center gap-1.5">
                        <div className={cn(
                          "text-[44px] sm:text-[48px] leading-none tabular-nums font-medium tracking-tight select-none", // relogio do bloco
                          phase === "PAUSED" ? "text-muted-foreground" : "text-foreground",
                        )}>
                          {timerConfig ? formatRemainingClock(clockSeconds) : formatClock(clockSeconds)}
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {clockLabel}
                        </span>

                        {/* Controles do Cronômetro */}
                        <div className="flex items-center gap-1.5 w-full pt-1">
                          {phase === "IDLE" || phase === "PAUSED" ? (
                            <Button
                              size="sm"
                              type="button"
                              onClick={() => {
                                if (phase === "IDLE") {
                                  const discId = form.getValues("discipline_id")
                                  const discName = form.getValues("discipline_name")
                                  if (!discId || !discName) {
                                    toast.error(
                                      "Selecione uma disciplina existente na lista antes de iniciar.",
                                    )
                                    return
                                  }
                                  const startResult = startSession({
                                    disciplineName: discName,
                                    disciplineId: discId,
                                    topicName: form.getValues("topic_name"),
                                    studyType: form.getValues("studyType"),
                                    technique: watchTechnique,
                                  })
                                  if (!startResult.started) {
                                    toast.error(
                                      "Já existe uma sessão ativa. Retome, salve ou encerre antes de iniciar outra.",
                                    )
                                  }
                                } else {
                                  resumeSession()
                                }
                              }}
                              className="flex-1 gap-2 h-9"
                            >
                              <Play className="h-4 w-4 fill-current" />
                              <span>{phase === "PAUSED" ? "Retomar" : "Iniciar"}</span>
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              type="button"
                              onClick={pauseSession}
                              variant="outline"
                              className="flex-1 gap-2 h-9"
                            >
                              <Pause className="h-4 w-4 fill-current" />
                              <span>Pausar</span>
                            </Button>
                          )}

                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="outline"
                                size="icon"
                                type="button"
                                onClick={resetSession}
                                className="h-9 w-9 text-muted-foreground hover:text-destructive shrink-0"
                                aria-label="Resetar cronômetro"
                              >
                                <RotateCcw className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="top">Zerar cronômetro</TooltipContent>
                          </Tooltip>
                        </div>

                        {/* Técnica & Som de Foco Compactos */}
                        <div className="w-full flex flex-col gap-2 pt-2.5 border-t border-border">
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor={techniqueId} className="text-xs font-normal leading-normal text-muted-foreground">
                              Técnica
                            </Label>
                            <FormField
                              control={form.control}
                              name="technique"
                              render={({ field }) => (
                                <Select onValueChange={field.onChange} value={field.value} disabled={Boolean(session?.isActive)}>
                                  <SelectTrigger id={techniqueId} disabled={Boolean(session?.isActive)} title={session?.isActive ? "Técnica da sessão em andamento" : undefined} className="h-7 text-xs w-[130px] rounded-lg">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent className="z-[200]">
                                    <SelectItem value="LIVRE">Livre</SelectItem>
                                    <SelectItem value="POMODORO_25_5">Pomodoro 25/5</SelectItem>
                                    <SelectItem value="POMODORO_50_10">Pomodoro 50/10</SelectItem>
                                    <SelectItem value="FLOWTIME">Flowtime</SelectItem>
                                    <SelectItem value="DEEP_WORK">Deep Work 90m</SelectItem>
                                  </SelectContent>
                                </Select>
                              )}
                            />
                          </div>

                          <FocusSoundControl
                            selectedSound={focusSoundId}
                            volume={focusSoundVolume}
                            isPlaying={focusSoundIsPlaying}
                            onSelectSound={selectFocusSound}
                            onVolumeChange={changeFocusSoundVolume}
                          />
                        </div>
                      </div>
                    ) : (
                      /* ─── MANUAL INPUTS DISPLAY ─── */
                      <div className="flex flex-col gap-3 my-auto py-1">
                        <div>
                          <Label id={durationLabelId} className="text-xs font-medium text-muted-foreground mb-1.5 block">
                            Duração Estudada
                          </Label>
                          {/* Segmented Digital Input — G2.21: cada campo tem o próprio rótulo
                              (Horas/Minutos/Segundos) e o grupo é nomeado por "Duração Estudada".
                              Antes o FormControl envolvia o <div>, e os inputs ficavam sem nome. */}
                          <div role="group" aria-labelledby={durationLabelId} className="grid grid-cols-3 gap-2">
                            <FormField
                              control={form.control}
                              name="manual_hours"
                              render={({ field }) => (
                                <FormItem className="space-y-0">
                                  <div className="flex flex-col items-center bg-card border border-border rounded-md p-1.5 focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary">
                                    <FormControl>
                                      <Input
                                        type="number"
                                        min={0}
                                        max={23}
                                        placeholder="0"
                                        className="text-center tabular-nums font-semibold text-lg h-7 border-0 p-0 shadow-none bg-transparent focus-visible:ring-0"
                                        {...field}
                                        value={field.value ?? 0}
                                      />
                                    </FormControl>
                                    <FormLabel className="text-[11px] font-normal leading-normal text-muted-foreground">
                                      Horas
                                    </FormLabel>
                                  </div>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />

                            <FormField
                              control={form.control}
                              name="manual_minutes_field"
                              render={({ field }) => (
                                <FormItem className="space-y-0">
                                  <div className="flex flex-col items-center bg-card border border-border rounded-md p-1.5 focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary">
                                    <FormControl>
                                      <Input
                                        type="number"
                                        min={0}
                                        max={59}
                                        placeholder="30"
                                        className="text-center tabular-nums font-semibold text-lg h-7 border-0 p-0 shadow-none bg-transparent focus-visible:ring-0"
                                        {...field}
                                        value={field.value ?? 0}
                                      />
                                    </FormControl>
                                    <FormLabel className="text-[11px] font-normal leading-normal text-muted-foreground">
                                      Minutos
                                    </FormLabel>
                                  </div>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />

                            <FormField
                              control={form.control}
                              name="manual_seconds"
                              render={({ field }) => (
                                <FormItem className="space-y-0">
                                  <div className="flex flex-col items-center bg-card border border-border rounded-md p-1.5 focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary">
                                    <FormControl>
                                      <Input
                                        type="number"
                                        min={0}
                                        max={59}
                                        placeholder="0"
                                        className="text-center tabular-nums font-semibold text-lg h-7 border-0 p-0 shadow-none bg-transparent focus-visible:ring-0"
                                        {...field}
                                        value={field.value ?? 0}
                                      />
                                    </FormControl>
                                    <FormLabel className="text-[11px] font-normal leading-normal text-muted-foreground">
                                      Segundos
                                    </FormLabel>
                                  </div>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <FormField
                              control={form.control}
                              name="study_date"
                              render={({ field }) => (
                                <FormItem className="space-y-0">
                                  {/* G2.21: rótulo dentro do FormItem → associado ao input. */}
                                  <FormLabel className="text-xs font-medium text-muted-foreground mb-1.5 block">
                                    Data do Estudo
                                  </FormLabel>
                                  <div className="flex items-center gap-2 bg-card border border-border rounded-md px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary">
                                    <Calendar aria-hidden className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                    <FormControl>
                                      <Input
                                        type="date"
                                        className="h-6 p-0 border-0 text-base sm:text-xs tabular-nums bg-transparent shadow-none focus-visible:ring-0 w-full"
                                        {...field}
                                      />
                                    </FormControl>
                                  </div>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          </div>

                          <div>
                            <FormField
                              control={form.control}
                              name="study_time"
                              render={({ field }) => (
                                <FormItem className="space-y-0">
                                  {/* G2.21: rótulo dentro do FormItem → associado ao input. */}
                                  <FormLabel className="text-xs font-medium text-muted-foreground mb-1.5 block">
                                    Horário de Início
                                  </FormLabel>
                                  <div className="flex items-center gap-2 bg-card border border-border rounded-md px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-primary/20 focus-within:border-primary">
                                    <Clock aria-hidden className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                    <FormControl>
                                      <Input
                                        type="time"
                                        className="h-6 p-0 border-0 text-base sm:text-xs tabular-nums bg-transparent shadow-none focus-visible:ring-0 w-full"
                                        {...field}
                                      />
                                    </FormControl>
                                  </div>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {!isManualMode && timerConfig && session?.isActive && (
                      <p className="text-xs text-muted-foreground text-center tabular-nums">
                        Ciclos concluídos: {completedCycles} · Descanso: {formatClock(breakSeconds)} (não conta como estudo nem pausa)
                      </p>
                    )}
                    {/* Rodapé do Card: 3 Métricas Balanceadas */}
                    <div className="grid grid-cols-3 divide-x divide-border border-y border-border py-2 text-center shrink-0">
                      {!isManualMode ? (
                        <>
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Ativo
                            </p>
                            <p className="tabular-nums font-semibold text-[13px] text-primary truncate">
                              {formatClock(activeSeconds)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Pausa
                            </p>
                            <p className="tabular-nums font-semibold text-[13px] text-foreground truncate">
                              {formatClock(pausedSeconds)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Foco
                            </p>
                            <p className="tabular-nums font-semibold text-xs text-primary truncate">
                              {focusPercentage !== null ? `${focusPercentage}%` : "—"}
                            </p>
                          </div>
                        </>
                      ) : (
                        <>
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Duração
                            </p>
                            <p className="tabular-nums font-semibold text-xs text-foreground truncate">
                              {manualTotalMinutes > 0 ? `${manualTotalMinutes} min` : "0 min"}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Data
                            </p>
                            <p className="tabular-nums font-semibold text-xs text-foreground truncate">
                              {formatDateBR(watchStudyDate)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Foco
                            </p>
                            <p className="tabular-nums font-semibold text-xs text-muted-foreground truncate">
                              —
                            </p>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* ═══════════════════════════════════════════════════════════════
                    COLUNA DIREITA — DETALHES DA SESSÃO
                    ═══════════════════════════════════════════════════════════════ */}
                <div className="flex-1 flex flex-col gap-2.5 min-w-0">
                  <div className="flex flex-col gap-2.5">
                    {/* Linha 1: Disciplina & Tópico */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {/* Disciplina Combobox */}
                      <FormField
                        control={form.control}
                        name="discipline_name"
                        render={({ field }) => (
                          <FormItem className="flex flex-col space-y-1.5">
                            <FormLabel
                              id={disciplineLabelId}
                              htmlFor={disciplineTriggerId}
                              className="text-xs font-semibold text-foreground flex items-center gap-1.5"
                            >
                              <span>Disciplina</span>
                              <span aria-hidden className="text-destructive">*</span>
                              <span className="sr-only">(obrigatório)</span>
                            </FormLabel>
                            <DisciplinePopover
                              id={disciplineTriggerId}
                              aria-labelledby={`${disciplineLabelId} ${disciplineTriggerId}`}
                              value={field.value ?? ""}
                              onSelect={(name, id) => {
                                field.onChange(name)
                                form.setValue("discipline_id", id)
                              }}
                              placeholder="Selecione uma disciplina..."
                              className="relative z-[160]"
                            />
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Tópico Autocomplete */}
                      <FormField
                        control={form.control}
                        name="topic_name"
                        render={({ field }) => (
                          <FormItem className="flex flex-col space-y-1.5">
                            <FormLabel htmlFor={topicInputId} className="text-xs font-semibold text-foreground">
                              Tópico
                            </FormLabel>
                            <TopicAutocomplete
                              inputId={topicInputId}
                              value={field.value ?? ""}
                              onChange={field.onChange}
                              disciplineId={watchDisciplineId}
                              placeholder={
                                watchDisciplineName
                                  ? "Ex: Direitos Fundamentais"
                                  : "Selecione uma disciplina primeiro"
                              }
                              className="relative z-[160]"
                            />
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    {/* Linha 2: Tipo de Estudo & Dados Complementares */}
                    <div className="flex flex-col gap-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                        <FormField
                          control={form.control}
                          name="studyType"
                          render={({ field }) => (
                            <FormItem className="space-y-1.5">
                              <FormLabel className="text-xs font-semibold text-foreground">
                                Formato do Estudo
                              </FormLabel>
                              <Select onValueChange={field.onChange} value={field.value}>
                                <FormControl>
                                  <SelectTrigger className="font-medium h-9 text-[13px] bg-card relative z-[160]">
                                    <SelectValue placeholder="Selecione o tipo..." />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent className="z-[200] max-h-[300px] overflow-y-auto">
                                  {STUDY_TYPE_ORDER.map((type) => {
                                    const Icon = STUDY_TYPE_ICONS[type]
                                    const label = type === "INFORMATIVOS" ? "Informativos (STF/STJ)" : STUDY_TYPE_LABELS[type]
                                    return (
                                      <SelectItem key={type} value={type}>
                                        <span className="flex items-center gap-2">
                                          {Icon && <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
                                          {label}
                                        </span>
                                      </SelectItem>
                                    )
                                  })}
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        {/* Dynamic contextual fields (pages, questions, audio) */}
                        {renderDynamicFields() && (
                          <div className="flex flex-col justify-end">{renderDynamicFields()}</div>
                        )}
                      </div>
                    </div>

                    {/* Linha 3: Anotações da Sessão */}
                    <FormField
                      control={form.control}
                      name="notes"
                      render={({ field }) => (
                        <FormItem className="space-y-1.5">
                          <FormLabel className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                            <span>Anotações</span>
                            <span className="text-[11px] text-muted-foreground font-normal">
                              (opcional)
                            </span>
                          </FormLabel>
                          <FormControl>
                            <Textarea
                              placeholder="Anote conceitos-chave, resumos, dúvidas ou links importantes..."
                              className="min-h-[72px] max-h-[110px] resize-none text-base sm:text-[13px] font-sans bg-card rounded-md border-border focus-visible:ring-primary/20"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  {/* ═══════════════════════════════════════════════════════════════
                      RODAPÉ DIREITO: RESUMO DA SESSÃO & BOTÕES
                      ═══════════════════════════════════════════════════════════════ */}
                  <div className="flex flex-col gap-2 pt-1.5 border-t border-border/50 shrink-0">
                    {/* Resumo da Sessão */}
                    <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-muted/50 text-xs text-muted-foreground flex-wrap">
                      <div className="flex items-center gap-1.5 font-semibold text-foreground">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: selectedColor }}
                        />
                        <span className="truncate max-w-[150px]" title={watchDisciplineName || "Sem disciplina"}>
                          {watchDisciplineName || "Sem disciplina"}
                        </span>
                      </div>
                      <span>•</span>
                      <span className="font-medium text-foreground">
                        {!isManualMode ? formatClock(activeSeconds) : `${manualTotalMinutes} min`}
                      </span>
                      <span>•</span>
                      <span>{STUDY_TYPE_LABELS[watchType] || watchType}</span>
                      <span>•</span>
                      <span>
                        {formatDateBR(watchStudyDate)}
                        {isManualMode && watchStudyTime ? ` às ${watchStudyTime}` : ""}
                      </span>
                    </div>

                    <CancelSessionDialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen} onConfirm={confirmCancel} title="Descartar esta sessão?" description="O tempo em andamento será apagado e nada será salvo. Para manter rodando, use Minimizar." confirmLabel="Descartar sessão" />
                    {/* Botões de Ação */}
                    <div className="flex items-center justify-end gap-2.5">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={handleCancel}
                        className="h-9 px-4 text-muted-foreground hover:text-foreground"
                      >
                        Cancelar
                      </Button>
                      <Button
                        type="submit"
                        disabled={isSubmitting}
                        className="h-9 px-5 flex items-center gap-2"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>{isSubmitting ? "Salvando..." : "Salvar estudo"}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </form>
          </Form>
          )}
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  )
}
