"use client"

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import * as Sentry from "@sentry/nextjs"

import type { StudyTechnique } from "@/domain/study-history/study-history.types"
import { studyMinutesFromSeconds } from "@/domain/study-session/study-duration"
import {
  getClientUserId,
  migrateLegacyActiveSession,
  offlineStore,
  saveStudySessionWithOfflineSupport,
  syncPendingStudySessions,
} from "@/infrastructure/offline"
import { purgeOnUserSwitch } from "@/infrastructure/offline/user-switch-guard"

import { dispatchStudySessionQueued, type SavedStudySession } from "../lib/study-session-events"
import {
  createStudySessionSyncTriggersInstaller,
  createTriggerStudySessionSync,
} from "../lib/study-session-sync-bridge"
// Cálculos de tempo e transições Play/Pause puros, testáveis sem React.
import { breakSecondsAt, calculateTimes, focusPercent } from "../lib/session-timing"
import {
  advancePomodoro,
  initialPomodoroFields,
  normalizePomodoroFields,
  timerConfigForTechnique,
  timerDisplaySeconds,
} from "../lib/pomodoro"
import {
  buildSavedSessionSummary,
  type SavedSessionSummary,
} from "../lib/post-save-confirmation"
import { pauseAt, resumeAt } from "../lib/session-transitions"
import { sessionSnapshotSignature } from "../lib/session-snapshot"

export { calculateTimes, getActiveElapsedSeconds } from "../lib/session-timing"
export type { SessionTiming } from "../lib/session-timing"

import {
  focusSoundIdForModalPreference,
  TIMER_SOUND_PREFERENCE_EVENT,
  type FocusSoundId,
  useFocusSound,
} from "../hooks/use-focus-sound"
import { ResetTimerDialog } from "./reset-timer-dialog"

/**
 * Fase C, itens 7-8 — wiring de produção do worker de sincronização.
 * Fica AQUI (e não em `study-session-sync-bridge.ts`) porque
 * `syncPendingStudySessions` vem do barrel `@/infrastructure/offline`, que
 * importa a Server Action real `saveStudySessionAction` ("use server") — um
 * módulo que trava a suíte de testes fora do runtime do Next quando
 * importado estaticamente (ver comentário no topo de `study-session-sync-
 * bridge.ts`). Os testes da ponte usam só as fábricas `create*`, nunca este
 * módulo (StudyProvider), então nunca disparam esse import perigoso.
 */
const triggerStudySessionSync = createTriggerStudySessionSync(syncPendingStudySessions)
const initStudySessionSyncTriggers = createStudySessionSyncTriggersInstaller(triggerStudySessionSync)

type TimerPhase = "IDLE" | "STUDYING" | "PAUSED" | "SHORT_BREAK" | "LONG_BREAK"

// Durações de bloco (foco/descanso) vivem em lib/pomodoro.ts — fonte única.

const FLOATING_TIMER_PREF_KEY = "mentor-floating-timer-enabled"
const DEFAULT_TITLE = "Nomeia — Sua preparação rumo à nomeação"

/** Formato do título da guia: "MM:SS" e "H:MM:SS" acima de 1 hora. */
function formatTitleTime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

interface StudySessionState {
  isActive: boolean
  isMinimized: boolean
  phase: TimerPhase
  disciplineName: string
  disciplineId: string | undefined
  topicName: string
  studyType: string
  technique: StudyTechnique
  notes: string
  startTime: number | null
  totalPausedMs: number
  lastPauseStartTime: number | null
  plannedSeconds: number
  completedCycles: number
  phaseStartedAt: number | null
  phaseElapsedMs: number
  pausedFromPhase: "STUDYING" | "SHORT_BREAK" | null
  totalBreakMs: number
  lastBreakStartTime: number | null
  activeSeconds: number
  pausedSeconds: number
  /** Vínculo com o bloco do planejamento (study_plan_items.id), quando a sessão veio do Cronograma. */
  planItemId: string | null
  /** Origem da sessão: "PLAN" (Cronograma), "CYCLE" (Ciclo) ou "FREE" (Central/Livre). */
  source: "PLAN" | "FREE" | "CYCLE" | null
  /** Vínculo com o ciclo de estudo ativo. */
  cycleId?: string | null | undefined
  cycleItemId?: string | null | undefined
}

interface StudyContextType {
  session: StudySessionState | null
  startSession: (data: {
    disciplineName: string
    disciplineId?: string | null
    topicName?: string | null
    studyType?: string
    technique?: StudyTechnique
    plannedSeconds?: number
    planItemId?: string | null
    source?: "PLAN" | "FREE" | "CYCLE" | null
    cycleId?: string | null
    cycleItemId?: string | null
    force?: boolean
  }) => { started: boolean; reason?: "active-session-exists" }
  /** Sessão ativa existente (para guarda anti-sobrescrita silenciosa). */
  hasActiveSession: boolean
  minimizeSession: () => void
  restoreSession: () => void
  unminimizeSession: () => void
  /** Zera APENAS a sessão atual ainda não salva. Não toca no Histórico. */
  resetSession: () => void
  pauseSession: () => void
  resumeSession: () => void
  endSession: () => void
  updateNotes: (notes: string) => void
  updatePlannedSeconds: (seconds: number) => void
  formatTime: (seconds: number) => string
  floatingTimerEnabled: boolean
  toggleFloatingTimer: () => void
  finalizeAndSaveSession: (formData?: Record<string, unknown>) => Promise<{
    success: boolean
    error?: string | undefined
    historyId?: string | undefined
    session?: Record<string, unknown> | undefined
    /** true quando o estudo foi salvo localmente e está aguardando conexão para sincronizar (Fase C). */
    pending?: true | undefined
    /** Item 11 P2: o que foi registrado, para a confirmação pós-salvamento
     * (a sessão ativa já foi limpa quando a tela de confirmação aparece). */
    summary?: SavedSessionSummary | undefined
    /** Fase A2: sucesso parcial — estudo gravado, falha posterior como aviso. */
    warning?: string | null | undefined
  }>
  isCentralOpen: boolean
  setIsCentralOpen: (open: boolean) => void
  focusSound: FocusSoundId
  focusSoundVolume: number
  focusSoundIsPlaying: boolean
  focusSoundActiveLabel: string | null
  selectFocusSound: (sound: FocusSoundId) => void
  changeFocusSoundVolume: (vol: number) => void
}

/**
 * StudyContextType é mantido como a "view" combinada, devolvida por
 * useGlobalStudy() para 100% de compatibilidade com o código existente.
 * Internamente, o estado é dividido em dois contextos (Fase 2 — otimização
 * de re-renders do StudyContext):
 *  - StudyLiveContext: só o que muda a cada segundo (session, formatTime).
 *  - StudyActionsContext: ações e flags estáveis + um resumo memoizado da
 *    sessão (sessionSummary), que só troca de referência quando algo
 *    relevante muda de fato (início/pausa/fim/minimizar/restaurar/trocar
 *    disciplina ou ciclo) — nunca a cada tick do cronômetro.
 * Componentes que só precisam de ações/flags (ex.: FloatingActionButton,
 * os widgets de ciclo) devem usar useStudyActions() em
 * vez de useGlobalStudy(), para não re-renderizar a cada segundo durante
 * uma sessão ativa.
 */
export interface StudySessionSummary {
  isActive: boolean
  isMinimized: boolean
  phase: TimerPhase
  disciplineName: string
  disciplineId: string | undefined
  source: "PLAN" | "FREE" | "CYCLE" | null
  planItemId: string | null
  cycleId?: string | null | undefined
  cycleItemId?: string | null | undefined
}

interface StudyLiveContextType {
  session: StudySessionState | null
  formatTime: (seconds: number) => string
}

export interface StudyActionsContextType {
  hasActiveSession: boolean
  sessionSummary: StudySessionSummary | null
  startSession: StudyContextType["startSession"]
  minimizeSession: () => void
  restoreSession: () => void
  unminimizeSession: () => void
  resetSession: () => void
  pauseSession: () => void
  resumeSession: () => void
  endSession: () => void
  updateNotes: (notes: string) => void
  updatePlannedSeconds: (seconds: number) => void
  floatingTimerEnabled: boolean
  toggleFloatingTimer: () => void
  finalizeAndSaveSession: StudyContextType["finalizeAndSaveSession"]
  isCentralOpen: boolean
  setIsCentralOpen: (open: boolean) => void
  focusSound: FocusSoundId
  focusSoundVolume: number
  focusSoundIsPlaying: boolean
  focusSoundActiveLabel: string | null
  selectFocusSound: (sound: FocusSoundId) => void
  changeFocusSoundVolume: (vol: number) => void
}

const StudyLiveContext = createContext<StudyLiveContextType | null>(null)
const StudyActionsContext = createContext<StudyActionsContextType | null>(null)

/**
 * G2.3 — `pausedSeconds` sem o dwell parado na tela de avaliação (o timer já
 * estava pausado no Encerrar). Sem `evaluation_started_at` válido, devolve o
 * valor atual (comportamento anterior preservado).
 */
export function dwellAwarePausedSeconds(
  session: Pick<StudySessionState, "pausedSeconds">,
  formData?: Record<string, unknown>,
): number {
  const raw = formData?.["evaluation_started_at"]
  if (typeof raw !== "number" || !Number.isFinite(raw)) return session.pausedSeconds
  const dwellSeconds = Math.max(0, (Date.now() - raw) / 1000)
  return Math.max(0, session.pausedSeconds - dwellSeconds)
}

/**
 * Um tick do cronômetro: primeiro avança as transições do Pomodoro vencidas
 * (foco -> descanso -> foco), depois recalcula ativo/pausa dos timestamps.
 * Durante o descanso ativo/pausa ficam congelados, mas o estado precisa
 * trocar a cada segundo para a regressiva do descanso andar na tela — a
 * assinatura do snapshot não muda com isso, então nada é regravado.
 */
function tickSession(prev: StudySessionState, now: number = Date.now()): StudySessionState {
  if (!prev.isActive) return prev
  const advanced = advancePomodoro(prev, now)
  const { activeSeconds, pausedSeconds } = calculateTimes(advanced, now)
  if (
    advanced === prev &&
    prev.activeSeconds === activeSeconds &&
    prev.pausedSeconds === pausedSeconds &&
    prev.phase !== "SHORT_BREAK"
  ) {
    return prev
  }
  return { ...advanced, activeSeconds, pausedSeconds }
}

export function StudyProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<StudySessionState | null>(null)
  const [floatingTimerEnabled, setFloatingTimerEnabled] = useState(true)
  const [isCentralOpen, setIsCentralOpen] = useState(false)
  const [resetDialogOpen, setResetDialogOpen] = useState(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // Assinatura do último snapshot gravado no IndexedDB (bug Play/Pause): o
  // tick de 1s muda `session`, mas o snapshot persistido é idêntico. Regravar
  // a cada segundo disparava broadcast → reidratação → novo estado → nova
  // gravação, em loop (a UI "piscava" e cliques eram desfeitos).
  const persistedSnapshotRef = useRef<{ userId: string; signature: string } | null>(null)

  // Fase B (offline-first): userId do cliente, usado para namespacear a
  // sessão ativa no IndexedDB (nunca via rede — ver getClientUserId). `userId`
  // (estado) dispara o efeito de inscrição entre abas quando resolve;
  // `userIdRef` dá leitura síncrona dentro de callbacks (mesmo padrão de
  // `sessionRef` logo abaixo).
  const [userId, setUserId] = useState<string | null>(null)
  const userIdRef = useRef<string | null>(null)
  useEffect(() => {
    userIdRef.current = userId
  }, [userId])

  const focusSound = useFocusSound()

  // Restaurar sessão e preferências do localStorage SOMENTE após a hidratação,
  // para o servidor e o cliente renderizarem o mesmo HTML (evita hydration mismatch).
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const resolvedUserId = await getClientUserId()
          if (cancelled) return
          setUserId(resolvedUserId)
          if (resolvedUserId) {
            // G1.7 (G-31): troca de identidade sem logout canônico (OAuth,
            // expiração + novo login, cookie removido). Purga o estado do
            // anterior e recarrega para matar timers/contexto ainda vivos —
            // sem isso, B herdava localStorage/IndexedDB de A e a migração
            // preguiçosa de prefs chegava a gravar dados de A no perfil de B.
            const { switched } = await purgeOnUserSwitch(resolvedUserId)
            if (switched) {
              if (!cancelled) window.location.reload()
              return
            }
            // Migração única do snapshot legado (localStorage -> IndexedDB).
            // Se não houver nada a migrar (caso comum), é um no-op barato.
            await migrateLegacyActiveSession(resolvedUserId)
            const stored = await offlineStore.session.get(resolvedUserId)
            if (!cancelled && stored?.isActive && stored.startTime) {
              const restored = advancePomodoro(
                normalizePomodoroFields(
                  {
                    isActive: stored.isActive,
                    isMinimized: true,
                    phase: stored.phase,
                    disciplineName: stored.disciplineName,
                    disciplineId: stored.disciplineId,
                    topicName: stored.topicName,
                    studyType: stored.studyType,
                    technique: stored.technique as StudyTechnique,
                    notes: stored.notes,
                    startTime: stored.startTime,
                    totalPausedMs: stored.totalPausedMs,
                    lastPauseStartTime: stored.lastPauseStartTime,
                    plannedSeconds: stored.plannedSeconds,
                    completedCycles: stored.completedCycles ?? 0,
                    phaseStartedAt: stored.phaseStartedAt ?? null,
                    phaseElapsedMs: stored.phaseElapsedMs ?? 0,
                    pausedFromPhase: stored.pausedFromPhase ?? null,
                    totalBreakMs: stored.totalBreakMs ?? 0,
                    lastBreakStartTime: stored.lastBreakStartTime ?? null,
                    activeSeconds: 0,
                    pausedSeconds: 0,
                    planItemId: stored.planItemId,
                    source: stored.source,
                    cycleId: stored.cycleId,
                    cycleItemId: stored.cycleItemId,
                  },
                  Date.now(),
                ),
                Date.now(),
              )
              const { activeSeconds, pausedSeconds } = calculateTimes(restored)
              setSession({ ...restored, activeSeconds, pausedSeconds })
            }
          }
        } catch (error) {
          console.error("[STUDY_PROVIDER] Falha ao restaurar sessão do IndexedDB:", error)
        }

        if (!cancelled) {
          const savedPref = localStorage.getItem(FLOATING_TIMER_PREF_KEY)
          // G1.6 (G-42): valor corrompido não pode derrubar o provider —
          // JSON.parse fora de try quebrava o useEffect inteiro.
          let floatingEnabled = true
          if (savedPref !== null) {
            try {
              floatingEnabled = JSON.parse(savedPref) as boolean
            } catch {
              floatingEnabled = true
            }
          }
          setFloatingTimerEnabled(floatingEnabled)
        }
      })()
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  // Escutar eventos globais para abrir/fechar a Central
  useEffect(() => {
    const handleOpenCentral = () => setIsCentralOpen(true)
    const handleCloseCentral = () => setIsCentralOpen(false)
    const handleStudyCenterOpened = () => setIsCentralOpen(true)

    window.addEventListener("open-study-session-modal", handleOpenCentral)
    window.addEventListener("close-study-session-modal", handleCloseCentral)
    window.addEventListener("study-center-opened", handleStudyCenterOpened)

    return () => {
      window.removeEventListener("open-study-session-modal", handleOpenCentral)
      window.removeEventListener("close-study-session-modal", handleCloseCentral)
      window.removeEventListener("study-center-opened", handleStudyCenterOpened)
    }
  }, [])

  // G2.1 FASE 3 — aplica a preferência de som do perfil (account modal
  // dispara o evento após salvar). Usa selectSound existente: persiste,
  // para ("off") ou inicia. Sem gesto, o resume pode falhar em silêncio
  // (autoplay policy) e vale na próxima sessão — "off" sempre vale na hora.
  useEffect(() => {
    const handleTimerSoundPreference = (e: Event) => {
      const value = (e as CustomEvent<unknown>).detail
      const target = focusSoundIdForModalPreference(value, focusSound.selectedSound)
      if (target && target !== focusSound.selectedSound) {
        focusSound.selectSound(target)
      }
    }
    window.addEventListener(TIMER_SOUND_PREFERENCE_EVENT, handleTimerSoundPreference)
    return () => {
      window.removeEventListener(TIMER_SOUND_PREFERENCE_EVENT, handleTimerSoundPreference)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSound.selectedSound])

  useEffect(() => {
    if (!session || !session.isActive || session.phase === "IDLE") {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
      return
    }
    if (intervalRef.current) clearInterval(intervalRef.current)
    intervalRef.current = setInterval(() => {
      setSession((prev) => (prev ? tickSession(prev) : prev))
    }, 1000)
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.isActive, session?.phase])

  useEffect(() => {
    const currentUserId = userIdRef.current
    if (!currentUserId) return
    if (session && session.isActive) {
      const signature = sessionSnapshotSignature(session)
      // Dedupe: só grava quando algum campo persistido mudou de verdade.
      // O tick muda activeSeconds/pausedSeconds, que nem entram no snapshot.
      if (
        persistedSnapshotRef.current?.userId === currentUserId &&
        persistedSnapshotRef.current.signature === signature
      ) {
        return
      }
      persistedSnapshotRef.current = { userId: currentUserId, signature }
      const { activeSeconds, pausedSeconds, ...rest } = session
      void activeSeconds
      void pausedSeconds
      void offlineStore.session
        .set(currentUserId, { ...rest, activeSeconds: 0, pausedSeconds: 0 })
        .catch((error) => {
          console.error("[STUDY_PROVIDER] Falha ao persistir sessão no IndexedDB:", error)
        })
    } else {
      persistedSnapshotRef.current = null
      void offlineStore.session.clear(currentUserId).catch(() => {})
    }
  }, [session, userId])

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== "visible") return
      setSession((prev) => (prev ? tickSession(prev) : prev))
    }
    document.addEventListener("visibilitychange", handleVisibility)
    return () => document.removeEventListener("visibilitychange", handleVisibility)
  }, [])

  // ═══════════════════════════════════════════════════════════════════════
  // TÍTULO DA GUIA — representação do cronômetro REAL (timestamp), nunca um
  // contador independente. Recalculado a cada tick e imediatamente quando o
  // navegador retoma a execução (visibilitychange → visible, focus, pageshow)
  // ou quando o Next/metadata altera o title durante a navegação.
  // ═══════════════════════════════════════════════════════════════════════
  const sessionRef = useRef<StudySessionState | null>(null)
  // Trava de reentrancia: garante uma unica gravacao por sessao mesmo que
  // finalizeAndSaveSession seja chamado duas vezes quase ao mesmo tempo
  // (duplo clique antes do botao desabilitar re-renderizar, duas abas
  // chamando a mesma acao, etc). E' a fonte da verdade da sessao; nao deve
  // depender apenas do `disabled` de cada tela consumidora.
  const isFinalizingRef = useRef(false)
  useEffect(() => {
    sessionRef.current = session
  }, [session])

  // Som de foco acompanha o bloco: silencia no descanso do Pomodoro e volta
  // no próximo foco (pausa/retomada manual já tratam o som nas ações).
  const prevPhaseRef = useRef<string | null>(null)
  useEffect(() => {
    const phase = session?.phase ?? null
    const prevPhase = prevPhaseRef.current
    prevPhaseRef.current = phase
    if (phase === "SHORT_BREAK" && prevPhase !== "SHORT_BREAK") {
      focusSound.pauseSound()
    } else if (phase === "STUDYING" && prevPhase === "SHORT_BREAK") {
      if (focusSound.selectedSound !== "off") void focusSound.resumeSound()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.phase])

  // Fase C (offline-first): instala os gatilhos de sincronização (evento
  // `online`, app voltar ao foreground) uma única vez — StudyProvider é o
  // ponto central de integração desta fase (item 1 do pedido).
  useEffect(() => initStudySessionSyncTriggers(), [])

  useEffect(() => {
    let wasTimerTitle = false

    const applyTitle = () => {
      try {
        const state = sessionRef.current
        if (state && state.isActive) {
          const ticked = tickSession(state)
          const seconds = timerDisplaySeconds(ticked, Date.now())
          const breakLabel = ticked.phase === "SHORT_BREAK" ? " descanso" : ""
          const title = `${formatTitleTime(seconds)}${breakLabel} — ${state.disciplineName || "Estudo"}`
          wasTimerTitle = true
          if (document.title !== title) document.title = title
        } else if (wasTimerTitle && document.title !== DEFAULT_TITLE) {
          wasTimerTitle = false
          document.title = DEFAULT_TITLE
        }
      } catch (error) {
        Sentry.captureException(error, {
          extra: { feature: "cronometro", step: "update_document_title" },
        })
      }
    }

    applyTitle()
    const intervalId = setInterval(applyTitle, 1000)

    const handleVisibility = () => {
      if (document.visibilityState === "visible") applyTitle()
    }
    const handleFocus = () => applyTitle()
    const handlePageShow = () => applyTitle()

    document.addEventListener("visibilitychange", handleVisibility)
    window.addEventListener("focus", handleFocus)
    window.addEventListener("pageshow", handlePageShow)

    // Navegação entre rotas faz o Next sobrescrever o título via metadata —
    // enquanto houver sessão ativa, o cronômetro mantém a prioridade.
    const observer = new MutationObserver(applyTitle)
    const titleElement = document.querySelector("title")
    if (titleElement)
      observer.observe(titleElement, { childList: true, characterData: true, subtree: true })

    return () => {
      clearInterval(intervalId)
      document.removeEventListener("visibilitychange", handleVisibility)
      window.removeEventListener("focus", handleFocus)
      window.removeEventListener("pageshow", handlePageShow)
      observer.disconnect()
    }
  }, [])

  // Aviso ao fechar/recarregar o navegador com uma sessão em andamento
  useEffect(() => {
    if (!session || !session.isActive) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = "Você tem um estudo em andamento."
    }
    window.addEventListener("beforeunload", handleBeforeUnload)
    return () => window.removeEventListener("beforeunload", handleBeforeUnload)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.isActive])

  const startSession = useCallback(
    (data: {
      disciplineName: string
      disciplineId?: string | null
      topicName?: string | null
      studyType?: string
      technique?: StudyTechnique
      plannedSeconds?: number
      planItemId?: string | null
      source?: "PLAN" | "FREE" | "CYCLE" | null
      cycleId?: string | null
      cycleItemId?: string | null
      force?: boolean
    }): { started: boolean; reason?: "active-session-exists" } => {
      // ONE ACTIVE SESSION: nunca sobrescrever silenciosamente.
      // Callers devem tratar { started: false } pedindo resume/save/discard.
      const current = sessionRef.current
      if (current && current.isActive && !data.force) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("study-session-conflict"))
        }
        return { started: false, reason: "active-session-exists" }
      }
      const technique = data.technique || "LIVRE"
      const timerConfig = timerConfigForTechnique(technique)
      const now = Date.now()
      setSession({
        isActive: true,
        isMinimized: false,
        phase: "STUDYING",
        disciplineName: data.disciplineName,
        disciplineId: data.disciplineId ?? undefined,
        topicName: data.topicName || "",
        studyType: data.studyType || "TEORIA",
        technique,
        notes: "",
        startTime: now,
        totalPausedMs: 0,
        lastPauseStartTime: null,
        plannedSeconds: timerConfig ? timerConfig.focusSeconds : data.plannedSeconds ?? (0),
        ...initialPomodoroFields(now),
        activeSeconds: 0,
        pausedSeconds: 0,
        planItemId: data.planItemId || null,
        source: data.source || null,
        cycleId: data.cycleId || null,
        cycleItemId: data.cycleItemId || null,
      })
      if (focusSound.selectedSound !== "off") {
        void focusSound.startSound(focusSound.selectedSound)
      }
      return { started: true }
    },
    [focusSound],
  )

  const minimizeSession = useCallback(() => {
    setSession((prev) => (prev ? { ...prev, isMinimized: true } : null))
  }, [])

  const unminimizeSession = useCallback(() => {
    setSession((prev) => (prev ? { ...prev, isMinimized: false } : null))
  }, [])

  const restoreSession = useCallback(() => {
    setSession((prev) => (prev ? { ...prev, isMinimized: false } : null))
    // Dispara evento para reabrir a Central Inteligente
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("restore-study-session"))
    }
  }, [])

  // Play/Pause — um clique = uma transição. `pauseAt`/`resumeAt` são puras e
  // idempotentes: fora da fase esperada devolvem a MESMA referência, então
  // cliques repetidos (ou um clique durante o render do tick) não invertem o
  // estado nem criam um snapshot inconsistente para a persistência.
  const pauseSession = useCallback(() => {
    setSession((prev) => (prev ? pauseAt(prev, Date.now()) : prev))
    focusSound.pauseSound()
  }, [focusSound])

  const resumeSession = useCallback(() => {
    const resumingBreak = sessionRef.current?.pausedFromPhase === "SHORT_BREAK"
    setSession((prev) => (prev ? resumeAt(prev, Date.now()) : prev))
    if (!resumingBreak && focusSound.selectedSound !== "off") {
      void focusSound.resumeSound()
    }
  }, [focusSound])

  const endSession = useCallback(() => {
    setSession(null)
    if (userIdRef.current) void offlineStore.session.clear(userIdRef.current).catch(() => {})
    focusSound.stopSound()
  }, [focusSound])

  // Reset: abre a confirmação apenas se houver tempo acumulado na sessão atual.
  // Nunca apaga Histórico/estatísticas — apenas zera a sessão ainda não salva.
  const resetSession = useCallback(() => {
    if (!session || !session.isActive) return
    const hasTime = session.activeSeconds + session.pausedSeconds > 0
    if (!hasTime) return
    setResetDialogOpen(true)
  }, [session])

  const confirmReset = useCallback(() => {
    setResetDialogOpen(false)
    setSession(null)
    if (userIdRef.current) void offlineStore.session.clear(userIdRef.current).catch(() => {})
    focusSound.stopSound()
  }, [focusSound])

  const updateNotes = useCallback((notes: string) => {
    setSession((prev) => (prev ? { ...prev, notes } : null))
  }, [])

  const updatePlannedSeconds = useCallback((seconds: number) => {
    setSession((prev) => (prev ? { ...prev, plannedSeconds: seconds } : null))
  }, [])

  const finalizeAndSaveSession = useCallback(
    async (formData?: Record<string, unknown>) => {
      if (!session) return { success: false, error: "Nenhuma sessão ativa" }
      if (isFinalizingRef.current) {
        return { success: false, error: "Já existe um salvamento em andamento para esta sessão." }
      }
      isFinalizingRef.current = true
      try {
        // Congela o fim no Encerrar (dwell da avaliação fora de `paused`:
        // foco% exibido == salvo) e avança ciclos do Pomodoro vencidos até
        // esse instante — salvar no meio do descanso não conta descanso
        // como estudo nem como pausa, e o ciclo concluído entra na conta.
        const rawEvalStart = formData?.["evaluation_started_at"]
        const freezeAt =
          typeof rawEvalStart === "number" &&
          Number.isFinite(rawEvalStart) &&
          session.startTime !== null &&
          rawEvalStart > session.startTime &&
          rawEvalStart <= Date.now()
            ? rawEvalStart
            : Date.now()
        const frozen = advancePomodoro(session, freezeAt)
        const frozenTimes = calculateTimes(frozen, freezeAt)
        const activeExBreak = frozenTimes.activeSeconds
        const pausedExDwell = frozenTimes.pausedSeconds
        const breakSeconds = breakSecondsAt(frozen, freezeAt)
        // Capturar snapshot ANTES de qualquer alteração
        const snapshot = {
          // Timestamps para cálculo server-side
          sessionStartTime: frozen.startTime,
          sessionTotalPausedMs: frozen.totalPausedMs,
          sessionLastPauseStartTime: frozen.lastPauseStartTime,
          sessionTotalBreakMs: frozen.totalBreakMs,
          sessionLastBreakStartTime: frozen.lastBreakStartTime,
          is_manual_mode: false,
          // Dados que o saveStudySessionAction espera
          // Prefere a seleção atual do formulário (pode ter sido escolhida após o início)
          discipline_id: (formData?.["discipline_id"] as string) || session.disciplineId,
          discipline_name: (formData?.["discipline_name"] as string) || session.disciplineName,
          topic_name: (formData?.["topic_name"] as string) || session.topicName,
          studyType: (formData?.["studyType"] as string) || session.studyType,
          technique: (formData?.["technique"] as StudyTechnique) || session.technique,
          notes: (formData?.["notes"] as string) ?? session.notes,
          // Form data fields
          pages_read: formData?.["pages_read"] || 0,
          questions_answered: formData?.["questions_answered"] || 0,
          questions_correct: formData?.["questions_correct"] || 0,
          flashcards_reviewed: formData?.["flashcards_reviewed"] || 0,
          flashcards_correct: formData?.["flashcards_correct"] || 0,
          audio_name: formData?.["audio_name"] || null,
          audio_author: formData?.["audio_author"] || null,
          audio_platform: formData?.["audio_platform"] || null,
          audio_speed: formData?.["audio_speed"] || null,
          audio_url: formData?.["audio_url"] || null,
          // Focus sound
          focus_sound: focusSound.selectedSound !== "off" ? focusSound.selectedSound : null,
          focus_sound_volume: focusSound.selectedSound !== "off" ? focusSound.volume : null,
          // Vínculo com o planejamento (quando a sessão veio do Cronograma)
          study_plan_item_id: session.planItemId || null,
          planned_minutes:
            session.plannedSeconds > 0 ? Math.round(session.plannedSeconds / 60) : null,
          study_source: session.source || null,
          // Avaliação (Cronograma)
          energy_level: (formData?.["energy_level"] as number) ?? null,
          interrupted: Boolean(formData?.["interrupted"]),
          // G2.3 — instante do Encerrar (congela fim da sessão p/ foco%).
          evaluation_started_at:
            typeof formData?.["evaluation_started_at"] === "number"
              ? (formData?.["evaluation_started_at"] as number)
              : null,
          // Tempo calculado (G1.3/G-35: round canônico — igual ao servidor)
          // G2.3: exclui o dwell da avaliação (ver evaluation_started_at).
          activeSeconds: activeExBreak,
          pausedSeconds: pausedExDwell,
          breakSeconds,
          activeMinutes: studyMinutesFromSeconds(activeExBreak),
          pausedMinutes: studyMinutesFromSeconds(pausedExDwell),
          focusPercentage: focusPercent(activeExBreak, pausedExDwell),
          completedCycles: frozen.completedCycles,
          // Vínculo com o ciclo de estudo
          cycle_id: session.cycleId || null,
          cycle_item_id: session.cycleItemId || null,
        }

        if (!snapshot.discipline_id) {
          return {
            success: false,
            error: "Selecione uma disciplina existente na lista antes de salvar a sessão.",
          }
        }

        const res = await saveStudySessionWithOfflineSupport(snapshot)

        if (!res.success) {
          console.error("[FINALIZE] Falha ao salvar:", res.error)
          return { success: false, error: res.error || "Erro ao salvar sessão" }
        }

        // Parar o som e limpar sessão: o estudo do usuário terminou aqui dos
        // dois jeitos (salvo no servidor OU enfileirado localmente) — item 4
        // do pedido de Fase C: o cronômetro sempre encerra, mesmo offline.
        focusSound.stopSound()
        setSession(null)
        if (userIdRef.current) void offlineStore.session.clear(userIdRef.current).catch(() => {})

        // Item 11 P2: resumo do snapshot salvo (não da sessão, já limpa
        // acima) para modal/runner confirmarem disciplina/tempo/questões
        // nos dois desfechos — servidor ou fila offline.
        const summary = buildSavedSessionSummary({
          disciplineName: snapshot.discipline_name,
          durationSeconds: snapshot.activeSeconds,
          questionsAnswered: snapshot.questions_answered,
          questionsCorrect: snapshot.questions_correct,
          pending: res.pending === true,
        })

        if (res.pending) {
          if (res.pendingSession) {
            dispatchStudySessionQueued(
              res.pendingSession as SavedStudySession & { _offlinePending: true; _operationId: string },
            )
          }
          return { success: true, pending: true as const, summary }
        }

        return {
          success: true,
          historyId: res.historyId ?? undefined,
          session: res.session as Record<string, unknown> | undefined,
          summary,
          warning: res.warning ?? res.cycleSyncError ?? null,
        }
      } finally {
        isFinalizingRef.current = false
      }
    },
    [session, focusSound],
  )

  const toggleFloatingTimer = useCallback(() => {
    setFloatingTimerEnabled((prev) => {
      const next = !prev
      localStorage.setItem(FLOATING_TIMER_PREF_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  const formatTime = useCallback((seconds: number): string => {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = seconds % 60
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
  }, [])

  // Sync entre abas: quando outra aba salva/encerra a sessão no IndexedDB,
  // recarrega o estado local para não ressuscitar sessão obsoleta. Antes
  // (localStorage) isso vinha de graça pelo evento nativo `storage`;
  // IndexedDB não tem equivalente, então usamos o BroadcastChannel exposto
  // por offlineStore.session.subscribe (ver src/infrastructure/offline/session-store.ts).
  useEffect(() => {
    if (!userId) return
    const unsubscribe = offlineStore.session.subscribe(userId, () => {
      void offlineStore.session.get(userId).then((stored) => {
        if (!stored || !stored.isActive || !stored.startTime) {
          setSession(null)
          return
        }
        const { activeSeconds, pausedSeconds } = calculateTimes(stored)
        const next: StudySessionState = advancePomodoro(
          normalizePomodoroFields(
            {
          isActive: stored.isActive,
          isMinimized: stored.isMinimized,
          phase: stored.phase,
          disciplineName: stored.disciplineName,
          disciplineId: stored.disciplineId,
          topicName: stored.topicName,
          studyType: stored.studyType,
          technique: stored.technique as StudyTechnique,
          notes: stored.notes,
          startTime: stored.startTime,
          totalPausedMs: stored.totalPausedMs,
          lastPauseStartTime: stored.lastPauseStartTime,
          plannedSeconds: stored.plannedSeconds,
          completedCycles: stored.completedCycles ?? 0,
          phaseStartedAt: stored.phaseStartedAt ?? null,
          phaseElapsedMs: stored.phaseElapsedMs ?? 0,
          pausedFromPhase: stored.pausedFromPhase ?? null,
          totalBreakMs: stored.totalBreakMs ?? 0,
          lastBreakStartTime: stored.lastBreakStartTime ?? null,
          activeSeconds,
          pausedSeconds,
          planItemId: stored.planItemId,
          source: stored.source,
          cycleId: stored.cycleId,
          cycleItemId: stored.cycleItemId,
            },
            Date.now(),
          ),
          Date.now(),
        )
        const nextTimes = calculateTimes(next)
        next.activeSeconds = nextTimes.activeSeconds
        next.pausedSeconds = nextTimes.pausedSeconds
        // Snapshot igual ao estado atual não gera novo estado (nem novo
        // render). Antes, cada eco do canal substituía `session` por um objeto
        // novo e reacendia o efeito de persistência — o loop de re-render.
        setSession((prev) =>
          prev && sessionSnapshotSignature(prev) === sessionSnapshotSignature(next) ? prev : next,
        )
      })
    })
    return unsubscribe
  }, [userId])

  // Resumo estável da sessão: só muda de referência quando um campo que NÃO
  // é atualizado a cada segundo realmente muda (início, pausa, fim,
  // minimizar/restaurar, troca de disciplina/ciclo). Os campos que tickam a
  // cada segundo (activeSeconds, pausedSeconds, startTime, etc.) ficam de
  // fora de propósito — quem precisa deles usa useGlobalStudy(), não
  // useStudyActions().
  const sessionSummary = useMemo<StudySessionSummary | null>(() => {
    if (!session) return null
    return {
      isActive: session.isActive,
      isMinimized: session.isMinimized,
      phase: session.phase,
      disciplineName: session.disciplineName,
      disciplineId: session.disciplineId,
      source: session.source,
      planItemId: session.planItemId,
      cycleId: session.cycleId,
      cycleItemId: session.cycleItemId,
    }
    // Proposital: NÃO depender do objeto `session` inteiro (ele muda de
    // referência a cada segundo por causa do cronômetro), apenas dos campos
    // estáveis abaixo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    session?.isActive,
    session?.isMinimized,
    session?.phase,
    session?.disciplineName,
    session?.disciplineId,
    session?.source,
    session?.planItemId,
    session?.cycleId,
    session?.cycleItemId,
  ])

  const hasActiveSession = Boolean(sessionSummary?.isActive)

  // Valor do contexto de ações/flags estáveis: memoizado para NÃO trocar de
  // referência a cada tick do cronômetro (que só afeta `session`/`formatTime`,
  // expostos pelo StudyLiveContext). Isso evita que consumidores que só
  // precisam de ações/flags (ex.: FloatingActionButton, os widgets de ciclo)
  // re-renderizem a cada segundo durante uma sessão ativa.
  const actionsValue = useMemo<StudyActionsContextType>(
    () => ({
      hasActiveSession,
      sessionSummary,
      startSession,
      minimizeSession,
      restoreSession,
      unminimizeSession,
      resetSession,
      pauseSession,
      resumeSession,
      endSession,
      updateNotes,
      updatePlannedSeconds,
      floatingTimerEnabled,
      toggleFloatingTimer,
      finalizeAndSaveSession,
      isCentralOpen,
      setIsCentralOpen,
      focusSound: focusSound.selectedSound,
      focusSoundVolume: focusSound.volume,
      focusSoundIsPlaying: focusSound.isPlaying,
      focusSoundActiveLabel: focusSound.activeSoundLabel,
      selectFocusSound: focusSound.selectSound,
      changeFocusSoundVolume: focusSound.changeVolume,
    }),
    [
      hasActiveSession,
      sessionSummary,
      startSession,
      minimizeSession,
      restoreSession,
      unminimizeSession,
      resetSession,
      pauseSession,
      resumeSession,
      endSession,
      updateNotes,
      updatePlannedSeconds,
      floatingTimerEnabled,
      toggleFloatingTimer,
      finalizeAndSaveSession,
      isCentralOpen,
      setIsCentralOpen,
      focusSound.selectedSound,
      focusSound.volume,
      focusSound.isPlaying,
      focusSound.activeSoundLabel,
      focusSound.selectSound,
      focusSound.changeVolume,
    ],
  )

  const liveValue = useMemo<StudyLiveContextType>(
    () => ({ session, formatTime }),
    [session, formatTime],
  )

  return (
    <StudyActionsContext.Provider value={actionsValue}>
      <StudyLiveContext.Provider value={liveValue}>
        {children}
        <ResetTimerDialog
          open={resetDialogOpen}
          onOpenChange={setResetDialogOpen}
          onConfirm={confirmReset}
        />
      </StudyLiveContext.Provider>
    </StudyActionsContext.Provider>
  )
}

export function useGlobalStudy(): StudyContextType {
  const live = useContext(StudyLiveContext)
  const actions = useContext(StudyActionsContext)
  if (!live || !actions) throw new Error("useGlobalStudy must be used within StudyProvider")
  return {
    session: live.session,
    formatTime: live.formatTime,
    hasActiveSession: actions.hasActiveSession,
    startSession: actions.startSession,
    minimizeSession: actions.minimizeSession,
    restoreSession: actions.restoreSession,
    unminimizeSession: actions.unminimizeSession,
    resetSession: actions.resetSession,
    pauseSession: actions.pauseSession,
    resumeSession: actions.resumeSession,
    endSession: actions.endSession,
    updateNotes: actions.updateNotes,
    updatePlannedSeconds: actions.updatePlannedSeconds,
    floatingTimerEnabled: actions.floatingTimerEnabled,
    toggleFloatingTimer: actions.toggleFloatingTimer,
    finalizeAndSaveSession: actions.finalizeAndSaveSession,
    isCentralOpen: actions.isCentralOpen,
    setIsCentralOpen: actions.setIsCentralOpen,
    focusSound: actions.focusSound,
    focusSoundVolume: actions.focusSoundVolume,
    focusSoundIsPlaying: actions.focusSoundIsPlaying,
    focusSoundActiveLabel: actions.focusSoundActiveLabel,
    selectFocusSound: actions.selectFocusSound,
    changeFocusSoundVolume: actions.changeFocusSoundVolume,
  }
}

/**
 * Hook enxuto para consumidores que só precisam de ações e flags estáveis
 * (não do cronômetro ao vivo). Evita re-render a cada segundo durante uma
 * sessão ativa. Use `sessionSummary` para os campos estáveis da sessão
 * (isActive, isMinimized, disciplineId, cycleId, etc.) em vez de `session`.
 */
export function useStudyActions(): StudyActionsContextType {
  const actions = useContext(StudyActionsContext)
  if (!actions) throw new Error("useStudyActions must be used within StudyProvider")
  return actions
}
