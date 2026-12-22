"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"

import { getHeaderPlanOverviewAction } from "@/application/study-plan/get-header-plan-overview.action"
import { getActiveCycleAction } from "@/application/study-cycle/study-cycle.actions"
import {
  buildHeaderCycleTarget,
  buildHeaderPlanTarget,
  type HeaderCycleTarget,
  type HeaderPlanTarget,
} from "@/features/study-cycle/lib/header-cycle-target"
import { STUDY_SESSION_SAVED_EVENT } from "@/features/study-session/lib/study-session-events"

export type HeaderStudyTargets = {
  cycleTarget: HeaderCycleTarget | null
  planTarget: HeaderPlanTarget | null
  /** Existe plano no escopo ou ciclo ativo, mesmo sem etapa atual. */
  hasPlanOrCycle: boolean
  error: string | null
}

const EMPTY_TARGETS: HeaderStudyTargets = {
  cycleTarget: null,
  planTarget: null,
  hasPlanOrCycle: false,
  error: null,
}

/** Foco repetido (alt-tab) não precisa reconsultar plano+ciclo a cada vez. */
const FOCUS_REFRESH_MIN_INTERVAL_MS = 15_000

/**
 * Etapa atual do plano/ciclo ativo para o botão "Iniciar estudo" do topo.
 *
 * Reconsulta ao navegar (o usuário pode ter criado/ativado/pausado o
 * plano/ciclo em outra tela), ao salvar uma sessão (a etapa avança) e ao
 * voltar o foco para a aba (com intervalo mínimo). `refresh` devolve os
 * alvos mais recentes para o clique resolver o plano/ciclo recém-criado sem
 * esperar uma nova navegação.
 *
 * `loading` só é true na primeira carga: nas reconsultas o alvo anterior
 * continua na tela, sem piscar para "desabilitado". Erro de leitura também
 * preserva o alvo anterior daquela fonte e expõe `error` — erro ≠ ausência
 * de plano/ciclo.
 */
export function useActiveCycleTarget() {
  const pathname = usePathname()
  const [targets, setTargets] = useState<HeaderStudyTargets>(EMPTY_TARGETS)
  const [loading, setLoading] = useState(true)
  const targetsRef = useRef<HeaderStudyTargets>(EMPTY_TARGETS)
  const requestIdRef = useRef(0)
  const lastRefreshAtRef = useRef(0)

  const refresh = useCallback(async (): Promise<HeaderStudyTargets> => {
    const requestId = ++requestIdRef.current
    lastRefreshAtRef.current = Date.now()
    try {
      const [planResult, cycleResult] = await Promise.all([
        getHeaderPlanOverviewAction(),
        getActiveCycleAction(),
      ])
      if (requestId !== requestIdRef.current) return targetsRef.current
      const previous = targetsRef.current
      const errors = [planResult.error, cycleResult.error].filter(
        (message): message is string => Boolean(message),
      )
      const next: HeaderStudyTargets = {
        // Fonte com erro mantém o alvo anterior; fonte que respondeu
        // atualiza de verdade (inclusive para null = sem plano/ciclo).
        planTarget: planResult.error
          ? previous.planTarget
          : buildHeaderPlanTarget(planResult.data),
        cycleTarget: cycleResult.error
          ? previous.cycleTarget
          : buildHeaderCycleTarget(cycleResult.data),
        hasPlanOrCycle:
          (planResult.error ? previous.hasPlanOrCycle : planResult.data !== null) ||
          (cycleResult.error ? previous.hasPlanOrCycle : cycleResult.data !== null),
        error: errors.length > 0 ? errors.join(" ") : null,
      }
      targetsRef.current = next
      setTargets(next)
      return next
    } catch (err) {
      if (requestId !== requestIdRef.current) return targetsRef.current
      const next: HeaderStudyTargets = {
        ...targetsRef.current,
        error: err instanceof Error ? err.message : "Erro ao carregar o planejamento/ciclo ativo.",
      }
      targetsRef.current = next
      setTargets(next)
      return next
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [])

  // Reconsulta ao montar e a cada navegação (pathname muda): o header está
  // no layout protegido, então vale para todas as telas onde ele aparece.
  useEffect(() => {
    void refresh()
  }, [pathname, refresh])

  // Salvar/editar/excluir sessão pode avançar ou mudar a etapa.
  useEffect(() => {
    const onSaved = () => {
      void refresh()
    }
    const onFocus = () => {
      if (Date.now() - lastRefreshAtRef.current < FOCUS_REFRESH_MIN_INTERVAL_MS) return
      void refresh()
    }
    window.addEventListener(STUDY_SESSION_SAVED_EVENT, onSaved)
    window.addEventListener("focus", onFocus)
    return () => {
      window.removeEventListener(STUDY_SESSION_SAVED_EVENT, onSaved)
      window.removeEventListener("focus", onFocus)
    }
  }, [refresh])

  return {
    target: targets.cycleTarget,
    planTarget: targets.planTarget,
    hasPlanOrCycle: targets.hasPlanOrCycle,
    loading,
    error: targets.error,
    refresh,
  }
}
