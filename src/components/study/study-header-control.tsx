"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import {
  Loader2,
  Pause,
  Play,
  RefreshCcw,
  Save,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { DisciplinePopover } from "@/features/study-session/components/discipline-popover"
import { useGlobalStudy } from "@/features/study-session/components/study-provider"
import { useActiveCycleTarget } from "@/features/study-cycle/hooks/use-active-cycle-target"
import {
  HEADER_LOAD_ERROR_REASON,
  HEADER_NO_STEP_REASON,
  HEADER_NO_TARGET_REASON,
  clearHeaderSelectionOnTargetChange,
  headerTargetSignature,
  resolveHeaderStudyStart,
  syncHeaderSelectionWithSession,
} from "@/features/study-cycle/lib/header-cycle-target"
import { formatTimerClock } from "@/lib/format-duration"
import { cn } from "@/lib/utils"

import { timerDisplaySeconds } from "@/features/study-session/lib/pomodoro"

export function StudyHeaderControl() {
  const {
    session,
    startSession,
    pauseSession,
    resumeSession,
    resetSession,
    restoreSession,
    isCentralOpen,
  } = useGlobalStudy()
  const router = useRouter()
  const {
    target: cycleTarget,
    planTarget,
    hasPlanOrCycle,
    loading: targetsLoading,
    error: targetsError,
    refresh: refreshTargets,
  } = useActiveCycleTarget()

  // Fase 4C: "mounted" via useSyncExternalStore (false no servidor,
  // true no cliente) — sem setState em efeito.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  // Seleção manual como objeto único: os ajustes derivados abaixo
  // (sessão ativa / troca de alvo) trocam id+nome atomicamente.
  const [selection, setSelection] = useState<{ id: string | null; name: string }>({
    id: null,
    name: "",
  })
  const selectedId = selection.id
  const selectedName = selection.name
  const setSelectedId = useCallback((id: string | null) => {
    setSelection((prev) => (prev.id === id ? prev : { ...prev, id }))
  }, [])
  const setSelectedName = useCallback((name: string) => {
    setSelection((prev) => (prev.name === name ? prev : { ...prev, name }))
  }, [])
  const [isStarting, setIsStarting] = useState(false)
  // Relógio externo em estado (padrão React para a regra de pureza): o
  // render nunca chama Date.now(); o tick abaixo atualiza este valor.
  const [nowMs, setNowMs] = useState(() => Date.now())

  const isActive = session?.isActive ?? false
  const isMinimized = session?.isMinimized ?? false
  const phase = session?.phase ?? "IDLE"
  const isStudying = phase === "STUDYING"
  const isPaused = phase === "PAUSED"

  // Tick de 1s só com sessão ativa: mantém a regressiva do bloco
  // (foco/descanso) e o tempo livre andando sem reler o relógio no
  // render. O timeout sincroniza ao ativar/restaurar a sessão, para o
  // primeiro segundo não usar um `nowMs` velho de antes da sessão.
  useEffect(() => {
    if (!isActive) return
    const timeout = setTimeout(() => setNowMs(Date.now()), 0)
    const interval = setInterval(() => setNowMs(Date.now()), 1000)
    return () => {
      clearTimeout(timeout)
      clearInterval(interval)
    }
  }, [isActive])

  // A2 frente 7: a seleção do topo acompanha a disciplina da sessão
  // (cronômetro/Pomodoro). Antes a escolha manual era grudenta: trocar a
  // disciplina na Central e encerrar deixava o topo na anterior.
  // A2 frente 7: trocar o concurso ativo troca o plano no escopo — a
  // escolha manual do plano anterior não pode seguir como sugestão do
  // topo. Limpa e volta para a etapa atual do plano vigente. A primeira
  // carga (targetsLoading) só fixa a assinatura de referência.
  // Fase 4C: os dois ajustes são derivados durante o render (padrão
  // "valor anterior" do React), na mesma ordem dos efeitos antigos
  // (sessão primeiro, troca de alvo por último) — sem setState em
  // efeito e sem disable de exhaustive-deps.
  const sessionDisciplineId = session?.disciplineId ?? null
  const sessionDisciplineName = session?.disciplineName ?? ""
  const targetSignature = headerTargetSignature(planTarget, cycleTarget)
  const [previousTargetSignature, setPreviousTargetSignature] = useState<string | null>(null)
  let nextSelection = syncHeaderSelectionWithSession(
    selection,
    isActive
      ? { isActive, disciplineId: sessionDisciplineId, disciplineName: sessionDisciplineName }
      : null,
  )
  if (!targetsLoading && previousTargetSignature !== targetSignature) {
    nextSelection = clearHeaderSelectionOnTargetChange(
      nextSelection,
      previousTargetSignature,
      targetSignature,
    )
    setPreviousTargetSignature(targetSignature)
  }
  if (nextSelection.id !== selection.id || nextSelection.name !== selection.name) {
    setSelection(nextSelection)
  }

  let displayTime = 0
  if (isActive && session) {
    displayTime = timerDisplaySeconds(session, nowMs)
  }
  const displayDiscipline = session?.disciplineName ?? ""

  const hasActiveCentralSession = isActive
  const isCentralMinimized = hasActiveCentralSession && isMinimized

  // Sem escolha manual, o alvo padrão é a etapa atual do planejamento
  // ativo e, sem plano, a do ciclo ativo — o mesmo alvo que o botão
  // interno do Planejamento/Ciclos inicia.
  const effectiveId = selectedId ?? planTarget?.disciplineId ?? cycleTarget?.disciplineId ?? null
  const effectiveName = selectedName || planTarget?.disciplineName || cycleTarget?.disciplineName || ""
  const planMatches = !!planTarget && effectiveId === planTarget.disciplineId
  const cycleMatches = !!cycleTarget && effectiveId === cycleTarget.disciplineId
  // Carregando a primeira carga sem alvo ainda: spinner, não botão apagado
  // parecendo desabilitado (era a queixa da auditoria).
  const isLoadingTarget = targetsLoading && !effectiveId

  let statusDotClassName = "bg-sky-500"
  let statusLabel = "Descanso"
  if (isStudying) {
    statusDotClassName = "bg-emerald-500"
    statusLabel = "Estudando"
  } else if (isPaused) {
    statusDotClassName = "bg-amber-500"
    statusLabel = "Pausado"
  }

  let startTooltip: string
  if (effectiveId && effectiveName) {
    if (planMatches && planTarget) {
      // Fase 3a item 4: plano legado sem vínculo rotulado no topo.
      startTooltip = planTarget.isLegacyPlan
        ? `Iniciar etapa atual do plano legado (sem vínculo com concurso): ${planTarget.disciplineName} (${planTarget.remainingMinutes} min restantes)`
        : `Iniciar etapa atual do planejamento: ${planTarget.disciplineName} (${planTarget.remainingMinutes} min restantes)`
    } else if (cycleMatches && cycleTarget) {
      startTooltip = `Iniciar etapa atual do ciclo: ${cycleTarget.disciplineName} (${cycleTarget.remainingMinutes} min restantes)`
    } else {
      startTooltip = `Iniciar estudo: ${effectiveName}`
    }
  } else if (targetsLoading) {
    startTooltip = "Carregando etapa atual do planejamento/ciclo..."
  } else if (targetsError) {
    startTooltip = HEADER_LOAD_ERROR_REASON
  } else if (hasPlanOrCycle) {
    startTooltip = HEADER_NO_STEP_REASON
  } else {
    startTooltip = HEADER_NO_TARGET_REASON
  }

  const handleSelect = useCallback(
    (name: string, id: string) => {
      setSelectedName(name)
      setSelectedId(id)
    },
    [setSelectedId, setSelectedName],
  )

  const handleStart = useCallback(async () => {
    if (isStarting) return
    setIsStarting(true)
    try {
      // Reconsulta no clique: o plano/ciclo pode ter sido criado, ativado ou
      // avançado agora há pouco (inclusive nesta mesma tela) — o botão abre
      // a etapa atual de verdade, sem exigir reload/navegação, e nunca diz
      // "sem plano/ciclo" com base em leitura velha.
      const fresh = await refreshTargets()
      const decision = resolveHeaderStudyStart({
        selectedId,
        selectedName,
        cycleTarget: fresh.cycleTarget,
        planTarget: fresh.planTarget,
        hasPlanOrCycle: fresh.hasPlanOrCycle,
        loadError: fresh.error,
      })
      if (decision.kind === "BLOCKED") {
        toast.error(decision.reason, {
          duration: 8000,
          action: {
            label: decision.actionLabel,
            onClick: () => router.push(decision.actionHref),
          },
        })
        return
      }
      const result = startSession(decision.session)
      if (!result.started) {
        toast.error("Já existe uma sessão ativa. Retome, salve ou encerre antes de iniciar outra.")
        return
      }
      // Limpa a escolha manual ao iniciar; a sincronização com a sessão
      // (A2 frente 7) faz o topo acompanhar a disciplina em estudo.
      setSelectedId(null)
      setSelectedName("")
      toast.success(decision.message)
    } finally {
      setIsStarting(false)
    }
  }, [isStarting, refreshTargets, router, selectedId, selectedName, setSelectedId, setSelectedName, startSession])

  const handleOpenCentral = useCallback(() => {
    if (hasActiveCentralSession && isCentralMinimized) {
      restoreSession()
      return
    }
    if (isCentralOpen) {
      return
    }
    if (hasActiveCentralSession && !isCentralMinimized) {
      return
    }
    window.dispatchEvent(new CustomEvent("open-study-session-modal"))
  }, [hasActiveCentralSession, isCentralMinimized, isCentralOpen, restoreSession])

  const handleSave = useCallback(() => {
    pauseSession()
    if (hasActiveCentralSession && isCentralMinimized) {
      restoreSession()
      return
    }
    if (isCentralOpen) {
      return
    }
    window.dispatchEvent(new CustomEvent("open-study-session-modal"))
  }, [pauseSession, hasActiveCentralSession, isCentralMinimized, isCentralOpen, restoreSession])

  if (!mounted) {
    return (
      <Skeleton className="h-11 md:h-9 w-[200px] md:w-[280px] rounded-xl" />
    )
  }

  return (
    <TooltipProvider>
      {/* Teto mobile +48px em 30/12/2026: espaço do ícone de menu que
          saiu do header (40px + gap); desktop segue 420px. min-w-0 +
          flex-1 no header fazem encolher em tela estreita, sem overflow. */}
      <div className="flex items-center gap-1.5 sm:gap-2 rounded-xl border border-border/60 bg-card px-2 sm:px-2.5 py-1.5 h-11 md:h-9 min-w-0 w-auto max-w-[328px] md:max-w-[420px] transition-all duration-200">
        {!hasActiveCentralSession ? (
          <>
            <div className="flex-1 min-w-0 max-w-[208px] sm:max-w-[248px] md:max-w-[240px]">
              <DisciplinePopover
                value={effectiveName}
                onSelect={handleSelect}
                placeholder={isLoadingTarget ? "Carregando etapa atual..." : "Buscar matéria..."}
                className="h-7 w-full border-0 bg-transparent text-xs font-semibold shadow-none hover:bg-muted/50 max-md:min-h-10"
              />
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  onClick={() => void handleStart()}
                  aria-disabled={isStarting}
                  aria-busy={isStarting || isLoadingTarget}
                  className={cn(
                    // Piso de toque no celular: 40px (o h-7/w-7 é o visual
                    // do desktop; min-h/min-w da base + explícito aqui).
                    "h-7 w-7 max-md:min-h-10 max-md:min-w-10 shrink-0 rounded-lg", 
                    effectiveId || isStarting || isLoadingTarget
                      ? "bg-primary text-primary-foreground hover:bg-primary/90"
                      : "bg-muted text-muted-foreground hover:bg-muted/80",
                  )}
                  aria-label={startTooltip}
                >
                  {isStarting || isLoadingTarget ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="center" className="max-w-xs text-balance">
                {startTooltip}
              </TooltipContent>
            </Tooltip>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={handleOpenCentral}
              className="flex min-w-0 items-center gap-1.5 text-left max-md:min-h-10"
              aria-label="Sessão de estudo ativa — clique para restaurar"
            >
              <span className="relative flex h-2 w-2 shrink-0">
                {isStudying && (
                  <span className="absolute inline-flex h-full w-full rounded-full bg-success/30" />
                )}
                <span
                  className={cn(
                    "relative inline-flex rounded-full h-2 w-2",
                    statusDotClassName,
                  )}
                />
              </span>
              <span className="tabular-nums font-semibold text-sm text-foreground whitespace-nowrap">
                {formatTimerClock(displayTime)}
              </span>
              {/* Largura fixa: "Estudando" e "Pausado" têm larguras diferentes.
                  Com largura automática, cada Play/Pause empurrava os ícones
                  ao lado (o botão clicado saía de baixo do cursor), o que
                  gerava cliques no controle errado e a sensação de "piscar". */}
              <span className="text-[11px] font-medium text-foreground/80 whitespace-nowrap hidden sm:inline-block w-[58px] text-left">
                {statusLabel}
              </span>
              {displayDiscipline && (
                <span title={displayDiscipline} className="text-[11px] font-medium text-foreground/70 truncate max-w-[140px] hidden md:inline-block">
                  • {displayDiscipline}
                </span>
              )}
            </button>

            <div className="h-5 w-px shrink-0 bg-muted/30" />

            <div className="flex shrink-0 items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  {!isPaused ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={pauseSession}
                      className="h-7 w-7 max-md:min-h-10 max-md:min-w-10 text-amber-500 hover:text-amber-600 hover:bg-amber-500/10" 
                      aria-label="Pausar estudo"
                    >
                      <Pause className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={resumeSession}
                      className="h-7 w-7 max-md:min-h-10 max-md:min-w-10 text-emerald-500 hover:text-emerald-600 hover:bg-emerald-500/10" 
                      aria-label="Continuar estudo"
                    >
                      <Play className="h-4 w-4" />
                    </Button>
                  )}
                </TooltipTrigger>
                <TooltipContent side="bottom" align="center">
                  {!isPaused ? "Pausar estudo" : "Continuar estudo"}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={resetSession}
                    className="hidden h-7 w-7 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 sm:inline-flex"
                    aria-label="Reiniciar cronômetro"
                  >
                    <RefreshCcw className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="center">Reiniciar cronômetro</TooltipContent>
              </Tooltip>

              <div className="mx-0.5 h-5 w-px shrink-0 bg-border/60" />

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={handleSave}
                    className="h-7 w-7 max-md:min-h-10 max-md:min-w-10 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400" 
                    aria-label="Salvar estudo"
                  >
                    <Save className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="center">Salvar estudo</TooltipContent>
              </Tooltip>
            </div>
          </>
        )}
      </div>
    </TooltipProvider>
  )
}
