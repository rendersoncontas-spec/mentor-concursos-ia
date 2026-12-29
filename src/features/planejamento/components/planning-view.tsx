"use client"

import { useEffect, useId, useState } from "react"

import dynamic from "next/dynamic"
import { useRouter } from "next/navigation" 

import {
  CalendarDays,
  Check,
  CheckSquare,
  Clock,
  PlayCircle,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Square,
} from "lucide-react"
import { Calendar, Target } from "lucide-react"
import { toast } from "sonner"

import { deactivateStudyPlanAction } from "@/application/study-plan/generate-study-plan.action"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { type CycleOverviewData } from "@/domain/study-plan/study-plan.types"

import { DailyPlanningView } from "./daily-planning-view"
import { PlanningGoalsProgressCard } from "./planning-goals-progress-card" 
import { StudyCalendarView } from "./study-calendar-view"
import { WeeklyPlanningView } from "./weekly-planning-view"
import { LEGACY_PLAN_NOTE } from "@/features/planejamento/lib/fase3a-numeros-honestos"
import { usePlanningActionsRef } from "@/features/planejamento/planning-actions"
import { isUuid } from "@/domain/study-session/study-input"
import { handleTabListKeyDown } from "@/lib/a11y/tab-keyboard"

// Modais grandes fora do bundle inicial da rota (28/12/2026): chunk sob
// demanda, montados no primeiro clique e pré-carregados no hover/foco/
// toque do botão que abre (mesmo padrão de Simulados/Edital).
const loadPlanningWizardModal = () =>
  import("./planning-wizard-modal").then((mod) => mod.PlanningWizardModal)
const PlanningWizardModal = dynamic(loadPlanningWizardModal, { ssr: false })
const loadStudyRegisterModal = () =>
  import("@/features/study-session/components/study-register-modal").then(
    (mod) => mod.StudyRegisterModal,
  )
const StudyRegisterModal = dynamic(loadStudyRegisterModal, { ssr: false })

export interface StudyCycleBlock {
  id: string
  disciplineName: string
  disciplineId: string
  durationMinutes: number
  studiedMinutes: number
  color: string
  completed: boolean
  priorityScore?: number
}

interface PlanningViewProps {
  initialData?: CycleOverviewData | null
  /** P0-1: "Criar plano" (Planos) chega com ?criar=1 e abre o assistente de
   * criação mesmo já existindo um plano — antes só caía no plano antigo. */
  initialOpenCreate?: boolean
}

export function PlanningView({ initialData, initialOpenCreate = false }: PlanningViewProps) {
  const router = useRouter()
  const planningRef = usePlanningActionsRef()
  const [hasPlanning, setHasPlanning] = useState(() =>
    Boolean(initialData && initialData.blocks && initialData.blocks.length > 0),
  )
  const [isRemovingPlan, setIsRemovingPlan] = useState(false)
  const [planningType, setPlanningType] = useState<
    "ciclo" | "diario" | "semanal" | "mensal" | "metas"
  >("ciclo")
  const [isManualCreation, setIsManualCreation] = useState(false)
  // G2.23: ids das abas de visão e do painel (padrão APG).
  const viewsId = useId()
  const tabId = (type: string) => `${viewsId}-aba-${type}`
  const viewPanelId = `${viewsId}-painel`

  // P1.1 (auditoria itens 8): este componente NÃO busca ReplanInfo — recebe
  // initialData via prop do servidor. Os `return []`/`[]` abaixo são vazio REAL
  // (usuário sem plano), não erro mascarado. Erros de ReplanInfo são tratados
  // nas subviews (weekly/daily/calendar) com REPLAN_UNAVAILABLE_MESSAGE.
  const [blocks, setBlocks] = useState<StudyCycleBlock[]>(() => {
    if (initialData?.blocks && initialData.blocks.length > 0) {
      return initialData.blocks.map((b) => ({
        id: b.id,
        disciplineName: b.disciplineName,
        disciplineId: b.disciplineId,
        durationMinutes: b.durationMinutes,
        studiedMinutes: (initialData?.history || []).reduce(
          (sum, h) => sum + (h.disciplineId === b.disciplineId ? h.minutes : 0),
          0,
        ),
        color: b.color || "#2563EB",
        completed: false, // Always start as pending, completed is calculated per-day by the view
        priorityScore: b.priorityScore ?? 3,
      }))
    }
    return []
  })
  const [showCompletedOnly, setShowCompletedOnly] = useState(false)
  const [activeBlockId, setActiveBlockId] = useState<string | null>(() => blocks[0]?.id ?? null)

  // Sync state with server-side props
  // P1.6: a aba "ciclo" (default) não monta weekly/daily/calendar — sem este
  // sync, o down-sync do banco nunca rodaria aqui. Fonte oficial = banco.
  useEffect(() => {
    void planningRef.current.syncPlanningPreferencesFromServer()
  }, [planningRef])
  useEffect(() => {
    const timer = setTimeout(() => {
      if (initialData?.blocks && initialData.blocks.length > 0) {
        const historyData = initialData.history || []
        const nextBlocks = initialData.blocks.map((b) => ({
          id: b.id,
          disciplineName: b.disciplineName,
          disciplineId: b.disciplineId,
          durationMinutes: b.durationMinutes,
          studiedMinutes: historyData.reduce(
            (sum, h) => sum + (h.disciplineId === b.disciplineId ? h.minutes : 0),
            0,
          ),
          color: b.color || "#2563EB",
          completed: false,
          priorityScore: b.priorityScore ?? 3,
        }))
        setHasPlanning(true)
        setBlocks(nextBlocks)
        setActiveBlockId(nextBlocks[0]?.id ?? null)
      } else {
        setHasPlanning(false)
        setBlocks([])
        setActiveBlockId(null)
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [initialData])

  // Modais
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false)
  const [registerModalMounted, setRegisterModalMounted] = useState(false)
  const [isWizardModalOpen, setIsWizardModalOpen] = useState(initialOpenCreate)
  // ?criar=1 já nasce aberto: monta de imediato; senão, só no 1º clique.
  const [wizardModalMounted, setWizardModalMounted] = useState(initialOpenCreate)
  const [wizardTitle, setWizardTitle] = useState("Criar planejamento")
  const [wizardMode, setWizardMode] = useState<"create" | "edit">(
    initialOpenCreate ? "create" : "edit",
  )

  const openCreateWizard = () => {
    setWizardTitle("Criar planejamento")
    setWizardMode("create")
    setWizardModalMounted(true)
    setIsWizardModalOpen(true)
  }

  const openEditWizard = () => {
    // P3 item 17: o botão chama "Replanejar" — o modal abre com o mesmo
    // nome, não "Editar planejamento".
    setWizardTitle("Replanejar")
    setWizardMode("edit")
    setWizardModalMounted(true)
    setIsWizardModalOpen(true)
  }

  const openRegisterModal = () => {
    setRegisterModalMounted(true)
    setIsRegisterModalOpen(true)
  }


  // Cálculo de estatísticas do ciclo rotativo
  const totalMinutes = blocks.reduce((acc, b) => acc + b.durationMinutes, 0)
  const totalStudiedAllTime = blocks.reduce(
    (acc, b) => acc + b.studiedMinutes,
    0,
  )

  // Quantidade de ciclos completos realizados
  const completedCyclesCount =
    totalMinutes > 0 ? Math.floor(totalStudiedAllTime / totalMinutes) : 0

  // Minutos estudados na rodada atual do ciclo rotativo
  const currentRoundStudiedMinutes =
    totalMinutes > 0 ? totalStudiedAllTime % totalMinutes : totalStudiedAllTime

  // Porcentagem de progresso da rodada atual do ciclo (0% a 100%)
  const progressPercentage =
    totalMinutes > 0
      ? Math.min(100, Math.round((currentRoundStudiedMinutes / totalMinutes) * 100))
      : 0

  const formatHoursMinutes = (min: number) => {
    const h = Math.floor(min / 60)
    const m = min % 60
    if (h === 0) return `${m} min`
    if (m === 0) return `${h}h00min`
    return `${h}h${m < 10 ? "0" : ""}${m}min`
  }

  // G1.14 — rascunho LOCAL: zera só o estado em tela (study_history
  // intacto). O toast anterior afirmava persistência ("Ciclo recomeçado do
  // zero!") e evaporava no refresh.
  const handleResetCycle = () => {
    setBlocks(blocks.map((b) => ({ ...b, studiedMinutes: 0, completed: false })))
    toast.info("Visualização zerada localmente. O histórico real não foi alterado.")
  }

  const handleRemovePlan = async () => {
    // Fase 6 (auditoria de Loading/UX): esta ação desativa todo o
    // planejamento do usuário, mas não tinha confirmação nem proteção contra
    // duplo clique — diferente de outras ações destrutivas do projeto
    // (ex.: excluir sessão em history-view.tsx), que já pedem confirmação.
    if (isRemovingPlan) return
    const confirmed = window.confirm(
      "Remover o planejamento atual?\nVocê pode criar um novo planejamento depois, mas o atual será desativado.",
    )
    if (!confirmed) return
    setIsRemovingPlan(true)
    try {
      const res = await deactivateStudyPlanAction()
      if (res.success) {
        setHasPlanning(false)
        setBlocks([])
        toast.success("Planejamento desativado com sucesso!")
        router.refresh()
      } else {
        toast.error(res.error || "Erro ao remover planejamento.")
      }
    } catch {
      toast.error("Erro de conexão ao desativar o planejamento.")
    } finally {
      setIsRemovingPlan(false)
    }
  }

  // G1.16: sem toast prematuro — a navegação para a sessão é o feedback;
  // afirmar "iniciando" antes do push mente se a navegação falhar.
  // G2.3: linhas manuais têm id sintético (`cb-xxx`, sem entidade no
  // banco): com disciplina válida, abre estudo livre honesto (FREE, sem
  // vínculo falso de plan item); sem disciplina, a página redireciona ao
  // planejamento em vez da tela vazia silenciosa.
  const handleStartStudy = (block: StudyCycleBlock) => {
    const targetDuration =
      block.durationMinutes > 0
        ? Math.max(1, block.durationMinutes - block.studiedMinutes)
        : block.durationMinutes
    if (!isUuid(block.id)) {
      if (isUuid(block.disciplineId)) {
        router.push(`/dashboard/study-session?disciplineId=${block.disciplineId}&duration=${targetDuration}`)
      } else {
        router.push(`/dashboard/study-session?planId=${block.id}&duration=${targetDuration}`)
      }
      return
    }
    router.push(`/dashboard/study-session?planId=${block.id}&duration=${targetDuration}`)
  }

  const handleAddDisciplineRow = () => {
    const newBlock: StudyCycleBlock = {
      id: `cb-${Math.random().toString(36).substring(2, 9)}`,
      disciplineName: "Selecione...",
      disciplineId: "",
      durationMinutes: 60,
      studiedMinutes: 0,
      color: "#2563EB",
      completed: false,
    }
    setBlocks([...blocks, newBlock])
    toast.success("Nova linha adicionada ao planejamento!")
  }

  // G1.14 — rascunho LOCAL (modo manual): não há persistência de blocos
  // no servidor neste fluxo; o toast anterior afirmava "salvo com sucesso"
  // e evaporava no refresh. Para persistir de verdade, use o assistente
  // (wizard) que gera o plano via RPC atômica.
  const handleSaveChanges = () => {
    if (blocks.length === 0) {
      toast.error("Adicione ao menos uma disciplina antes de salvar.")
      return
    }
    setIsManualCreation(false)
    setHasPlanning(true)
    toast.info("Rascunho local atualizado. Para salvar no servidor, gere o plano pelo assistente.")
  }

  const visibleBlocks = showCompletedOnly ? blocks.filter((b) => b.completed) : blocks

  // Donut Segments SVG (puro, sem mutações)
  const donutSegments = blocks.map((block, idx) => {
    const previousMinutes = blocks.slice(0, idx).reduce((acc, b) => acc + b.durationMinutes, 0)
    const startAngle = (previousMinutes / (totalMinutes || 1)) * 360
    const portion = block.durationMinutes / (totalMinutes || 1)
    const angle = portion * 360

    const radius = 80
    const center = 100
    const x1 = (center + radius * Math.cos((Math.PI * (startAngle - 90)) / 180)).toFixed(4)
    const y1 = (center + radius * Math.sin((Math.PI * (startAngle - 90)) / 180)).toFixed(4)
    const x2 = (center + radius * Math.cos((Math.PI * (startAngle + angle - 90)) / 180)).toFixed(4)
    const y2 = (center + radius * Math.sin((Math.PI * (startAngle + angle - 90)) / 180)).toFixed(4)
    const largeArc = angle > 180 ? 1 : 0

    return {
      id: block.id,
      name: block.disciplineName,
      color: block.color,
      path: `M ${center} ${center} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`,
    }
  })

  // VISTA 1: SEM PLANEJAMENTO
  if (!hasPlanning && !isManualCreation) {
    return (
      <div className="space-y-4">
        {/* Redesign 2.0: antes havia dois "cards de escolha" ("Nomeia
            Inteligente" / "Criar manualmente") que abriam exatamente o mesmo
            assistente. Agora é um estado vazio com uma única ação. */}
        <div className="rounded-lg border border-border bg-card">
          <EmptyState
            icon={Calendar}
            title="Nenhum planejamento criado"
            description="O assistente monta a distribuição semanal a partir do seu perfil, escala de trabalho e carga horária. Leva cerca de 2 minutos, e tudo pode ser ajustado depois."
            action={
              <Button
                onClick={openCreateWizard}
                onMouseEnter={() => void loadPlanningWizardModal()}
                onFocus={() => void loadPlanningWizardModal()}
                onTouchStart={() => void loadPlanningWizardModal()}
              >
                Criar planejamento
              </Button>
            }
          />
        </div>

        {/* Modal Assistente 4 Passos Criar Planejamento */}
        {(isWizardModalOpen || wizardModalMounted) && (
          <PlanningWizardModal
            open={isWizardModalOpen}
            onOpenChange={setIsWizardModalOpen}
            mode="create"
            modalTitle={wizardTitle}
            onComplete={() => {
              setHasPlanning(true)
              router.refresh()
            }}
          />
        )}
      </div>
    )
  }

  // VISTA 2.B: CICLO DE ESTUDOS (Modo Criar Manual / Populado)
  return (
    <div className="space-y-5">
      {/* Top Header Actions */}
      {/* Redesign 2.0: o título da página já está no cabeçalho fixo
          (app/(protected)/planejamento/page.tsx); aqui fica só a barra de
          visões + ações, sem um segundo H1. */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 border-b border-border pb-3">
        {/* G2.23: padrão APG com ATIVAÇÃO MANUAL — as setas só movem o foco e
            Enter/Espaço (ou clique) troca a visão: cada visão (Dia, Semana,
            Mês, Metas) busca dados ao abrir, então ativar a cada seta
            dispararia leituras em sequência. */}
        <div
          role="tablist"
          aria-label="Visões do planejamento"
          className="flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-md bg-muted p-0.5"
          onKeyDown={(event) => handleTabListKeyDown(event, { activation: "manual" })}
        >
        <button
          onClick={() => setPlanningType("ciclo")}
          role="tab"
          id={tabId("ciclo")}
          aria-selected={planningType === "ciclo"}
          aria-controls={viewPanelId}
          tabIndex={planningType === "ciclo" ? 0 : -1}
          type="button"
          className={`flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-10 rounded-[5px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            planningType === "ciclo"
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <RotateCcw aria-hidden className="w-3.5 h-3.5" />
          Ciclo
        </button>

        <button
          onClick={() => setPlanningType("diario")}
          role="tab"
          id={tabId("diario")}
          aria-selected={planningType === "diario"}
          aria-controls={viewPanelId}
          tabIndex={planningType === "diario" ? 0 : -1}
          type="button"
          className={`flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-10 rounded-[5px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            planningType === "diario"
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Clock aria-hidden className="w-3.5 h-3.5" />
          Dia
        </button>

        <button
          onClick={() => setPlanningType("semanal")}
          role="tab"
          id={tabId("semanal")}
          aria-selected={planningType === "semanal"}
          aria-controls={viewPanelId}
          tabIndex={planningType === "semanal" ? 0 : -1}
          type="button"
          className={`flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-10 rounded-[5px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            planningType === "semanal"
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <CalendarDays aria-hidden className="w-3.5 h-3.5" />
          Semana
        </button>

        <button
          onClick={() => setPlanningType("mensal")}
          role="tab"
          id={tabId("mensal")}
          aria-selected={planningType === "mensal"}
          aria-controls={viewPanelId}
          tabIndex={planningType === "mensal" ? 0 : -1}
          type="button"
          className={`flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-10 rounded-[5px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            planningType === "mensal"
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Calendar aria-hidden className="w-3.5 h-3.5" />
          Mês
        </button>

        <button
          onClick={() => setPlanningType("metas")}
          role="tab"
          id={tabId("metas")}
          aria-selected={planningType === "metas"}
          aria-controls={viewPanelId}
          tabIndex={planningType === "metas" ? 0 : -1}
          type="button"
          className={`flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-10 rounded-[5px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            planningType === "metas"
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Target aria-hidden className="w-3.5 h-3.5" />
          Metas e horas
        </button>
              </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isManualCreation || blocks.length === 0 ? (
            <Button
              onClick={handleSaveChanges}
            >
              Salvar planejamento
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                onClick={handleRemovePlan}
                disabled={isRemovingPlan}
                className="mr-1 text-destructive hover:text-destructive hover:bg-destructive/10"
              >
                {isRemovingPlan ? "Removendo..." : "Remover"}
              </Button>

              <Button
                variant="outline"
                onClick={handleResetCycle}
              >
                Recomeçar ciclo
              </Button>

              <Button
                onClick={openEditWizard}
                onMouseEnter={() => void loadPlanningWizardModal()}
                onFocus={() => void loadPlanningWizardModal()}
                onTouchStart={() => void loadPlanningWizardModal()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Replanejar
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Fase 3a item 4: legado vale no escopo (P0), mas rotulado — nunca
          apresentado como plano do concurso atual. */}
      {initialData?.isLegacyPlan && (
        <p role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-300">
          {LEGACY_PLAN_NOTE}
        </p>
      )}

      {/* Render selected view — G2.23: painel das abas acima. */}
      <div role="tabpanel" id={viewPanelId} aria-labelledby={tabId(planningType)}>
      {planningType === "diario" && (
        <DailyPlanningView
          blocks={blocks}
          history={initialData?.history || []}
          isLegacyPlan={initialData?.isLegacyPlan === true}
          onSwitchToCiclo={() => setPlanningType("ciclo")}
          onReplan={openEditWizard}
        />
      )}

      {planningType === "semanal" && (
        <WeeklyPlanningView
          blocks={blocks}
          history={initialData?.history || []}
          onReplan={openEditWizard}
          onRemove={handleRemovePlan}
        />
      )}

      {planningType === "mensal" && <StudyCalendarView blocks={blocks} onReplan={openEditWizard} />}

      {planningType === "metas" && (
        <PlanningGoalsProgressCard
          blocks={blocks}
          onStartSession={(id) => {
            setActiveBlockId(id)
            openRegisterModal()
          }}
        />
      )}

      {planningType === "ciclo" && (
        <div className="space-y-5">
          {/* Top Metrics Cards: Ciclos Completos + Progresso */}
          <div className="grid grid-cols-1 sm:grid-cols-[180px_minmax(0,1fr)] border-y border-border sm:divide-x divide-border">
            <div className="px-4 py-3">
              <span className="text-xs text-muted-foreground">
                Ciclos completos
              </span>
              <p className="text-lg font-semibold text-foreground tabular-nums mt-0.5">
                {completedCyclesCount}
              </p>
            </div>

            <div className="px-4 py-3 flex flex-col justify-center space-y-2 border-t sm:border-t-0 border-border">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  Progresso da rodada {completedCyclesCount + 1}
                </span>
                <span className="text-xs font-medium text-foreground tabular-nums">
                  {formatHoursMinutes(currentRoundStudiedMinutes)} / {formatHoursMinutes(totalMinutes)} ({progressPercentage}%)
                </span>
              </div>

              <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-500"
                  style={{ width: `${progressPercentage}%` }}
                />
              </div>
            </div>
          </div>

          {/* Layout de Duas Colunas: Sequência dos Estudos (Esq) + Donut (Dir) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="flex h-full flex-col rounded-lg border border-border bg-card p-4 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
                <h2 className="text-[13px] font-semibold text-foreground">
                  Sequência dos estudos
                </h2>

                <button
                  onClick={() => setShowCompletedOnly(!showCompletedOnly)}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground font-semibold transition-colors max-md:min-h-10 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-pressed={showCompletedOnly}
                >
                  {showCompletedOnly ? (
                    <CheckSquare className="h-4 w-4 text-primary" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                  <span>Ver finalizados</span>
                </button>
              </div>

              {(() => {
                if (blocks.length === 0) {
                  return (
                    <div className="py-8 flex flex-col items-center justify-center text-center space-y-4">
                      <p className="text-sm text-muted-foreground">
                        Nenhuma disciplina neste planejamento.
                      </p>
                      <Button
                        onClick={handleAddDisciplineRow}
                        size="sm"
                      >
                        Adicionar matéria
                      </Button>
                    </div>
                  )
                }

                return (
                  /* VISTA DE LEITURA (Modo Padrão) */
                  <div className="flex-1 divide-y divide-border pr-1 sm:max-h-[420px] sm:overflow-y-auto">
                    {visibleBlocks.map((block) => {
                      const isSelected = activeBlockId === block.id
                      const blockCycleTarget = block.durationMinutes
                      const blockRoundStudied = Math.max(
                        0,
                        block.studiedMinutes - completedCyclesCount * blockCycleTarget,
                      )
                      const progressPct =
                        blockCycleTarget > 0
                          ? (blockRoundStudied / blockCycleTarget) * 100
                          : 0
                      const isCompleted = progressPct >= 100
                      const remaining = blockCycleTarget - blockRoundStudied
                      const isOver = remaining < 0
                      const remainingStatus = (() => {
                        if (isOver) {
                          return (
                            <span className="text-foreground">
                              Extra: {formatHoursMinutes(Math.abs(remaining))}
                            </span>
                          )
                        }
                        if (remaining === 0) {
                          return (
                            <span className="text-success inline-flex items-center gap-1">
                              <Check className="h-3.5 w-3.5" /> Concluído nesta rodada
                            </span>
                          )
                        }
                        return (
                          <span className="text-muted-foreground">
                            Falta: {formatHoursMinutes(remaining)}
                          </span>
                        )
                      })()

                      return (
                        <div
                          key={block.id}
                          onMouseEnter={() => setActiveBlockId(block.id)}
                          className={`border-l-2 transition-colors ${
                            isSelected
                              ? "bg-primary/[0.04] border-l-primary"
                              : "border-l-transparent hover:bg-muted/30"
                          }`}
                        >
                          <div className="px-3 py-3 space-y-2">
                            <div className="flex items-start justify-between gap-4">
                              <div className="space-y-1">
                                <h4
                                  className="truncate font-semibold text-sm text-foreground"
                                  title={block.disciplineName}
                                >
                                  {block.disciplineName}
                                </h4>
                                <div className="flex items-center gap-2 text-xs tabular-nums">
                                  {remainingStatus}
                                  <span className="text-muted-foreground">
                                    · Meta: {formatHoursMinutes(block.durationMinutes)}
                                  </span>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span
                                  className={`text-[13px] font-medium tabular-nums ${isCompleted ? "text-success" : "text-foreground"}`}
                                >
                                  {Math.min(100, progressPct).toFixed(1).replace(".", ",")}%
                                </span>
                              </div>
                            </div>

                            <div className="w-full bg-muted rounded-full h-1 overflow-hidden relative">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${isCompleted ? "bg-success" : "bg-primary"}`}
                                style={{
                                  width: `${Math.min(progressPct, 100)}%`,
                                  backgroundColor: isCompleted ? undefined : block.color,
                                }}
                              />
                            </div>
                          </div>

                          <div
                            className={`items-center gap-4 px-3 pb-3 text-xs text-muted-foreground ${
                              isSelected ? "flex" : "flex lg:hidden"
                            }`}
                          >
                            <button
                                onClick={() => handleStartStudy(block)}
                                className="flex items-center gap-1 font-medium text-foreground hover:text-primary transition-colors max-md:min-h-10 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <PlayCircle className="h-3.5 w-3.5 text-primary" />
                                <span>Iniciar estudo</span>
                              </button>

                              <button
                                onClick={openRegisterModal}
                                onMouseEnter={() => void loadStudyRegisterModal()}
                                onFocus={() => void loadStudyRegisterModal()}
                                onTouchStart={() => void loadStudyRegisterModal()}
                                className="flex items-center gap-1 font-medium text-foreground hover:text-primary transition-colors max-md:min-h-10 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <PlusCircle className="h-3.5 w-3.5 text-primary" />
                                <span>Registrar manualmente</span>
                              </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              })()}

            </div>

            {/* Coluna Direita: CICLO */}
            <div className="flex h-full flex-col items-center rounded-lg border border-border bg-card p-4 text-center">
              <span className="mb-4 block w-full border-b border-border pb-2.5 text-left text-[13px] font-semibold text-foreground">
                Distribuição do ciclo
              </span>

              {blocks.length === 0 ? (
                <div className="my-auto py-8 text-muted-foreground text-xs font-semibold">
                  Nenhuma disciplina no ciclo
                </div>
              ) : (
                <>
                  <div className="relative h-56 w-56 max-w-full sm:h-64 sm:w-64 flex items-center justify-center my-auto" aria-hidden="true">
                    <svg viewBox="0 0 200 200" className="w-full h-full transform -rotate-90">
                      {donutSegments.map((seg) => (
                        <path
                          key={seg.id}
                          d={seg.path}
                          fill={seg.color}
                          className="transition-all duration-300 hover:opacity-80"
                        />
                      ))}
                      <circle cx="100" cy="100" r="60" className="fill-card" />
                    </svg>

                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-2xl font-semibold text-foreground tracking-tight">
                        {formatHoursMinutes(totalMinutes)}
                      </span>
                    </div>
                  </div>

                  <ul className="mt-auto w-full space-y-1.5 pt-4 text-left">
                    {blocks.map((b) => (
                      <li key={b.id} className="flex items-center gap-2 text-xs">
                        <span
                          aria-hidden
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: b.color }}
                        />
                        <span
                          className="min-w-0 flex-1 truncate text-foreground"
                          title={b.disciplineName}
                        >
                          {b.disciplineName}
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {formatHoursMinutes(b.durationMinutes)} ·{" "}
                          {Math.round((b.durationMinutes / (totalMinutes || 1)) * 100)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>

        </div>
      )}
      </div>

      {/* Modal Registrar Estudo Manual */}
      {(isRegisterModalOpen || registerModalMounted) && (
        <StudyRegisterModal open={isRegisterModalOpen} onOpenChange={setIsRegisterModalOpen} />
      )}

      {/* Modal Assistente 4 Passos Editar Planejamento */}
      {(isWizardModalOpen || wizardModalMounted) && (
        <PlanningWizardModal
          open={isWizardModalOpen}
          onOpenChange={setIsWizardModalOpen}
          mode={wizardMode}
          modalTitle={wizardTitle}
          initialBlocks={wizardMode === "edit" ? blocks : undefined}
          onComplete={() => {
            setHasPlanning(true)
            setIsManualCreation(false)
            router.refresh()
          }}
        />
      )}
    </div>
  )
}
