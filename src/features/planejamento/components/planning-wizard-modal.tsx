"use client"

import { useCallback, useEffect, useMemo, useState } from "react"

import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react"
import { toast } from "sonner"

import {
  getPlanningPreferencesAction,
  savePlanningPreferencesAction,
} from "@/application/study-plan/planning-preferences.action"
import { generateStudyPlanAction } from "@/application/study-plan/generate-study-plan.action"
import { getDisciplinesForAutocomplete } from "@/application/study-session/get-disciplines.action"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import {
  DAILY_STUDY_CAP_HOURS,
  DURATION_OPTIONS,
  LS_FIRST_SHIFT,
  LS_MAX_MIN,
  LS_MIN_MIN,
  LS_SCALE,
  LS_SHIFT_ANCHOR_DATE,
  LS_STUDY_DAYS,
  LS_STYLE,
  LS_WEEKLY_HOURS,
  MAX_WEEKLY_HOURS,
  MIN_WEEKLY_HOURS,
  PRESETS,
  type PlanningMode,
  SCALES,
  type SessionStyle,
  buildPlanningPayload,
  formatMinutesLabel,
  isShiftDayForDate,
  isShiftDayForScale,
  planningReason,
  validatePlanningForm,
} from "@/features/planejamento/lib/planning-form"
import {
  buildPlanningWizardOpenState,
  type PlanningWizardNotice,
} from "@/features/planejamento/lib/planning-wizard-open-state"
import { pluralize } from "@/lib/plural"
import { cn } from "@/lib/utils"

import { type StudyCycleBlock } from "./planning-view"

export interface PlanningWizardModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  modalTitle?: string
  /** "create" (estado default) ou "edit" (pré-preenchido com os dados existentes). */
  mode?: PlanningMode
  initialBlocks?: StudyCycleBlock[] | undefined
  onComplete?: () => void
}

const ALL_DISCIPLINES = [
  "Administração Financeira e Orçamentária (AFO)",
  "Administração Geral",
  "Administração Pública",
  "Arquivologia",
  "Auditoria Governamental",
  "Auditoria Privada",
  "Banco de Dados e Big Data",
  "Biologia",
  "Contabilidade de Custos",
  "Contabilidade Geral",
  "Contabilidade Pública",
  "Controle Externo",
  "Criminologia",
  "Direito Administrativo",
  "Direito Ambiental",
  "Direito Civil",
  "Direito Constitucional",
  "Direito do Consumidor",
  "Direito do Trabalho",
  "Direito Eleitoral",
  "Direito Empresarial",
  "Direito Financeiro",
  "Direito Internacional",
  "Direito Penal",
  "Direito Previdenciário",
  "Direito Processual Civil",
  "Direito Processual Penal",
  "Direito Tributário",
  "Direitos Humanos",
  "Economia e Finanças",
  "Engenharia de Software",
  "Estatística",
  "Ética no Serviço Público",
  "Física",
  "Fluência em Dados",
  "Geografia",
  "Gestão de Pessoas",
  "História do Brasil",
  "Informática Básica e Avançada",
  "Inteligência Artificial & Machine Learning",
  "Legislação Aduaneira",
  "Legislação Especial",
  "Legislação Tributária",
  "Língua Espanhola",
  "Língua Inglesa",
  "Língua Portuguesa",
  "Lógica de Programação",
  "Matemática Financeira",
  "Medicina Legal",
  "Políticas Públicas",
  "Psicologia",
  "Química",
  "Raciocínio Lógico",
  "Raciocínio Lógico e Matemático",
  "Redação Oficial",
  "Redes de Computadores",
  "Segurança da Informação",
  "Sociologia",
  "Técnicas Bancárias",
]

const STEP_LABELS = ["Organização", "Disciplinas", "Relevância", "Horários"]

const WEEK_DAY_FULL = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"]
const WEEK_DAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"]
const SHORT_TO_FULL: Record<string, string> = {
  dom: "Domingo",
  seg: "Segunda",
  ter: "Terça",
  qua: "Quarta",
  qui: "Quinta",
  sex: "Sexta",
  sab: "Sábado",
}

// Fase 4C: preferências locais do Replanejar lidas na inicialização
// preguiçosa (só no modo edit — o create nunca lê localStorage do plano
// atual), em vez de setState síncrono dentro do efeito de abertura.
function readSavedSessionMinutes(key: string, fallback: number): number {
  if (typeof window === "undefined") return fallback
  try {
    const saved = localStorage.getItem(key)
    const value = saved ? Number(saved) : Number.NaN
    return Number.isFinite(value) && value >= 30 && value <= 180
      ? Math.round(value / 5) * 5
      : fallback
  } catch {
    return fallback
  }
}

function readSavedSessionStyle(fallback: SessionStyle): SessionStyle {
  if (typeof window === "undefined") return fallback
  try {
    const saved = localStorage.getItem(LS_STYLE)
    return saved === "curtas" ||
      saved === "equilibradas" ||
      saved === "longas" ||
      saved === "personalizado"
      ? saved
      : fallback
  } catch {
    return fallback
  }
}

function readSavedCustomScale(fallback: { workDays: number; offDays: number }): {
  workDays: number
  offDays: number
} {
  if (typeof window === "undefined") return fallback
  try {
    const savedScale = localStorage.getItem(LS_SCALE)
    const match = savedScale?.startsWith("custom_")
      ? /^custom_(\d+)x(\d+)$/.exec(savedScale)
      : null
    if (!match) return fallback
    return {
      workDays: Math.min(14, Math.max(1, parseInt(match[1] ?? "1", 10))),
      offDays: Math.min(14, Math.max(1, parseInt(match[2] ?? "1", 10))),
    }
  } catch {
    return fallback
  }
}

// Fase 4C: remount por abertura (key) em vez de reconstruir o
// formulário com setState em efeito — cada abertura nasce do
// buildPlanningWizardOpenState (limpo no create, reaproveitamento
// rotulado no Replanejar) e o rascunho abandonado morre ao fechar.
// Mudar `initialBlocks` com o modal aberto não remonta (key só muda na
// transição fechado <-> aberto), então não apaga a edição em curso.
export function PlanningWizardModal(props: PlanningWizardModalProps) {
  return (
    <PlanningWizardModalContent key={props.open ? "aberto" : "fechado"} {...props} />
  )
}

function PlanningWizardModalContent({
  open,
  onOpenChange,
  modalTitle = "Criar planejamento",
  mode = "create",
  initialBlocks,
  onComplete,
}: PlanningWizardModalProps) {
  const [openState] = useState(() => buildPlanningWizardOpenState(mode, initialBlocks))
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1)
  // P1.5: banco é a fonte oficial. weeklySuggested=true → valor exibido é
  // sugestão de produto, não meta configurada pelo usuário.
  const weeklySuggested = openState.weeklySuggested
  // P1.6.1: falha de geração (ex. sem concurso ativo/disciplinas) fica visível
  // e acionável inline — toast sozinho some em segundos e largava a etapa 4 muda.
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [allDbDisciplines, setAllDbDisciplines] = useState<string[]>(ALL_DISCIPLINES)
  const [searchTerm, setSearchTerm] = useState("")
  const [showAutocomplete, setShowAutocomplete] = useState(false)
  // P1.1: erro ao buscar disciplinas NÃO é silencioso nem vira "lista vazia".
  // O wizard continua (lista local segue válida); mostra aviso + tentar de novo.
  const [disciplinesLoadError, setDisciplinesLoadError] = useState(false)

  // Step 1 State: Organização
  const [planningMode, setPlanningMode] = useState<"ciclo" | "semanal">(openState.planningMode)
  const [weeklyHoursInput, setWeeklyHoursInput] = useState(openState.weeklyHoursInput)
  // A2 frente 7: no create, initializers NÃO leem localStorage/
  // preferências — isso vazava meta/dias/escala do plano atual para o
  // "Criar plano". Só o Replanejar (edit) reaproveita duração/escala
  // salvas, na inicialização preguiçosa abaixo.
  const [dayConfigMode, setDayConfigMode] = useState<"semana" | "escala">(openState.dayConfigMode)
  const [escalaTrabalho, setEscalaTrabalho] = useState<string>(openState.escalaTrabalho)
  const [customWorkDays, setCustomWorkDays] = useState(() =>
    mode === "edit"
      ? readSavedCustomScale({
          workDays: openState.customWorkDays,
          offDays: openState.customOffDays,
        }).workDays
      : openState.customWorkDays,
  )
  const [customOffDays, setCustomOffDays] = useState(() =>
    mode === "edit"
      ? readSavedCustomScale({
          workDays: openState.customWorkDays,
          offDays: openState.customOffDays,
        }).offDays
      : openState.customOffDays,
  )
  const [firstShiftDay, setFirstShiftDay] = useState<number>(openState.firstShiftDay)
  const [anchorShiftDate, setAnchorShiftDate] = useState<string>(() => {
    const today = new Date()
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
  })
  const [selectedDays, setSelectedDays] = useState<string[]>(openState.selectedDays)

  // Step 4 State: Duração das sessões
  const [minMinutes, setMinMinutes] = useState(() =>
    mode === "edit" ? readSavedSessionMinutes(LS_MIN_MIN, openState.minMinutes) : openState.minMinutes,
  )
  const [maxMinutes, setMaxMinutes] = useState(() =>
    mode === "edit" ? readSavedSessionMinutes(LS_MAX_MIN, openState.maxMinutes) : openState.maxMinutes,
  )
  const [sessionStyle, setSessionStyle] = useState<SessionStyle>(() =>
    mode === "edit" ? readSavedSessionStyle(openState.sessionStyle) : openState.sessionStyle,
  )

  // Step 2 State: Disciplinas Selecionadas
  // Plano novo nasce sem disciplina selecionada (antes vinham 7 fixas,
  // indistinguíveis de reaproveitamento do plano atual).
  const [selectedDisciplines, setSelectedDisciplines] = useState<string[]>(
    openState.selectedDisciplines,
  )
  const openNotice: PlanningWizardNotice | null = openState.notice

  // Step 3 State: Relevância & Conhecimento Sliders
  const [importanceMap, setImportanceMap] = useState<Record<string, number>>(
    openState.importanceMap,
  )
  const [knowledgeMap, setKnowledgeMap] = useState<Record<string, number>>(
    openState.knowledgeMap,
  )

  // A2 frente 7 (+ P3 item 17): CADA abertura reconstrói o formulário do
  // zero via buildPlanningWizardOpenState — passo, erro, busca, meta, dias,
  // horários e disciplinas (agora pelo remount por key acima, Fase 4C).
  // - create: limpo, padrões rotulados no aviso, sem ler preferências;
  // - edit (Replanejar): parte dos blocos vigentes e reaproveita
  //   dias/escala/duração das preferências salvas (anunciado no aviso);
  // - cancelar/fechar não escreve nada e o rascunho é descartado, porque
  //   reabrir remonta o estado (nunca carrega rascunho abandonado).
  // O efeito só busca dados externos (preferências do banco e lista de
  // disciplinas), com setState nos callbacks assíncronos e cancelamento
  // no cleanup: resposta atrasada de uma abertura anterior (ex.: fechar o
  // Replanejar e abrir o Criar) não contamina o formulário novo, porque
  // a instância anterior desmontou e o cleanup marcou cancelled.
  useEffect(() => {
    if (!open) return
    let cancelled = false

    if (typeof window !== "undefined" && mode === "edit") {
      // Replanejar: dias/escala reaproveitados das preferências salvas
      // (banco > legado local). Meta e disciplinas já vieram dos blocos
      // vigentes e NÃO são sobrescritas aqui.
      getPlanningPreferencesAction({
        workScale: localStorage.getItem(LS_SCALE),
        firstShiftDay: localStorage.getItem(LS_FIRST_SHIFT),
        shiftAnchorDate: localStorage.getItem(LS_SHIFT_ANCHOR_DATE),
        studyDays: localStorage.getItem(LS_STUDY_DAYS),
        customScale: localStorage.getItem("mentor_user_custom_scale"),
      })
        .then((res) => {
          if (cancelled || !res.data) return
          const prefs = res.data
          setEscalaTrabalho(prefs.workScale)
          setDayConfigMode(prefs.workScale !== "normal" ? "escala" : "semana")
          setFirstShiftDay(prefs.firstShiftDay)
          if (prefs.shiftAnchorDate) setAnchorShiftDate(prefs.shiftAnchorDate)
          if (prefs.studyDays.length > 0) {
            setSelectedDays(prefs.studyDays.map((d) => SHORT_TO_FULL[d] ?? d))
          }
        })
        .catch(() => {})
    }

    getDisciplinesForAutocomplete()
      .then((res) => {
        if (cancelled) return
        if (res?.error) {
          setDisciplinesLoadError(true)
          return
        }
        if (res?.allDisciplines && res.allDisciplines.length > 0) {
          const dbNames = res.allDisciplines.map((d) => d.name)
          setAllDbDisciplines(Array.from(new Set([...dbNames, ...ALL_DISCIPLINES])))
          setDisciplinesLoadError(false)
        }
      })
      .catch(() => {
        // P1.1: mostra estado discreto de erro; lista local continua válida.
        if (!cancelled) setDisciplinesLoadError(true)
      })

    return () => {
      cancelled = true
    }
  }, [open, mode])

  const weeklyHoursNum = Math.min(
    MAX_WEEKLY_HOURS,
    Math.max(MIN_WEEKLY_HOURS, parseInt(weeklyHoursInput, 10) || MIN_WEEKLY_HOURS),
  )

  const filteredDbDisciplines = useMemo(() => {
    if (!searchTerm.trim()) return []
    const term = searchTerm.toLowerCase().trim()
    return allDbDisciplines.filter((d) => d.toLowerCase().includes(term))
  }, [searchTerm, allDbDisciplines])

  const handleAddCustomDiscipline = (discName: string) => {
    const trimmed = discName.trim()
    if (!trimmed) return

    if (selectedDisciplines.includes(trimmed)) {
      toast.error("Esta matéria já está selecionada no planejamento!")
      return
    }

    setSelectedDisciplines((prev) => [trimmed, ...prev])
    setImportanceMap((prev) => ({ ...prev, [trimmed]: 2.5 }))
    setKnowledgeMap((prev) => ({ ...prev, [trimmed]: 2.5 }))
    toast.success(`Matéria "${trimmed}" adicionada!`)
  }

  const toggleDisciplineSelection = (disc: string) => {
    if (selectedDisciplines.includes(disc)) {
      // Desmarcar até a última é permitido (plano novo limpo); o avanço
      // do passo 2 é que exige ao menos 1 disciplina (canProceed).
      setSelectedDisciplines(selectedDisciplines.filter((d) => d !== disc))
    } else {
      setSelectedDisciplines([...selectedDisciplines, disc])
    }
  }

  const toggleDaySelection = (day: string) => {
    if (selectedDays.includes(day)) {
      setSelectedDays(selectedDays.filter((d) => d !== day))
    } else {
      setSelectedDays([...selectedDays, day])
    }
  }

  // ─── Disponibilidade real (espelha a lógica do cliente/replan) ───────────
  const effectiveScale = dayConfigMode === "escala" ? escalaTrabalho : "normal"

  const isDayAvailable = useCallback(
    (date: Date) => {
      const full = WEEK_DAY_FULL[date.getDay()] ?? ""
      if (!selectedDays.includes(full)) return false
      if (dayConfigMode === "semana") return true
      if (anchorShiftDate) {
        return !isShiftDayForDate(date, anchorShiftDate, effectiveScale)
      }
      return !isShiftDayForScale(date.getDate(), firstShiftDay, effectiveScale)
    },
    [selectedDays, dayConfigMode, firstShiftDay, anchorShiftDate, effectiveScale],
  )

  const { daysPerWeek, preview } = useMemo(() => {
    const today = new Date()
    let count = 0
    for (let i = 0; i < 14; i++) {
      const d = new Date(today)
      d.setDate(today.getDate() + i)
      if (isDayAvailable(d)) count++
    }
    const daysPerWeek = Math.max(1, Math.round(count / 2))

    const base = Math.floor(weeklyHoursNum / daysPerWeek)
    let remainder = weeklyHoursNum - base * daysPerWeek
    const preview = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(today)
      d.setDate(today.getDate() + i)
      const available = isDayAvailable(d)
      if (!available) return { label: WEEK_DAY_SHORT[d.getDay()], hours: 0, available: false }
      let hours = base
      if (remainder > 0) {
        hours += 1
        remainder--
      }
      return { label: WEEK_DAY_SHORT[d.getDay()], hours, available: true }
    })
    return { daysPerWeek, preview }
  }, [isDayAvailable, weeklyHoursNum])

  const capacityHours = daysPerWeek * DAILY_STUDY_CAP_HOURS
  const loadOk = weeklyHoursNum <= capacityHours
  const loadDiff = weeklyHoursNum - capacityHours

  const isCustomScale = /^custom_(\d+)x(\d+)$/.test(escalaTrabalho)
  let escalaLabel = escalaTrabalho
  if (dayConfigMode === "semana") {
    escalaLabel = "Dias da semana"
  } else if (isCustomScale) {
    escalaLabel = `Personalizada (${escalaTrabalho.replace("custom_", "")})`
  }

  const scalePhrase =
    dayConfigMode === "escala" && effectiveScale !== "normal"
      ? `Na sua escala ${escalaLabel}, o Nomeia aproveitará principalmente seus dias de folga.`
      : "Seu planejamento foi distribuído respeitando seu plantão e seus dias disponíveis."

  // Validação da duração
  const durationInvalid = minMinutes > maxMinutes

  // Passo 1 não exige disciplina (plano novo abre sem nenhuma); passos
  // 2–4 exigem ao menos 1, e o 4 também duração válida.
  const canProceed =
    currentStep === 1
      ? true
      : selectedDisciplines.length > 0 && (currentStep !== 4 || !durationInvalid)

  const handlePrevStep = () => {
    if (currentStep === 2) setCurrentStep(1)
    else if (currentStep === 3) setCurrentStep(2)
    else if (currentStep === 4) setCurrentStep(3)
  }

  const handleSelectPreset = (style: SessionStyle) => {
    setSessionStyle(style)
    if (style !== "personalizado") {
      const preset = PRESETS[style]
      setMinMinutes(preset.min)
      setMaxMinutes(preset.max)
    }
  }

  const handleSave = async () => {
    // P1.6.1: limpa erro anterior a cada tentativa; trava duplo clique.
    if (isSaving) return
    setSaveError(null)
    setIsSaving(true)
    try {
      // Mesma validação usada pelo servidor (planning-form.ts)
      const validation = validatePlanningForm({
        mode: planningMode,
        weeklyHours: weeklyHoursNum,
        dayConfigMode,
        scale: escalaTrabalho,
        customWorkDays,
        customOffDays,
        firstShiftDay,
        studyDays: selectedDays,
        minMinutes,
        maxMinutes,
        sessionStyle,
        selectedDisciplines,
        importanceMap,
        knowledgeMap,
      })
      if (!validation.ok) {
        toast.error(validation.errors[0] || "Verifique os dados do planejamento.")
        return
      }

      if (typeof window !== "undefined") {
        if (dayConfigMode === "escala") {
          localStorage.setItem(LS_SCALE, escalaTrabalho)
          localStorage.setItem(LS_FIRST_SHIFT, firstShiftDay.toString())
          // P1.5: sem escrita de LS_CUSTOM_SCALE — custom_NxM já está em
          // work_scale (derivado, sem coluna/chave redundante).
        } else {
          localStorage.setItem(LS_SCALE, "normal")
        }

        const dayMapShort: Record<string, string> = {
          Domingo: "dom",
          Segunda: "seg",
          Terça: "ter",
          Quarta: "qua",
          Quinta: "qui",
          Sexta: "sex",
          Sábado: "sab",
        }
        const shortDays = selectedDays.map((d) => dayMapShort[d] || d.toLowerCase().slice(0, 3))
        localStorage.setItem(LS_STUDY_DAYS, JSON.stringify(shortDays))

        localStorage.setItem(LS_WEEKLY_HOURS, weeklyHoursNum.toString())
        // P1.5: sem escrita de LS_MIN_MIN/LS_MAX_MIN/LS_STYLE — o algoritmo
        // não consome essas preferências; gravá-las seria falsa persistência.
        // Duração/estilo valem só para esta sessão do wizard (estado em memória).

        window.dispatchEvent(new Event("mentor_scale_updated"))
      }

      // P1.5: banco é a fonte oficial — persiste preferências validadas antes
      // de gerar. Falha de banco não bloqueia a geração (compatibilidade).
      const dayMapShortDb: Record<string, string> = {
        Domingo: "dom", Segunda: "seg", Terça: "ter", Quarta: "qua",
        Quinta: "qui", Sexta: "sex", Sábado: "sab",
      }
      await savePlanningPreferencesAction({
        workScale: dayConfigMode === "escala" ? escalaTrabalho : "normal",
        firstShiftDay,
        shiftAnchorDate: anchorShiftDate || null,
        studyDays: selectedDays.map((d) => dayMapShortDb[d] ?? d),
      }).catch(() => ({ ok: false as const, error: "prefs" }))

      const res = await generateStudyPlanAction(
        planningReason(mode),
        buildPlanningPayload({
          mode: planningMode,
          weeklyHours: weeklyHoursNum,
          dayConfigMode,
          scale: escalaTrabalho,
          customWorkDays,
          customOffDays,
          firstShiftDay,
          studyDays: selectedDays,
          minMinutes,
          maxMinutes,
          sessionStyle,
          selectedDisciplines,
          importanceMap,
          knowledgeMap,
        }),
      )

      if (res.success) {
        if (typeof window !== "undefined") {
          if (anchorShiftDate) {
            localStorage.setItem(LS_SHIFT_ANCHOR_DATE, anchorShiftDate)
          }
          localStorage.setItem(LS_FIRST_SHIFT, String(firstShiftDay))
          window.dispatchEvent(new Event("mentor_scale_updated"))
        }
        toast.success(
          mode === "edit"
            ? "Planejamento atualizado com sucesso!"
            : "Planejamento criado com sucesso!",
        )
        if (onComplete) onComplete()
        onOpenChange(false)
        setCurrentStep(1)
      } else {
        // P1.6.1: causa real da camada de aplicação, persistente e acionável
        // (ex. sem concurso ativo/disciplinas). Nenhum plano parcial é criado.
        const message =
          res.error ||
          (mode === "edit"
            ? "Erro ao atualizar o planejamento."
            : "Erro ao criar o planejamento.")
        setSaveError(message)
        toast.error(message)
      }
    } catch {
      const message =
        mode === "edit"
          ? "Erro interno ao atualizar o planejamento."
          : "Erro interno ao criar o planejamento."
      setSaveError(message)
      toast.error(message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleNextStep = async () => {
    if (currentStep === 1) setCurrentStep(2)
    else if (currentStep === 2) setCurrentStep(3)
    else if (currentStep === 3) setCurrentStep(4)
    else if (currentStep === 4) await handleSave()
  }

  const calculateDisciplineScore = useCallback(
    (disc: string) => {
      const imp = importanceMap[disc] ?? 2.5
      const know = knowledgeMap[disc] ?? 2.5
      return imp * (6 - know)
    },
    [importanceMap, knowledgeMap],
  )

  const totalCalculatedScore = useMemo(() => {
    return selectedDisciplines.reduce((sum, d) => sum + calculateDisciplineScore(d), 0)
  }, [selectedDisciplines, calculateDisciplineScore])

  const getDisciplinePercentage = (disc: string) => {
    if (totalCalculatedScore <= 0) return 0
    const score = calculateDisciplineScore(disc)
    return Math.round((score / totalCalculatedScore) * 100)
  }

  const presetColors: Record<SessionStyle, string> = {
    // Fase E — seleção com a mesma cor de estado em todas as opções
    // (antes cada preset tinha uma cor decorativa: azul, roxo, âmbar).
    curtas: "border-primary bg-primary/8 text-primary",
    equilibradas: "border-primary bg-primary/8 text-primary",
    longas: "border-primary bg-primary/8 text-primary",
    personalizado: "border-primary bg-primary/8 text-primary",
  }

  // P3 item 17: durante o salvamento o modal não fecha (X, Esc, clique
  // fora ou Cancelar) — fechar no meio deixava a geração rodando sem
  // feedback e o estado do assistente inconsistente ao reabrir.
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && isSaving) return
    onOpenChange(nextOpen)
  }

  // Fase 4C: rótulo sem ternário aninhado.
  let nextStepLabel = "Próximo"
  if (currentStep === 4) {
    if (isSaving) nextStepLabel = "Salvando…"
    else if (mode === "edit") nextStepLabel = "Substituir plano vigente"
    else nextStepLabel = "Salvar planejamento"
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* Mobile: tela inteira, scroll natural do viewport (sem scroll interno).
          Desktop: altura ajustada ao conteúdo, sem scroll. */}
      <DialogContent
        className={cn(
          "flex flex-col gap-0 p-0 border-0 max-w-none max-w-[100vw]",
          "fixed inset-0 h-[100dvh] w-full",
          "rounded-none sm:rounded-xl sm:left-1/2 sm:top-1/2 sm:bottom-auto sm:right-auto",
          "translate-x-0 translate-y-0 sm:translate-x-[-50%] sm:translate-y-[-50%]",
          "sm:w-[min(900px,94vw)] sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:border",
          "sm:flex sm:flex-col",
        )}
      >
        {/* ─────────────── HEADER (compacto, fixo) ─────────────── */}
        <div className="shrink-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-3 border-b bg-card">
          <div className="flex items-start justify-between gap-4 pr-8">
            <div className="min-w-0">
              {/* P3 item 17: título/descrição reais do Dialog (antes eram
                  h2/p soltos — leitor de tela abria o modal sem título). */}
              <DialogTitle className="text-lg sm:text-xl font-semibold tracking-tight text-foreground">
                {modalTitle}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground font-medium mt-0.5">
                {mode === "edit"
                  ? "Ajuste o plano vigente e salve para substituí-lo."
                  : "Monte um plano novo a partir dos padrões de partida."}
              </DialogDescription>
            </div>
          </div>

          {/* A2 frente 7: aviso do que esta abertura reaproveita (ou não).
              Compacto de propósito — uma faixa só, sem cartão novo. */}
          {openNotice && (
            <p
              role="note"
              className="mt-3 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground"
            >
              <strong className="font-semibold">{openNotice.title}</strong>{" "}
              <span className="text-muted-foreground">{openNotice.body}</span>
            </p>
          )}

          {/* Stepper Desktop (compacto) */}
          <div className="hidden sm:flex items-center justify-between relative max-w-xl mx-auto mt-3">
            <div className="absolute top-3.5 left-8 right-8 h-0.5 bg-muted">
              <div
                className="h-full bg-primary rounded-full transition-all duration-300"
                style={{ width: `${((currentStep - 1) / 3) * 100}%` }}
              />
            </div>
            {STEP_LABELS.map((label, idx) => {
              const step = (idx + 1) as 1 | 2 | 3 | 4
              const done = currentStep > step
              const active = currentStep === step
              return (
                <div key={label} className="flex flex-col items-center gap-1 relative z-10">
                  <div
                    className={cn(
                      "w-7 h-7 rounded-full border-2 flex items-center justify-center text-[11px] font-semibold transition-all",
                      done || active
                        ? "bg-primary border-primary text-primary-foreground"
                        : "bg-card border-muted text-muted-foreground",
                      active && "ring-4 ring-primary/15 scale-105",
                    )}
                  >
                    {done ? <Check className="w-3.5 h-3.5" /> : `0${step}`}
                  </div>
                  <span
                    className={cn(
                      "text-xs font-semibold",
                      active ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    {label}
                  </span>
                </div>
              )
            })}
          </div>

          {/* Stepper Mobile */}
          <div className="sm:hidden flex items-center gap-3 mt-3">
            <span className="type-label shrink-0">
              Etapa {currentStep} de 4
            </span>
            <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full bg-primary rounded-full transition-all duration-300"
                style={{ width: `${(currentStep / 4) * 100}%` }}
              />
            </div>
          </div>
        </div>

        {/* ─────────────── BODY (rolável) ─────────────── */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 pb-6 min-w-0">
          <div
            key={currentStep}
            className="space-y-3.5 animate-in fade-in slide-in-from-bottom-2 duration-200"
          >
            {/* ═══════════════ PASSO 1 · Organização ═══════════════ */}
            {currentStep === 1 && (
              <>
                {/* Modo + Carga semanal + Resumo em duas colunas no desktop */}
                <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5">
                  <div className="md:col-span-3 space-y-3.5">
                    {/* Modo */}
                    <div>
                      <label className="text-xs font-semibold text-foreground block">
                        Como você prefere visualizar seu planejamento?
                      </label>
                      <div className="grid grid-cols-2 gap-2.5 mt-2">
                        {[
                          {
                            key: "ciclo" as const,
                            icon: RotateCcw,
                            title: "Ciclo de Estudos",
                            desc: "Ordem rotativa e flexível",
                          },
                          {
                            key: "semanal" as const,
                            icon: Calendar,
                            title: "Planejamento Semanal",
                            desc: "Matérias fixas por dia",
                          },
                        ].map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => setPlanningMode(opt.key)}
                            aria-pressed={planningMode === opt.key}
                            className={cn(
                              "rounded-xl border-2 p-3 cursor-pointer transition-all flex items-center gap-2.5 text-left",
                              planningMode === opt.key
                                ? "border-primary bg-primary/20 shadow-md"
                                : "border-muted bg-card hover:border-primary/50",
                            )}
                          >
                            <div
                              className={cn(
                                "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                                planningMode === opt.key
                                  ? "text-primary bg-primary/10"
                                  : "text-muted-foreground bg-muted",
                              )}
                            >
                              <opt.icon className="w-4 h-4" />
                            </div>
                            <div>
                              <h3 className="font-semibold text-xs text-foreground">
                                {opt.title}
                              </h3>
                              <p className="text-xs text-muted-foreground font-medium mt-0.5 hidden sm:block">
                                {opt.desc}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Carga semanal */}
                    <div className="rounded-xl border bg-card p-3 space-y-3">
                      <div>
                        <label className="text-xs font-semibold text-foreground block">
                          Quanto tempo você consegue estudar por semana?
                        </label>
                        <p className="text-xs text-muted-foreground font-medium mt-0.5">
                          Deslize ou use os botões para definir sua carga ideal.
                        </p>
                      </div>

                      <div className="flex items-center gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() =>
                            setWeeklyHoursInput(
                              String(Math.max(MIN_WEEKLY_HOURS, weeklyHoursNum - 1)),
                            )
                          }
                          className="w-8 h-8 rounded-lg cursor-pointer"
                          aria-label="Diminuir horas semanais"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </Button>
                        <div className="text-center min-w-[80px] shrink-0">
                          <div className="text-2xl font-semibold tabular-nums text-primary leading-none">
                            {weeklyHoursNum}
                            <span className="text-base text-muted-foreground">h</span>
                          </div>
                          <div className="type-label mt-0.5">
                            / semana
                          </div>
                          {/* P1.5: valor sem meta no banco = sugestão, não escolha. */}
                          {weeklySuggested && (
                            <div className="text-[11px] font-semibold text-muted-foreground mt-0.5">
                              Valor sugerido
                            </div>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() =>
                            setWeeklyHoursInput(
                              String(Math.min(MAX_WEEKLY_HOURS, weeklyHoursNum + 1)),
                            )
                          }
                          className="w-8 h-8 rounded-lg cursor-pointer"
                          aria-label="Aumentar horas semanais"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </Button>

                        <div className="flex-1">
                          <Slider
                            value={[weeklyHoursNum]}
                            min={MIN_WEEKLY_HOURS}
                            max={MAX_WEEKLY_HOURS}
                            step={1}
                            onValueChange={(v) =>
                              setWeeklyHoursInput(String(v[0] ?? weeklyHoursNum))
                            }
                            aria-label="Horas semanais"
                          />
                          <div className="flex items-center justify-between mt-1.5">
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              {MIN_WEEKLY_HOURS}h
                            </span>
                            <Input
                              type="number"
                              inputMode="numeric"
                              min={MIN_WEEKLY_HOURS}
                              max={MAX_WEEKLY_HOURS}
                              value={weeklyHoursInput}
                              onChange={(e) => {
                                const v = e.target.value.replace(/[^\d]/g, "")
                                setWeeklyHoursInput(v)
                              }}
                              onBlur={() => setWeeklyHoursInput(String(weeklyHoursNum))}
                              className="w-16 h-7 text-center tabular-nums font-semibold text-xs rounded-lg"
                              aria-label="Horas semanais (valor numérico)"
                            />
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              {MAX_WEEKLY_HOURS}h
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Resumo dinâmico da carga */}
                  <div
                    className={cn(
                      "md:col-span-2 rounded-xl border p-3 space-y-2.5 self-start",
                      loadOk
                        ? "bg-emerald-500/5 border-emerald-500/20"
                        : "bg-amber-500/5 border-amber-500/25",
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="type-label">
                        Carga semanal
                      </span>
                      <span
                        className={cn(
                          "flex items-center gap-1 text-xs font-semibold",
                          loadOk ? "text-emerald-600" : "text-amber-600",
                        )}
                      >
                        {loadOk ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        {loadOk ? "Compatível" : "Ajuste necessário"}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div>
                        <div className="type-label">
                          Desejada
                        </div>
                        <div className="text-base font-semibold tabular-nums">{weeklyHoursNum}h</div>
                      </div>
                      <div>
                        <div className="type-label">
                          Estimativa
                        </div>
                        <div className="text-base font-semibold tabular-nums text-primary">
                          {capacityHours}h
                        </div>
                      </div>
                      <div>
                        <div className="type-label">
                          Dias/semana
                        </div>
                        <div className="text-base font-semibold tabular-nums">{daysPerWeek}</div>
                      </div>
                    </div>

                    <div className="border-t pt-2">
                      {loadOk ? (
                        <p className="text-xs font-semibold text-emerald-700">
                          Sua carga cabe na estimativa (cerca de 3h por dia de estudo).
                        </p>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-amber-700">
                            Desejada ultrapassa a estimativa em {loadDiff}h.
                          </p>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setWeeklyHoursInput(String(Math.max(MIN_WEEKLY_HOURS, capacityHours)))
                            }
                            className="border-amber-300 text-amber-700 hover:bg-amber-500/10 font-semibold text-xs h-8 rounded-lg cursor-pointer"
                          >
                            Reduzir para {Math.max(MIN_WEEKLY_HOURS, capacityHours)}h
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Como organiza os dias */}
                <div className="rounded-xl border bg-card p-3 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <label className="text-xs font-semibold text-foreground block">
                        Como você organiza seus dias de estudo?
                      </label>
                      <p className="text-xs text-muted-foreground font-medium mt-0.5">
                        Isso ajuda o Nomeia a calcular seus dias disponíveis.
                      </p>
                    </div>
                    <div className="flex p-1 bg-muted rounded-xl gap-1 border w-fit">
                      <button
                        type="button"
                        onClick={() => setDayConfigMode("semana")}
                        className={cn(
                          "px-4 py-1.5 max-md:min-h-10 rounded-lg text-xs font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          dayConfigMode === "semana"
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Dias da Semana
                      </button>
                      <button
                        type="button"
                        onClick={() => setDayConfigMode("escala")}
                        className={cn(
                          "px-4 py-1.5 max-md:min-h-10 rounded-lg text-xs font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          dayConfigMode === "escala"
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        Escala de Trabalho / Plantão
                      </button>
                    </div>
                  </div>

                  {dayConfigMode === "semana" ? (
                    <div className="flex items-center justify-center gap-2 flex-wrap">
                      {WEEK_DAY_FULL.map((day) => {
                        const isSelected = selectedDays.includes(day)
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => toggleDaySelection(day)}
                            aria-pressed={isSelected}
                            className={cn(
                              "px-3.5 py-2 max-md:min-h-10 rounded-lg border-2 text-xs font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              isSelected
                                ? "border-primary bg-primary text-primary-foreground shadow-xs"
                                : "border-muted bg-card text-muted-foreground hover:border-primary/60",
                            )}
                          >
                            {day}
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {SCALES.map((esc) => {
                          const selected = escalaTrabalho === esc.id && !isCustomScale
                          return (
                            <button
                              key={esc.id}
                              type="button"
                              onClick={() => setEscalaTrabalho(esc.id)}
                              aria-pressed={selected}
                              className={cn(
                                "relative rounded-lg border-2 p-2.5 text-left transition-all cursor-pointer",
                                selected
                                  ? "border-primary bg-primary/10"
                                  : "border-muted bg-card hover:border-primary/40",
                              )}
                            >
                              {selected && (
                                <span className="absolute top-1.5 right-1.5 w-3.5 h-3.5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                                  <Check className="w-2.5 h-2.5" />
                                </span>
                              )}
                              <div className="font-semibold text-xs text-foreground">
                                {esc.label}
                              </div>
                              <div className="text-xs text-muted-foreground font-medium mt-0.5">
                                {esc.desc}
                              </div>
                            </button>
                          )
                        })}

                        {/* Personalizada */}
                        <button
                          type="button"
                          onClick={() =>
                            setEscalaTrabalho(`custom_${customWorkDays}x${customOffDays}`)
                          }
                          aria-pressed={isCustomScale}
                          className={cn(
                            "relative rounded-lg border-2 p-2.5 text-left transition-all cursor-pointer",
                            isCustomScale
                              ? "border-amber-400 bg-amber-500/10"
                              : "border-muted bg-card hover:border-amber-400/50",
                          )}
                        >
                          {isCustomScale && (
                            <span className="absolute top-1.5 right-1.5 w-3.5 h-3.5 rounded-full bg-amber-500 text-white flex items-center justify-center">
                              <Check className="w-2.5 h-2.5" />
                            </span>
                          )}
                          <div className="font-semibold text-xs text-foreground">
                            Personalizada
                          </div>
                          <div className="text-xs text-muted-foreground font-medium mt-0.5">
                            Defina seu próprio ciclo
                          </div>
                        </button>
                      </div>

                      {isCustomScale && (
                        <div className="rounded-lg border border-amber-300/40 bg-amber-500/5 p-2.5 space-y-2">
                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="space-y-1">
                              <label className="text-[11px] font-semibold text-muted-foreground">
                                Trabalha (dias)
                              </label>
                              <Input
                                type="number"
                                min={1}
                                max={14}
                                value={customWorkDays}
                                onChange={(e) => {
                                  const v = Math.min(14, Math.max(1, Number(e.target.value) || 1))
                                  setCustomWorkDays(v)
                                  setEscalaTrabalho(`custom_${v}x${customOffDays}`)
                                }}
                                className="h-8 text-center tabular-nums font-semibold rounded-lg"
                                aria-label="Dias trabalhados por ciclo"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] font-semibold text-muted-foreground">
                                Folga (dias)
                              </label>
                              <Input
                                type="number"
                                min={1}
                                max={14}
                                value={customOffDays}
                                onChange={(e) => {
                                  const v = Math.min(14, Math.max(1, Number(e.target.value) || 1))
                                  setCustomOffDays(v)
                                  setEscalaTrabalho(`custom_${customWorkDays}x${v}`)
                                }}
                                className="h-8 text-center tabular-nums font-semibold rounded-lg"
                                aria-label="Dias de folga por ciclo"
                              />
                            </div>
                          </div>
                          <p className="text-xs font-semibold text-amber-700">
                            Padrão: {customWorkDays}d de trabalho · {customOffDays}d de folga ·
                            ciclo de {pluralize(customWorkDays + customOffDays, "dia", "dias")}.
                          </p>
                        </div>
                      )}

                      {/* Data de referência do plantão */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-muted/40 rounded-xl border">
                        <div>
                          <label className="text-xs font-semibold text-foreground block">
                            Data de um plantão de referência
                          </label>
                          <span className="text-xs text-muted-foreground font-medium">
                            O sistema calcula a escala contínua automaticamente para todos os meses.
                          </span>
                        </div>
                        <Input
                          type="date"
                          value={anchorShiftDate}
                          onChange={(e) => {
                            // Sem persistir ao digitar: cancelar não pode
                            // alterar preferência nenhuma. O salvar grava.
                            setAnchorShiftDate(e.target.value)
                          }}
                          className="w-auto h-8 text-base sm:text-xs font-semibold tabular-nums bg-card"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* ═══════════════ PASSO 2 · Disciplinas ═══════════════ */}
            {currentStep === 2 && (
              <>
                <div className="text-center space-y-1">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Selecione quais das{" "}
                    <strong className="text-foreground">suas disciplinas</strong> você deseja
                    colocar no seu <strong className="text-foreground">planejamento</strong>.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {selectedDisciplines.length === 0
                      ? "Nenhuma disciplina selecionada ainda — escolha ao menos 1 para continuar."
                      : `${pluralize(selectedDisciplines.length, "disciplina selecionada", "disciplinas selecionadas")}. Você poderá adicionar outras a qualquer momento.`}
                  </p>
                </div>

                <div className="p-3 rounded-xl border border-primary/25 bg-card space-y-2 shadow-2xs">
                  <label className="text-[11px] font-semibold text-primary tracking-wider flex items-center gap-1.5">
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar nova matéria personalizada
                  </label>

                  {/* P1.1: estado discreto de erro (lista local continua válida). */}
                  {disciplinesLoadError && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5">
                      <p className="text-xs text-amber-700 dark:text-amber-300">
                        Não foi possível sincronizar as matérias do banco. A lista local continua disponível.
                      </p>
                      <button
                        type="button"
                        className="inline-flex shrink-0 items-center text-xs font-semibold text-primary hover:underline cursor-pointer max-md:min-h-10 max-md:px-2"
                        onClick={() => {
                          setDisciplinesLoadError(false)
                          getDisciplinesForAutocomplete()
                            .then((res) => {
                              if (res?.error) {
                                setDisciplinesLoadError(true)
                                return
                              }
                              if (res?.allDisciplines && res.allDisciplines.length > 0) {
                                const dbNames = res.allDisciplines.map((d) => d.name)
                                setAllDbDisciplines(Array.from(new Set([...dbNames, ...ALL_DISCIPLINES])))
                                setDisciplinesLoadError(false)
                              }
                            })
                            .catch(() => setDisciplinesLoadError(true))
                        }}
                      >
                        Tentar de novo
                      </button>
                    </div>
                  )}

                  <div className="relative">
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                        <Input
                          id="custom_discipline_step2"
                          placeholder="Digitar nova matéria (ex: Informática, Antropologia)..."
                          value={searchTerm}
                          onChange={(e) => {
                            setSearchTerm(e.target.value)
                            setShowAutocomplete(true)
                          }}
                          onFocus={() => setShowAutocomplete(true)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault()
                              if (searchTerm.trim()) {
                                handleAddCustomDiscipline(searchTerm)
                                setSearchTerm("")
                                setShowAutocomplete(false)
                              }
                            }
                          }}
                          className="text-xs h-9 pl-8 pr-7 bg-background border border-border rounded-xl shadow-2xs"
                          autoComplete="off"
                        />
                        {searchTerm && (
                          <button
                            type="button"
                            onClick={() => {
                              setSearchTerm("")
                              setShowAutocomplete(false)
                            }}
                            className="absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs p-1 max-md:flex max-md:h-10 max-md:w-10 max-md:items-center max-md:justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        className="shrink-0 px-4 gap-1 cursor-pointer"
                        onClick={() => {
                          if (searchTerm.trim()) {
                            handleAddCustomDiscipline(searchTerm)
                            setSearchTerm("")
                            setShowAutocomplete(false)
                          } else {
                            toast.error("Digite o nome da matéria para adicionar.")
                          }
                        }}
                      >
                        + Adicionar
                      </Button>
                    </div>

                    {showAutocomplete && searchTerm.trim().length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1.5 bg-popover border border-border rounded-xl shadow-2xl z-50 overflow-hidden max-h-48 overflow-y-auto divide-y divide-border/30 animate-in fade-in slide-in-from-top-1 duration-150">
                        <div className="type-label px-3 py-1.5 bg-muted/50 border-b border-border flex items-center justify-between">
                          <span>Resultado da busca ({filteredDbDisciplines.length})</span>
                        </div>

                        {filteredDbDisciplines.length === 0 ? (
                          <div className="p-3 text-xs text-muted-foreground text-center">
                            Nenhuma matéria exata no banco. Pressione <strong>+ Adicionar</strong>{" "}
                            para criar &quot;{searchTerm}&quot;!
                          </div>
                        ) : (
                          filteredDbDisciplines.map((item) => {
                            const isAlreadySelected = selectedDisciplines.includes(item)
                            return (
                              <button
                                key={item}
                                type="button"
                                onClick={() => {
                                  handleAddCustomDiscipline(item)
                                  setSearchTerm("")
                                  setShowAutocomplete(false)
                                }}
                                className={`font-semibold w-full px-3 text-left text-xs transition-colors flex items-center justify-between py-2 max-md:min-h-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                  isAlreadySelected
                                    ? "bg-primary/10 text-primary"
                                    : "hover:bg-muted/80 text-foreground"
                                }`}
                              >
                                <span className="truncate" title={item}>
                                  {item}
                                </span>
                                {isAlreadySelected ? (
                                  <span className="text-[11px] font-semibold text-primary bg-primary/15 px-2 py-0.5 rounded-full">
                                    Já Adicionada
                                  </span>
                                ) : (
                                  <span className="text-xs font-semibold text-primary">
                                    + Selecionar
                                  </span>
                                )}
                              </button>
                            )
                          })
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                  {Array.from(new Set([...selectedDisciplines, ...allDbDisciplines])).map(
                    (disc) => {
                      const isSelected = selectedDisciplines.includes(disc)
                      return (
                        <button
                          key={disc}
                          type="button"
                          onClick={() => toggleDisciplineSelection(disc)}
                          aria-pressed={isSelected}
                          className={`font-semibold p-2.5 rounded-lg border text-xs transition-all text-center ${
                            isSelected
                              ? "border-primary bg-primary/30 text-primary shadow-xs"
                              : "border-muted bg-card text-muted-foreground hover:border-primary"
                          }`}
                        >
                          {disc}
                        </button>
                      )
                    },
                  )}
                </div>
              </>
            )}

            {/* ═══════════════ PASSO 3 · Relevância ═══════════════ */}
            {currentStep === 3 && (
              <>
                <p className="text-xs font-semibold text-center text-muted-foreground">
                  Para cada disciplina, selecione a{" "}
                  <strong className="text-foreground">importância</strong> (ou peso) para sua prova
                  e seu <strong className="text-foreground">grau de conhecimento</strong>:
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {selectedDisciplines.map((disc) => {
                    const pct = getDisciplinePercentage(disc)
                    return (
                      <div key={disc} className="rounded-lg border p-2.5 space-y-2 bg-card">
                        <div className="flex items-center justify-between gap-2">
                          <h4
                            className="font-semibold text-xs text-foreground truncate"
                            title={disc}
                          >
                            {disc}
                          </h4>
                          <span className="shrink-0 text-[11px] font-semibold tabular-nums text-primary bg-primary/10 px-1.5 py-0.5 rounded-md">
                            {pct}%
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-xs font-semibold">
                          <div className="space-y-1">
                            <div className="flex justify-between text-muted-foreground">
                              <span>Importância</span>
                              <span className="text-foreground font-semibold tabular-nums">
                                {(importanceMap[disc] ?? 2.5).toLocaleString("pt-BR", {
                                  minimumFractionDigits: 1,
                                  maximumFractionDigits: 1,
                                })}
                              </span>
                            </div>
                            <input
                              type="range"
                              min="1"
                              max="5"
                              step="0.5"
                              value={importanceMap[disc] ?? 2.5}
                              onChange={(e) =>
                                setImportanceMap({
                                  ...importanceMap,
                                  [disc]: parseFloat(e.target.value),
                                })
                              }
                              className="w-full accent-primary max-md:h-10 cursor-pointer"
                              aria-label={`Importância de ${disc}`}
                            />
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between text-muted-foreground">
                              <span>Conhecimento</span>
                              <span className="text-foreground font-semibold tabular-nums">
                                {(knowledgeMap[disc] ?? 2.5).toLocaleString("pt-BR", {
                                  minimumFractionDigits: 1,
                                  maximumFractionDigits: 1,
                                })}
                              </span>
                            </div>
                            <input
                              type="range"
                              min="1"
                              max="5"
                              step="0.5"
                              value={knowledgeMap[disc] ?? 2.5}
                              onChange={(e) =>
                                setKnowledgeMap({
                                  ...knowledgeMap,
                                  [disc]: parseFloat(e.target.value),
                                })
                              }
                              className="w-full accent-primary max-md:h-10 cursor-pointer"
                              aria-label={`Conhecimento de ${disc}`}
                            />
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}

            {/* ═══════════════ PASSO 4 · Horários ═══════════════ */}
            {currentStep === 4 && (
              <>
                {/* Presets de duração */}
                <div>
                  <label className="text-xs font-semibold text-foreground block">
                    Como você prefere estudar?
                  </label>
                  <p className="text-xs text-muted-foreground font-medium mt-0.5">
                    Escolha um estilo de sessão — você pode ajustar os valores depois.
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2.5">
                    {[
                      { id: "curtas" as const, label: "Sessões curtas", range: "30–60 min" },
                      { id: "equilibradas" as const, label: "Equilibradas", range: "45–90 min" },
                      { id: "longas" as const, label: "Longas", range: "60–120 min" },
                      {
                        id: "personalizado" as const,
                        label: "Personalizado",
                        range: "você escolhe",
                      },
                    ].map((preset) => {
                      const selected = sessionStyle === preset.id
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSelectPreset(preset.id)}
                          aria-pressed={selected}
                          className={cn(
                            "rounded-lg border-2 p-2.5 text-center transition-all cursor-pointer",
                            selected
                              ? presetColors[preset.id]
                              : "border-muted bg-card text-muted-foreground hover:border-primary/50",
                          )}
                        >
                          <div className="text-xs font-semibold">{preset.label}</div>
                          <div className="text-[11px] tabular-nums font-semibold mt-0.5 opacity-80">
                            {preset.range}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Duração mínima e máxima + Previsão/Resumo em duas colunas no desktop */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div className="rounded-xl border bg-card p-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-foreground block">
                        Duração de cada sessão
                      </label>
                      <Clock className="w-4 h-4 text-primary" />
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 space-y-1">
                        <label className="text-[11px] font-semibold text-muted-foreground">
                          Duração mínima
                        </label>
                        <Select
                          value={String(minMinutes)}
                          onValueChange={(v) => {
                            setMinMinutes(parseInt(v, 10))
                            setSessionStyle("personalizado")
                          }}
                        >
                          <SelectTrigger
                            className="h-10 rounded-xl font-semibold text-xs bg-card border-border"
                            aria-label="Duração mínima"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DURATION_OPTIONS.map((o) => (
                              <SelectItem key={o} value={String(o)} className="font-semibold text-xs">
                                {formatMinutesLabel(o)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <span className="text-muted-foreground font-semibold text-sm mt-6">—</span>

                      <div className="flex-1 space-y-1">
                        <label className="text-[11px] font-semibold text-muted-foreground">
                          Duração máxima
                        </label>
                        <Select
                          value={String(maxMinutes)}
                          onValueChange={(v) => {
                            setMaxMinutes(parseInt(v, 10))
                            setSessionStyle("personalizado")
                          }}
                        >
                          <SelectTrigger
                            className="h-10 rounded-xl font-semibold text-xs bg-card border-border"
                            aria-label="Duração máxima"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DURATION_OPTIONS.map((o) => (
                              <SelectItem key={o} value={String(o)} className="font-semibold text-xs">
                                {formatMinutesLabel(o)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {durationInvalid && (
                      <p className="text-xs font-semibold text-rose-600 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />A duração mínima não pode ser maior
                        que a máxima.
                      </p>
                    )}
                    {!durationInvalid && sessionStyle === "personalizado" && (
                      <p className="text-xs font-semibold text-muted-foreground">
                        Sessões de {formatMinutesLabel(minMinutes)} a{" "}
                        {formatMinutesLabel(maxMinutes)}.
                      </p>
                    )}
                    {/* G2.1 (Opção A): o ritmo escolhido molda o tamanho dos
                        blocos gerados (fatiamento 30–60/45–90/60–120 ou
                        personalizado). Dias/escala continuam definindo
                        disponibilidade, não tamanho de bloco. */}
                    <p className="text-xs text-muted-foreground">
                      O ritmo escolhido define o tamanho dos blocos do cronograma gerado.
                    </p>
                  </div>

                  {/* Previsão da semana */}
                  <div className="rounded-xl border bg-card p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="type-label">
                        O Nomeia distribuirá aproximadamente
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {preview.map((p) => (
                        <div
                          key={p.label}
                          className={cn(
                            "rounded-lg px-2.5 py-1.5 text-center",
                            p.available ? "bg-primary/8" : "bg-muted/40",
                          )}
                        >
                          <div className="type-label">
                            {p.label}
                          </div>
                          <div
                            className={cn(
                              "text-sm font-semibold tabular-nums",
                              p.available ? "text-primary" : "text-muted-foreground/50",
                            )}
                          >
                            {p.hours > 0 ? `${p.hours}h` : "—"}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs font-semibold text-muted-foreground border-t pt-2">
                      {scalePhrase}
                    </p>
                  </div>
                </div>

                {/* Resumo */}
                <div className="space-y-2.5 rounded-lg border border-primary/25 bg-card p-4">
                  <span className="text-xs font-semibold text-primary">
                    Seu planejamento
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-4 gap-y-1.5 text-xs">
                    <div className="flex items-center justify-between sm:flex-col sm:items-start sm:justify-start gap-0.5">
                      <span className="text-muted-foreground font-medium">Carga</span>
                      <span className="font-semibold tabular-nums">{weeklyHoursNum}h / semana</span>
                    </div>
                    <div className="flex items-center justify-between sm:flex-col sm:items-start sm:justify-start gap-0.5">
                      <span className="text-muted-foreground font-medium">Escala</span>
                      <span className="font-semibold">{escalaLabel}</span>
                    </div>
                    <div className="flex items-center justify-between sm:flex-col sm:items-start sm:justify-start gap-0.5">
                      <span className="text-muted-foreground font-medium">Dias disponíveis</span>
                      <span className="font-semibold tabular-nums">{daysPerWeek}</span>
                    </div>
                    <div className="flex items-center justify-between sm:flex-col sm:items-start sm:justify-start gap-0.5">
                      <span className="text-muted-foreground font-medium">Disciplinas</span>
                      <span className="font-semibold tabular-nums">{selectedDisciplines.length}</span>
                    </div>
                    <div className="col-span-2 flex items-center justify-between gap-0.5 sm:col-span-1 sm:flex-col sm:items-start sm:justify-start">
                      <span className="text-muted-foreground font-medium">Sessões</span>
                      <span className="font-semibold">
                        {formatMinutesLabel(minMinutes)} – {formatMinutesLabel(maxMinutes)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 border-t border-primary/15 pt-2">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Configuração válida
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* P1.6.1: erro de salvamento persistente e acionável (não só toast).
            Mostra a causa real (ex. sem concurso ativo/disciplinas) e permite
            tentar de novo após corrigir o pré-requisito. */}
        {saveError && (
          <div className="mx-4 sm:mx-6 mb-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
              Não foi possível gerar o planejamento. {saveError} Selecione um concurso
              ativo e tenha disciplinas cadastradas para continuar.
            </p>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSave()}
              className="inline-flex shrink-0 items-center text-xs font-semibold text-primary hover:underline cursor-pointer disabled:opacity-50 max-md:min-h-10 max-md:px-2"
            >
              {isSaving ? "Salvando…" : "Tentar novamente"}
            </button>
          </div>
        )}
        {/* ─────────────── FOOTER (sempre visível) ─────────────── */}
        <div className="shrink-0 px-4 sm:px-6 py-3 border-t bg-card flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-3 sticky bottom-0">          {currentStep > 1 ? (
            <Button
              variant="outline"
              onClick={handlePrevStep}
              disabled={isSaving}
              className="border-primary text-primary font-semibold text-xs px-4 h-9 cursor-pointer w-full sm:w-auto"
            >
              Voltar
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={isSaving}
              className="font-semibold text-xs px-4 h-9 cursor-pointer w-full sm:w-auto"
            >
              Cancelar
            </Button>
          )}

          <Button
            onClick={() => void handleNextStep()}
            disabled={!canProceed || isSaving}
            className="cursor-pointer w-full sm:w-auto whitespace-normal"
          >
            {nextStepLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
