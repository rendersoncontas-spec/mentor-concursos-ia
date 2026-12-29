"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState, useReducer } from "react"

import * as Sentry from "@sentry/nextjs"
import {
  AlertTriangle,
  Clock,
  CloudOff,
  Database,
  Filter,
  History as HistoryIcon,
  Loader2,
  SquarePen,
  Trash2,
  Upload,
} from "lucide-react"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  unpackHistoryList,
  type HistoryListPayload,
} from "@/application/study-history/history-list-payload"
import { Button } from "@/components/ui/button" 
import { clampCount, combineQuestionTotals, formatPercentOrDash, sessionMinutes, sessionQuestionTotals, sumSessionMinutes } from "@/application/study-analytics/metrics"
import { Metric, MetricStrip } from "@/components/ui/metric"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { disciplineColorHex } from "@/domain/disciplines/discipline-colors"
import type { StudyHistory } from "@/domain/study-history/study-history.types"
import { filterHistorySessions } from "@/features/history/lib/filter-history-sessions"
import {
  HISTORY_INITIAL_VISIBLE_SESSIONS,
  HISTORY_VISIBLE_SESSIONS_STEP,
  selectVisibleDayGroups,
} from "@/features/history/lib/visible-day-groups"
import { originDisplayName } from "@/features/importacao/lib/origin" 
import { useHistoryActions } from "@/features/history/history-actions"
import { useUrlFilters } from "@/hooks/use-url-filters"
import { handleTabListKeyDown } from "@/lib/a11y/tab-keyboard"
import { urlFilterDate, urlFilterValue, type UrlParamReader } from "@/lib/url-filters"
import { pluralize, pluralWord } from "@/lib/plural"
import {
  STUDY_SESSION_OFFLINE_RESOLVED_EVENT,
  STUDY_SESSION_QUEUED_EVENT,
  STUDY_SESSION_SAVED_EVENT,
  readStudySessionOfflineResolved,
  readStudySessionQueued,
  readStudySessionSaved,
} from "@/features/study-session/lib/study-session-events"
import { buildPendingStudySession, getClientUserId, syncQueue } from "@/infrastructure/offline"
import { formatDayLabel, getDayInSaoPaulo, getTimeInSaoPaulo } from "@/lib/sao-paulo"
import { formatDuration, formatDurationMinutes } from "@/lib/format-duration"

import { StudyCalendar } from "./study-calendar"
import {
  createRequestTracker,
  hasMonthlyError,
  historySummaryState,
  initialMonthlyLoad,
  monthlyLoadReducer,
} from "@/features/history/lib/monthly-load"

// Carregado sob demanda (Fase 6, auditoria de bundle): ImportHistoryModal
// importa estaticamente a biblioteca xlsx (pesada) via excel-reader.ts. Como
// antes era um import estático no topo do arquivo, o JS do xlsx era baixado
// sempre que a página Histórico carregava, mesmo que o usuário nunca abrisse
// o modal de importação. Com next/dynamic, esse JS fica num chunk separado,
// fora do bundle principal desta página.
const loadImportHistoryModal = () =>
  import("@/features/importacao/components/import-history-modal").then(
    (mod) => mod.ImportHistoryModal,
  )
const ImportHistoryModal = dynamic(loadImportHistoryModal, { ssr: false })

// Idem para os outros modais grandes da rota (28/12/2026): chunk sob
// demanda, montados no primeiro clique e pré-carregados no hover/foco/
// toque do botão que abre. Sem montar, o chunk nem é baixado.
const loadStudyRegisterModal = () =>
  import("@/features/study-session/components/study-register-modal").then(
    (mod) => mod.StudyRegisterModal,
  )
const StudyRegisterModal = dynamic(loadStudyRegisterModal, { ssr: false })
const loadManageImportsModal = () =>
  import("@/features/importacao/components/manage-imports-modal").then(
    (mod) => mod.ManageImportsModal,
  )
const ManageImportsModal = dynamic(loadManageImportsModal, { ssr: false })

type HistorySession = StudyHistory & {
  disciplines?: {
    id?: string
    name?: string
    area?: string | null
    color_hex?: string | null
  } | null
  /** Fase C (offline-first): true enquanto o registro só existe localmente, aguardando sincronização. */
  _offlinePending?: true
  _operationId?: string
}

type DayGroup = {
  day: string
  label: string
  totalSeconds: number
  activityCount: number
  sessions: HistorySession[]
}

interface Filters {
  dateStart: string
  dateEnd: string
  disciplineId: string
  origin: string
  studyType: string
  technique: string
  timeRange: string
  focusRange: string
}

const EMPTY_FILTERS: Filters = {
  dateStart: "",
  dateEnd: "",
  disciplineId: "",
  origin: "",
  studyType: "",
  technique: "",
  timeRange: "",
  focusRange: "",
}

const STUDY_TYPES = [
  { value: "AUDIO", label: "Áudio / Podcast" },
  { value: "AULA_VIVO", label: "Aula ao Vivo" },
  { value: "DISCURSIVA", label: "Discursiva / Redação" },
  { value: "DOUTRINA", label: "Doutrina" },
  { value: "DUOLINGO", label: "Duolingo" },
  { value: "ESTUDO_IA", label: "Estudo com IA" },
  { value: "FLASHCARDS", label: "Flashcards" },
  { value: "INFORMATIVOS", label: "Informativos" },
  { value: "JURISPRUDENCIA", label: "Jurisprudência" },
  { value: "LEI_SECA", label: "Lei Seca" },
  { value: "LEITURA", label: "Leitura / PDF" },
  { value: "MAPA_MENTAL", label: "Mapa Mental" },
  { value: "MONITORIA", label: "Monitoria / Mentoria" },
  { value: "QUESTOES", label: "Questões" },
  { value: "RESUMO", label: "Resumo" },
  { value: "REVISAO", label: "Revisão" },
  { value: "SIMULADO", label: "Simulado" },
  { value: "TEORIA", label: "Teoria" },
  { value: "VIDEOAULA", label: "Videoaula" },
  { value: "OUTRO", label: "Outros" },
]

const TECHNIQUES = [
  { value: "LIVRE", label: "Livre" },
  { value: "POMODORO_25_5", label: "Pomodoro 25/5" },
  { value: "POMODORO_50_10", label: "Pomodoro 50/10" },
  { value: "FLOWTIME", label: "Flowtime" },
  { value: "DEEP_WORK", label: "Deep Work" },
  { value: "PERSONALIZADO", label: "Personalizado" },
]

/**
 * Filtros na URL (28/12/2026): inicio/fim/materia/origem/tipo/tecnica/
 * tempo/foco. Sem parâmetro = sem filtro (comportamento de sempre);
 * valor inválido cai para sem filtro. O parâmetro `import` (lote de
 * importação) é outro contexto e é preservado na escrita.
 */
function filtersFromUrl(params: UrlParamReader): Filters {
  return {
    dateStart: urlFilterDate(params, "inicio"),
    dateEnd: urlFilterDate(params, "fim"),
    disciplineId: urlFilterValue(params, "materia", ""),
    origin: urlFilterValue(params, "origem", ""),
    studyType: urlFilterValue(params, "tipo", "", STUDY_TYPES.map((t) => t.value)),
    technique: urlFilterValue(params, "tecnica", "", TECHNIQUES.map((t) => t.value)),
    timeRange: urlFilterValue(params, "tempo", "", ["0-30", "30-60", "60-120", "120+"]),
    focusRange: urlFilterValue(params, "foco", "", ["0-49", "50-69", "70-89", "90-100"]),
  }
}

/** Mês do calendário na URL (`mes=AAAA-MM`), ou o mês atual se inválido. */
function calendarMonthFromUrl(params: UrlParamReader): { year: number; month: number } {
  const now = new Date()
  const fallback = { year: now.getFullYear(), month: now.getMonth() + 1 }
  const raw = params.get("mes")?.trim() ?? ""
  const match = /^(\d{4})-(\d{2})$/.exec(raw)
  if (!match) return fallback
  const year = Number(match[1])
  const month = Number(match[2])
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return fallback
  return { year, month }
}

/** Data YYYY-MM-DD do estudo no fuso oficial (America/Sao_Paulo). */
function getStudyDate(session: HistorySession): string {
  return getDayInSaoPaulo(session.started_at)
}

// Formata o HORÁRIO no fuso de São Paulo
function formatSavedAt(value: unknown): string {
  return getTimeInSaoPaulo(value as string | Date | null | undefined)
}

/**
 * Duração de uma sessão em segundos, pela definição única de tempo
 * (duration_minutes, metrics.ts). Antes `imported_seconds` substituía a
 * duração aqui e o total do dia divergia do KPI e das outras telas.
 */
function sessionRealSeconds(s: HistorySession): number {
  return sessionMinutes(s.duration_minutes) * 60
}

/** Dica do Desempenho: indisponível, sem base ou acertos/erros medidos. */
function performanceHint(
  unavailable: boolean,
  unavailableHint: string | undefined,
  answered: number,
  correct: number,
  wrong: number,
): string | undefined {
  if (unavailable) return unavailableHint
  if (answered === 0) return "sem questões no período"
  return `${pluralize(correct, "acerto", "acertos")} · ${pluralize(wrong > 0 ? wrong : 0, "erro", "erros")}`
}

/** Dica quando indisponível ou com filtros; senão, nenhuma. */
function unavailableOrFilterHint(
  unavailable: boolean,
  unavailableHint: string | undefined,
  activeFilterCount: number,
): string | undefined {
  if (unavailable) return unavailableHint
  return activeFilterCount > 0 ? "com filtros" : undefined
}

/** Dica das Sessões do calendário: indisponível ou "neste mês". */
function monthlySessionsHint(
  unavailable: boolean,
  monthlyUnavailable: boolean,
  unavailableHint: string | undefined,
  activeFilterCount: number,
): string | undefined {
  if (unavailable) return monthlyUnavailable ? "indisponível neste mês" : unavailableHint
  return `neste mês${activeFilterCount > 0 ? " · com filtros" : ""}`
}

function countActiveFilters(f: Filters): number {
  let count = 0
  if (f.dateStart) count++
  if (f.dateEnd) count++
  if (f.disciplineId) count++
  if (f.origin) count++
  if (f.studyType) count++
  if (f.technique) count++
  if (f.timeRange) count++
  if (f.focusRange) count++
  return count
}

export function HistoryView({
  initialData = null,
}: {
  /** Payload enxuto lido no servidor pela página (mesma action da tela). */
  initialData?: HistoryListPayload | null
}) {
  // G2.23: Server Actions pela fronteira (padrão = as reais); ref para manter
  // os callbacks estáveis (mesmas dependências de antes).
  const actions = useHistoryActions()
  const router = useRouter()
  const actionsRef = useRef(actions)
  useEffect(() => {
    actionsRef.current = actions
  })
  // G2.23: ids das abas Lista/Calendário e do painel.
  const tabsId = useId()
  const listTabId = `${tabsId}-aba-lista`
  const calendarTabId = `${tabsId}-aba-calendario`
  const viewPanelId = `${tabsId}-painel`
  const [sessions, setSessions] = useState<HistorySession[]>(() =>
    initialData ? (unpackHistoryList(initialData) as HistorySession[]) : [],
  )
  const [loading, setLoading] = useState(!initialData)
  const [queryError, setQueryError] = useState(false)
  // Filtros/visão na URL (28/12/2026): a tela nasce no contexto do link;
  // sem parâmetro, lista no mês atual, como sempre.
  const { searchParams, writeUrlFilters } = useUrlFilters()
  const urlViewMode: "list" | "calendar" =
    urlFilterValue(searchParams, "visao", "lista", ["lista", "calendario"]) === "calendario"
      ? "calendar"
      : "list" 
  const urlCalendar = calendarMonthFromUrl(searchParams)
  const urlFilters = filtersFromUrl(searchParams)
  const [viewMode, setViewMode] = useState<"list" | "calendar">(urlViewMode)
  const [calendarYear, setCalendarYear] = useState(urlCalendar.year)
  const [calendarMonth, setCalendarMonth] = useState(urlCalendar.month)
  const [monthlySessions, setMonthlySessions] = useState<HistorySession[]>([])
  const [loadingMonthly, setLoadingMonthly] = useState(false)
  // G2.24: a falha do calendário é um ESTADO (não só um toast): o painel mostra o
  // erro do mês escolhido, com "Tentar novamente", em vez de um mês "sem estudos".
  const [monthlyLoad, dispatchMonthlyLoad] = useReducer(
    monthlyLoadReducer,
    undefined,
    () => initialMonthlyLoad(new Date().getFullYear(), new Date().getMonth() + 1),
  )
  const monthlyRequests = useRef(createRequestTracker())
  const [isRegisterOpen, setIsRegisterOpen] = useState(false)
  const [registerModalMounted, setRegisterModalMounted] = useState(false)
  const openRegisterModal = () => {
    setRegisterModalMounted(true)
    setIsRegisterOpen(true)
  }
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [isDeletingSession, setIsDeletingSession] = useState(false)
  // Trava síncrona contra clique duplo: o estado acima só desabilita o botão
  // no próximo render, então dois cliques no mesmo tick chamariam a action
  // duas vezes (a segunda cairia em "sessão não encontrada").
  const deletingSessionRef = useRef(false)
  const [isImportOpen, setIsImportOpen] = useState(false)
  const [importModalMounted, setImportModalMounted] = useState(false)
  const openImportModal = () => {
    setImportModalMounted(true)
    setIsImportOpen(true)
  }
  const [isManageOpen, setIsManageOpen] = useState(false)
  const [manageModalMounted, setManageModalMounted] = useState(false)
  const openManageModal = () => {
    setManageModalMounted(true)
    setIsManageOpen(true)
  }
  const [importFilterId, setImportFilterId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null
    return new URLSearchParams(window.location.search).get("import")
  })
  const [editingSession, setEditingSession] = useState<HistorySession | null>(null)
  const [showFilters, setShowFilters] = useState(false)
  const [filters, setFilters] = useState<Filters>(urlFilters)
  // Voltar/avançar muda a URL sem remontar: filtro/visão acompanham
  // (padrão "valor da renderização anterior"). A escrita da própria tela
  // também passa aqui, com os mesmos valores.
  const urlSearch = searchParams.toString()
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch)
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch)
    if (urlViewMode !== viewMode) setViewMode(urlViewMode)
    // Sem `mes` na URL, o mês navegado na sessão não é resetado.
    if (searchParams.get("mes")) {
      if (urlCalendar.year !== calendarYear) setCalendarYear(urlCalendar.year)
      if (urlCalendar.month !== calendarMonth) setCalendarMonth(urlCalendar.month)
    }
    if (JSON.stringify(urlFilters) !== JSON.stringify(filters)) setFilters(urlFilters)
  }
  // Estado → URL, sem navegar nem refazer leitura. Padrão sai da URL;
  // `import` e demais parâmetros alheios são preservados na escrita.
  useEffect(() => {
    const now = new Date()
    const isCurrentMonth =
      calendarYear === now.getFullYear() && calendarMonth === now.getMonth() + 1
    writeUrlFilters({
      visao: viewMode === "calendar" ? "calendario" : null,
      mes:
        viewMode === "calendar" && !isCurrentMonth
          ? `${calendarYear}-${String(calendarMonth).padStart(2, "0")}`
          : null,
      inicio: filters.dateStart || null,
      fim: filters.dateEnd || null,
      materia: filters.disciplineId || null,
      origem: filters.origin || null,
      tipo: filters.studyType || null,
      tecnica: filters.technique || null,
      tempo: filters.timeRange || null,
      foco: filters.focusRange || null,
    })
  }, [writeUrlFilters, viewMode, calendarYear, calendarMonth, filters])
  const filterPanelRef = useRef<HTMLDivElement>(null)
  const filterButtonRef = useRef<HTMLButtonElement>(null)

  const loadHistory = useCallback(async () => {
    setLoading(true)
    try {
      // Fase F.2: payload enxuto (só o que a lista, os filtros e os totais
      // usam); a linha completa é buscada ao clicar em "Editar".
      const { data: payload, error } = await actionsRef.current.getList()
      const data = payload ? unpackHistoryList(payload) : null
      if (error) {
        setQueryError(true)
        Sentry.captureMessage("Falha ao carregar histórico", {
          level: "error",
          extra: { feature: "historico", error },
        })
        toast.error("Erro ao carregar histórico: " + error)
      } else if (data) {
        setQueryError(false)
        // Preserva os itens pendentes locais (Fase C): o servidor nunca vai
        // devolvê-los (ainda não existem lá), então eles não fazem parte de
        // `data` — sem isto, cada refresh do Histórico os apagaria da tela.
        setSessions((prev) => {
          const stillPending = prev.filter((s) => s._offlinePending)
          return [...(data as HistorySession[]), ...stillPending]
        })
      }
    } catch (err) {
      // Falha de rede ao chamar a Server Action (ex.: offline) — item 6:
      // isto não pode derrubar a tela nem esconder os estudos pendentes já
      // visíveis localmente. O indicador global de conectividade (item 14)
      // já avisa o usuário; aqui só evitamos um erro não tratado.
      Sentry.captureException(err instanceof Error ? err : new Error(String(err)), {
        extra: { feature: "historico", step: "load_history_offline" },
      })
    }
    setLoading(false)
  }, [])

  const loadMonthlyHistory = useCallback(async (year: number, month: number) => {
    // G2.24: só a chamada mais recente pode alterar a tela (o aluno pode trocar de
    // mês antes de a anterior voltar) e o erro vira estado do mês escolhido.
    const requestId = monthlyRequests.current.begin()
    dispatchMonthlyLoad({ type: "start", year, month })
    setLoadingMonthly(true)
    let failed = false
    // G2.23: chamada rejeitada (rede) deixava o calendário em "carregando"
    // para sempre e gerava uma promessa rejeitada sem tratamento.
    try {
      const { data, error } = await actionsRef.current.getMonthly(year, month)
      if (!monthlyRequests.current.isLatest(requestId)) return
      if (error || !data) {
        failed = true
      } else {
        setMonthlySessions(data)
      }
    } catch {
      if (!monthlyRequests.current.isLatest(requestId)) return
      failed = true
    }
    dispatchMonthlyLoad({ type: failed ? "failure" : "success", year, month })
    if (failed) {
      // O toast complementa o painel de erro; o `id` evita empilhar o mesmo aviso
      // a cada nova tentativa.
      toast.error("Não foi possível carregar o calendário deste mês.", { id: "history-calendar-error" })
    }
    setLoadingMonthly(false)
  }, [])

  // Insere/substitui a sessão REAL retornada pelo banco no estado local,
  // deduplicando por id. O agrupamento por dia (dayGroups) recalcula sozinho.
  const upsertSession = useCallback(
    (saved: HistorySession) => {
      setSessions((prev) => {
        const index = prev.findIndex((s) => s.id === saved.id)
        if (index !== -1) {
          const next = [...prev]
          next[index] = saved
          return next
        }
        return [...prev, saved]
      })

      setMonthlySessions((prev) => {
        const day = getDayInSaoPaulo(saved.started_at)
        if (!day) return prev
        const [year, month] = day.split("-").map(Number)
        if (year !== calendarYear || month !== calendarMonth) return prev
        const index = prev.findIndex((s) => s.id === saved.id)
        if (index !== -1) {
          const next = [...prev]
          next[index] = saved
          return next
        }
        return [...prev, saved]
      })
    },
    [calendarYear, calendarMonth],
  )

  // Qualquer instância do modal (incluindo a do botão flutuante global, que
  // NÃO passa por handleModalClose) notifica o Histórico após salvar/editar.
  useEffect(() => {
    const handler = (event: Event) => {
      const saved = readStudySessionSaved(event)
      if (!saved) {
        Sentry.captureMessage("Evento de sessão salva sem sessão válida", {
          extra: { feature: "historico" },
        })
        return
      }
      upsertSession(saved as HistorySession)
    }
    window.addEventListener(STUDY_SESSION_SAVED_EVENT, handler)
    return () => window.removeEventListener(STUDY_SESSION_SAVED_EVENT, handler)
  }, [upsertSession])

  // Fase C (offline-first) — item 6: um estudo salvo offline aparece aqui
  // IMEDIATAMENTE (evento separado de STUDY_SESSION_SAVED_EVENT — ver
  // study-session-events.ts — porque ainda não existe no servidor).
  useEffect(() => {
    const handleQueued = (event: Event) => {
      const saved = readStudySessionQueued(event)
      if (saved) upsertSession(saved as HistorySession)
    }
    const handleResolved = (event: Event) => {
      const operationId = readStudySessionOfflineResolved(event)
      if (!operationId) return
      // A sincronização terminou (com sucesso ou erro definitivo) — o
      // placeholder local dá lugar ao registro real (já upsertado pelo
      // handler de STUDY_SESSION_SAVED_EVENT acima) ou simplesmente sai da
      // lista, sem duplicar a linha do tempo.
      setSessions((prev) => prev.filter((s) => s.id !== `pending:${operationId}`))
    }
    window.addEventListener(STUDY_SESSION_QUEUED_EVENT, handleQueued)
    window.addEventListener(STUDY_SESSION_OFFLINE_RESOLVED_EVENT, handleResolved)
    return () => {
      window.removeEventListener(STUDY_SESSION_QUEUED_EVENT, handleQueued)
      window.removeEventListener(STUDY_SESSION_OFFLINE_RESOLVED_EVENT, handleResolved)
    }
  }, [upsertSession])

  // Fase C, item 16 do teste real: fechar/reabrir o app deve continuar
  // mostrando os estudos ainda não sincronizados — eles vivem no IndexedDB
  // (sync_queue), não em memória, então precisam ser recarregados no mount.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const userId = await getClientUserId()
      if (!userId || cancelled) return
      const [pending, syncing, failed] = await Promise.all([
        syncQueue.getByStatus(userId, "PENDING"),
        syncQueue.getByStatus(userId, "SYNCING"),
        syncQueue.getByStatus(userId, "FAILED"),
      ])
      const ops = [...pending, ...syncing, ...failed].filter(
        (op) => op.type === "STUDY_SESSION_CREATE",
      )
      if (ops.length === 0 || cancelled) return
      setSessions((prev) => {
        const existingIds = new Set(prev.map((s) => s.id))
        const additions = ops
          .map((op) =>
            buildPendingStudySession(op.payload as Record<string, unknown>, op.operationId, userId),
          )
          .filter((s) => !existingIds.has(s.id)) as HistorySession[]
        return additions.length > 0 ? [...prev, ...additions] : prev
      })
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // Com initialData a lista já veio do servidor; refresh explícito e
  // eventos de sessão salva continuam atualizando normalmente.
  const skipInitialLoadRef = useRef(Boolean(initialData))
  useEffect(() => {
    if (skipInitialLoadRef.current) {
      skipInitialLoadRef.current = false
      return
    }
    const timer = setTimeout(() => {
      void loadHistory()
    }, 0)
    return () => clearTimeout(timer)
  }, [loadHistory])

  useEffect(() => {
    if (viewMode !== "calendar") return
    const timer = setTimeout(() => {
      void loadMonthlyHistory(calendarYear, calendarMonth)
    }, 0)
    return () => clearTimeout(timer)
  }, [viewMode, calendarYear, calendarMonth, loadMonthlyHistory])

  const clearImportFilter = () => {
    setImportFilterId(null)
    const url = new URL(window.location.href)
    url.searchParams.delete("import")
    window.history.replaceState({}, "", url.toString())
  }

  // Close filter panel on outside click or ESC
  useEffect(() => {
    if (!showFilters) return
    const handleClick = (e: MouseEvent) => {
      if (
        filterPanelRef.current &&
        !filterPanelRef.current.contains(e.target as Node) &&
        filterButtonRef.current &&
        !filterButtonRef.current.contains(e.target as Node)
      ) {
        setShowFilters(false)
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowFilters(false)
    }
    document.addEventListener("mousedown", handleClick)
    document.addEventListener("keydown", handleKey)
    return () => {
      document.removeEventListener("mousedown", handleClick)
      document.removeEventListener("keydown", handleKey)
    }
  }, [showFilters])

  // Unique disciplines from sessions
  const disciplines = useMemo(() => {
    const map = new Map<string, string>()
    sessions.forEach((s) => {
      const id = s.discipline_id
      const name = s.disciplines?.name || "Estudo Livre"
      if (id && !map.has(id)) map.set(id, name)
    })
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }))
  }, [sessions])

  // Unique origins from sessions (imported sessions only)
  const origins = useMemo(() => {
    const map = new Map<string, string>()
    sessions.forEach((s) => {
      if (!s.origin_source) return
      const name = s.origin_source_name || originDisplayName(s.origin_source ?? null, null)
      if (!map.has(name)) map.set(name, name)
    })
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }))
  }, [sessions])

  // Apply filters (Fase F.1: lógica movida sem alteração para
  // lib/filter-history-sessions.ts, onde é coberta por testes)
  const filteredSessions = useMemo(
    () => filterHistorySessions(sessions, filters, importFilterId),
    [sessions, filters, importFilterId],
  )

  const filteredMonthlySessions = useMemo(() => {
    let result = [...monthlySessions]

    if (importFilterId) {
      result = result.filter((s) => s.import_batch_id === importFilterId)
    }
    // Calendário não usa filtro de data início/fim
    if (filters.disciplineId) {
      result = result.filter((s) => s.discipline_id === filters.disciplineId)
    }
    if (filters.origin) {
      if (filters.origin === "mentor") {
        result = result.filter((s) => !s.origin_source)
      } else {
        result = result.filter((s) => s.origin_source_name === filters.origin)
      }
    }
    if (filters.studyType) {
      result = result.filter((s) => s.study_type === filters.studyType)
    }
    if (filters.technique) {
      result = result.filter((s) => s.technique === filters.technique)
    }
    if (filters.timeRange) {
      result = result.filter((s) => {
        const mins = s.duration_minutes || 0
        switch (filters.timeRange) {
          case "0-30":
            return mins <= 30
          case "30-60":
            return mins > 30 && mins <= 60
          case "60-120":
            return mins > 60 && mins <= 120
          case "120+":
            return mins > 120
          default:
            return true
        }
      })
    }
    if (filters.focusRange) {
      result = result.filter((s) => {
        const rawFocus = s.metadata?.["focus_percentage"]
        if (rawFocus === null || rawFocus === undefined) return false
        const focus = Number(rawFocus)
        switch (filters.focusRange) {
          case "0-49":
            return focus >= 0 && focus < 50
          case "50-69":
            return focus >= 50 && focus < 70
          case "70-89":
            return focus >= 70 && focus < 90
          case "90-100":
            return focus >= 90 && focus <= 100
          default:
            return true
        }
      })
    }

    return result
  }, [monthlySessions, filters, importFilterId])

  // KPIs from filtered (todas as sessões estão em memória → soma sempre precisa)
  const activeFilterCount = countActiveFilters(filters)
  // G2.24: leitura do mês falhou → o resumo não pode afirmar "0 sessões neste mês".
  const monthlyUnavailable =
    viewMode === "calendar" && !loadingMonthly && hasMonthlyError(monthlyLoad, calendarYear, calendarMonth)
  // Fase 3D: carregamento/erro nunca é zero falso na faixa de métricas —
  // calendário carregando mostrava 0h/0 sessões (e, ao trocar de mês, os
  // números do mês anterior). Sem leitura pronta do recorte, tudo é "—".
  const summaryState = historySummaryState({
    viewMode,
    listLoading: loading,
    listError: queryError,
    listHasData: sessions.length > 0,
    monthly: monthlyLoad,
    monthlyLoading: loadingMonthly,
    year: calendarYear,
    month: calendarMonth,
  })
  const summaryUnavailable = summaryState !== "ready"
  let summaryHint: string | undefined
  if (summaryState === "loading") summaryHint = "carregando…"
  else if (summaryState === "error") summaryHint = "indisponível"
  const currentSessions = viewMode === "calendar" ? filteredMonthlySessions : filteredSessions
  const totalMinutes = sumSessionMinutes(currentSessions)
  // A1: mesma conta das outras telas (metadata das sessões filtradas, com
  // clamp por sessão); sem questões, acurácia null → "—", não "0%".
  const questionTotals = combineQuestionTotals(
    [],
    currentSessions.map((s) => s.metadata),
  )
  const totalAnswered = questionTotals.answered
  const totalCorrect = questionTotals.correct
  const totalWrong = questionTotals.wrong
  const accuracy = questionTotals.accuracyPercentage
  const totalPagesRead = currentSessions.reduce(
    (acc, s) => acc + clampCount(s.metadata?.["pages_read"]),
    0,
  )

  // Agrupamento por dia (fuso America/Sao_Paulo): data → total real → atividades → sessões (mais recente primeiro)
  const dayGroups = useMemo(() => {
    const map = new Map<string, HistorySession[]>()
    for (const s of filteredSessions) {
      const day = getStudyDate(s)
      if (!day) continue
      const list = map.get(day)
      if (list) list.push(s)
      else map.set(day, [s])
    }
    const groups: DayGroup[] = []
    for (const [day, daySessions] of map.entries()) {
      const sorted = [...daySessions].sort((a, b) => {
        const t = (s: HistorySession) => new Date(s.started_at || s.created_at || 0).getTime()
        return t(b) - t(a)
      })
      groups.push({
        day,
        label: formatDayLabel(day),
        totalSeconds: sorted.reduce((acc, s) => acc + sessionRealSeconds(s), 0),
        activityCount: sorted.length,
        sessions: sorted,
      })
    }
    groups.sort((a, b) => (a.day < b.day ? 1 : -1))
    return groups
  }, [filteredSessions])

  // Fase F (performance): a lista desenha dias inteiros aos poucos (≈150
  // registros na 1ª tela, +300 por clique) em vez de ≈2.800 linhas de uma vez.
  // Totais, contagens e filtros continuam valendo para TODAS as sessões. Ao
  // mudar qualquer filtro a lista volta ao começo (o limite é guardado junto
  // com a "assinatura" dos filtros em que foi ampliado).
  const filtersSignature = JSON.stringify(filters)
  const [visibleBudget, setVisibleBudget] = useState({
    signature: filtersSignature,
    sessions: HISTORY_INITIAL_VISIBLE_SESSIONS,
  })
  const sessionBudget =
    visibleBudget.signature === filtersSignature
      ? visibleBudget.sessions
      : HISTORY_INITIAL_VISIBLE_SESSIONS
  const visibleDays = useMemo(
    () => selectVisibleDayGroups(dayGroups, sessionBudget),
    [dayGroups, sessionBudget],
  )
  const handleShowMoreDays = () => {
    setVisibleBudget({
      signature: filtersSignature,
      sessions: visibleDays.visibleSessionCount + HISTORY_VISIBLE_SESSIONS_STEP,
    })
  }

  // Fase F.2: a lista só tem os campos de exibição; o modal de edição precisa
  // da linha COMPLETA (notes, metadata inteiro — que é espalhado no update).
  // Busca só aquela sessão; se falhar, não abre o modal com dados parciais
  // (salvar com dados parciais apagaria campos da sessão).
  const handleEditSession = async (session: HistorySession) => {
    let full: Record<string, unknown> | null = null
    let error: string | null = null
    try {
      ;({ data: full, error } = await actionsRef.current.getSessionForEdit(session.id))
    } catch {
      error = "falha de conexão"
    }
    if (error || !full) {
      toast.error("Não foi possível abrir a sessão para edição: " + (error ?? "sessão não encontrada"))
      return
    }
    setEditingSession(full as unknown as HistorySession)
    openRegisterModal()
  }

  const handleModalClose = (open: boolean) => {
    setIsRegisterOpen(open)
    if (!open) {
      setEditingSession(null)
      // Fase F.2: sem recarregar o histórico inteiro ao fechar o modal. Um
      // estudo salvo/editado já entra na lista pelo STUDY_SESSION_SAVED_EVENT
      // (ou QUEUED, offline) com a linha real do banco — o mesmo mecanismo que
      // já atualizava o Histórico quando se salva pelo botão flutuante global.
      // Antes, até "Cancelar" recarregava as ~2.800 sessões.
      if (viewMode === "calendar") {
        void loadMonthlyHistory(calendarYear, calendarMonth)
      }
    }
  }

  const handleDeleteSession = (sessionId: string) => {
    setPendingDeleteId(sessionId)
  }

  const confirmDeleteSession = async () => {
    if (!pendingDeleteId || deletingSessionRef.current) return
    const sessionId = pendingDeleteId
    deletingSessionRef.current = true
    setIsDeletingSession(true)
    // Remove da lista e do calendário: os totais do topo e o agrupamento por
    // dia derivam dessas listas, então revertem na hora, sem recarregar.
    const removeLocally = () => {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      setMonthlySessions((prev) => prev.filter((s) => s.id !== sessionId))
      setPendingDeleteId(null)
      router.refresh()
    }
    try {
      const { error, warning } = await actionsRef.current.deleteSession(sessionId)
      if (error) {
        // Idempotência na tela: se a sessão já não existe no servidor (ex.:
        // excluída em outra aba), a linha local está obsoleta — sai da lista
        // em vez de prender o usuário num diálogo que sempre falha. Qualquer
        // outro erro mantém a sessão visível (nada de sucesso falso).
        if (error.includes("não encontrada")) {
          toast.info("Essa sessão já não estava mais no histórico.")
          removeLocally()
          return
        }
        toast.error("Erro ao excluir: " + error)
        return
      }
      // `warning` = sessão excluída, mas algo posterior falhou (ciclo/cache):
      // avisa sem fingir que a exclusão não aconteceu.
      if (warning) {
        toast.warning(warning)
      } else {
        toast.success("Sessão excluída com sucesso")
      }
      removeLocally()
    } catch {
      Sentry.captureMessage("Erro inesperado ao excluir sessão de estudo", {
        extra: { feature: "historico" },
      })
      toast.error("Erro inesperado ao excluir")
    } finally {
      deletingSessionRef.current = false
      setIsDeletingSession(false)
    }
  }

  const handleClearFilters = () => {
    setFilters(EMPTY_FILTERS)
  }

  return (
    <div className="space-y-5">
      {/* Top Header Actions */}
      <div className="flex flex-col sm:flex-row items-start justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          {/* G2.23: padrão APG com ATIVAÇÃO MANUAL — as setas só movem o foco;
              Enter/Espaço (ou clique) troca a visão. O Calendário busca o mês
              no servidor, então trocar de aba a cada seta dispararia leituras. */}
          <div
            role="tablist"
            aria-label="Visualização do histórico"
            className="inline-flex items-center bg-muted p-0.5 rounded-md"
            onKeyDown={(event) => handleTabListKeyDown(event, { activation: "manual" })}
          >
            <button
              type="button"
              onClick={() => setViewMode("list")}
              role="tab"
              id={listTabId}
              aria-selected={viewMode === "list"}
              aria-controls={viewPanelId}
              tabIndex={viewMode === "list" ? 0 : -1}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${viewMode === "list" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
            >
              <HistoryIcon aria-hidden className="h-3.5 w-3.5" />
              Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode("calendar")}
              role="tab"
              id={calendarTabId}
              aria-selected={viewMode === "calendar"}
              aria-controls={viewPanelId}
              tabIndex={viewMode === "calendar" ? 0 : -1}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${viewMode === "calendar" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
            >
              <Clock aria-hidden className="h-3.5 w-3.5" />
              Calendário
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto sm:flex-1 sm:justify-end flex-wrap">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  onClick={openImportModal}
                  onMouseEnter={() => void loadImportHistoryModal()}
                  onFocus={() => void loadImportHistoryModal()}
                  onTouchStart={() => void loadImportHistoryModal()}
                  aria-label="Importar histórico" 
                  className="gap-2 max-sm:px-3"
                >
                  <Upload aria-hidden className="h-4 w-4" />
                  <span className="hidden sm:inline">Importar histórico</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Importar histórico de estudos de outra plataforma
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>

          {/* Ações administrativas menos frequentes: hierarquia mais discreta (ghost) */}
          <Button
            variant="ghost"
            onClick={openManageModal}
            onMouseEnter={() => void loadManageImportsModal()}
            onFocus={() => void loadManageImportsModal()}
            onTouchStart={() => void loadManageImportsModal()}
            aria-label="Gerenciar importações"
            title="Gerenciar importações"
            className="text-muted-foreground hover:text-foreground gap-2 max-sm:px-3"
          >
            <Database aria-hidden className="h-4 w-4" />
            <span className="hidden sm:inline">Gerenciar importações</span>
          </Button>

          {/* Fase E: removido o botão "Cargo alvo" — ele nunca teve ação (entrou
              sem onClick no commit 5acd970) e o Histórico não tem filtro nem
              vínculo por cargo/concurso para ele acionar. */}
          <div className="relative max-sm:ml-auto">
            <Button
              ref={filterButtonRef}
              variant="outline"
              onClick={() => setShowFilters(!showFilters)}
              aria-expanded={showFilters}
              aria-label={
                activeFilterCount > 0
                  ? `Filtros (${activeFilterCount} ${pluralWord(activeFilterCount, "ativo", "ativos")})`
                  : "Filtros"
              }
              className={`gap-2 max-sm:px-3 ${activeFilterCount > 0 ? "border-primary/40 text-primary" : ""}`}
            >
              <Filter aria-hidden className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Filtros</span>
              {activeFilterCount > 0 ? <span className="tabular-nums">({activeFilterCount})</span> : null}
            </Button>

            {showFilters && (
              <div
                ref={filterPanelRef}
                className="absolute right-0 top-full z-50 mt-2 max-h-[70dvh] w-[min(360px,calc(100vw-2rem))] space-y-3 overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-4 shadow-lg"
              >
                {/* Date Start */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Data Início
                  </label>
                  <input
                    type="date"
                    value={filters.dateStart}
                    onChange={(e) => setFilters((f) => ({ ...f, dateStart: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  />
                </div>

                {/* Date End */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Data Fim
                  </label>
                  <input
                    type="date"
                    value={filters.dateEnd}
                    onChange={(e) => setFilters((f) => ({ ...f, dateEnd: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  />
                </div>

                {/* Discipline */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Disciplina
                  </label>
                  <select
                    value={filters.disciplineId}
                    onChange={(e) => setFilters((f) => ({ ...f, disciplineId: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  >
                    <option value="">Todas</option>
                    {disciplines.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Origin */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Origem
                  </label>
                  <select
                    value={filters.origin}
                    onChange={(e) => setFilters((f) => ({ ...f, origin: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  >
                    <option value="">Todas as origens</option>
                    <option value="mentor">Nomeia</option>
                    {origins.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Study Type */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Tipo de Estudo
                  </label>
                  <select
                    value={filters.studyType}
                    onChange={(e) => setFilters((f) => ({ ...f, studyType: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  >
                    <option value="">Todos</option>
                    {STUDY_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Technique / Mode */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Modo
                  </label>
                  <select
                    value={filters.technique}
                    onChange={(e) => setFilters((f) => ({ ...f, technique: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  >
                    <option value="">Todos</option>
                    {TECHNIQUES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Time Range */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Tempo Estudado
                  </label>
                  <select
                    value={filters.timeRange}
                    onChange={(e) => setFilters((f) => ({ ...f, timeRange: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  >
                    <option value="">Todos</option>
                    <option value="0-30">Até 30 min</option>
                    <option value="30-60">30–60 min</option>
                    <option value="60-120">1–2 horas</option>
                    <option value="120+">Mais de 2 horas</option>
                  </select>
                </div>

                {/* Focus Range */}
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Foco
                  </label>
                  <select
                    value={filters.focusRange}
                    onChange={(e) => setFilters((f) => ({ ...f, focusRange: e.target.value }))}
                    className="w-full h-9 px-2.5 text-base sm:text-[13px] border border-input rounded-md bg-card max-md:min-h-10"
                  >
                    <option value="">Todos</option>
                    <option value="0-49">0–49%</option>
                    <option value="50-69">50–69%</option>
                    <option value="70-89">70–89%</option>
                    <option value="90-100">90–100%</option>
                  </select>
                </div>

                {/* Buttons */}
                <div className="flex gap-2 pt-2 border-t">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleClearFilters}
                    className="flex-1"
                  >
                    Limpar
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setShowFilters(false)}
                    className="flex-1"
                  >
                    Aplicar
                  </Button>
                </div>
              </div>
            )}
          </div>
          <Button
            onClick={openRegisterModal}
            onMouseEnter={() => void loadStudyRegisterModal()}
            onFocus={() => void loadStudyRegisterModal()}
            onTouchStart={() => void loadStudyRegisterModal()}
          >
            Adicionar estudo
          </Button>
        </div>
      </div>

      {/* Resumo do período: uma única superfície com hierarquia (não 4 cards repetidos) */}
      <MetricStrip>
        <Metric
          label="Tempo de estudo"
          value={summaryUnavailable ? "—" : formatDurationMinutes(totalMinutes)}
          hint={summaryHint}
        />
        <Metric
          label="Desempenho"
          value={summaryUnavailable ? "—" : formatPercentOrDash(accuracy, totalAnswered > 0)}
          hint={performanceHint(
            summaryUnavailable,
            summaryHint,
            totalAnswered,
            totalCorrect,
            totalWrong,
          )}
        />
        {viewMode === "list" ? (
          <Metric
            label="Sessões"
            value={summaryUnavailable ? "—" : filteredSessions.length.toLocaleString("pt-BR")}
            hint={unavailableOrFilterHint(summaryUnavailable, summaryHint, activeFilterCount)}
          />
        ) : (
          <Metric
            label="Sessões"
            value={summaryUnavailable ? "—" : filteredMonthlySessions.length}
            hint={monthlySessionsHint(
              summaryUnavailable,
              monthlyUnavailable,
              summaryHint,
              activeFilterCount,
            )}
          />
        )}
        <Metric
          label="Páginas lidas"
          value={summaryUnavailable ? "—" : totalPagesRead}
          hint={summaryHint}
        />
      </MetricStrip>

      {/* Registros */}
      {importFilterId && !summaryUnavailable && (
        <div className="flex items-center justify-between gap-3 border-l-2 border-primary bg-primary/5 px-4 py-2.5">
          <div className="space-y-0.5 min-w-0">
            <p className="text-[13px] font-medium text-foreground">Filtrando uma importação</p>
            <p className="text-xs text-muted-foreground truncate">
              {filteredSessions.length} sessão{filteredSessions.length !== 1 ? "es" : ""} desta
              importação.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={clearImportFilter}
            className="shrink-0"
          >
            Limpar filtro
          </Button>
        </div>
      )}

      <div
        role="tabpanel"
        id={viewPanelId}
        aria-labelledby={viewMode === "calendar" ? calendarTabId : listTabId}
        className="space-y-4"
      >
        {(() => {
          if (viewMode === "calendar") {
            return (
              <StudyCalendar
                sessions={summaryState === "ready" ? filteredMonthlySessions : []}
                currentYear={calendarYear}
                currentMonth={calendarMonth}
                onNavigate={(y, m) => {
                  setCalendarYear(y)
                  setCalendarMonth(m)
                }}
                onEditSession={handleEditSession}
                onDeleteSession={handleDeleteSession}
                isLoading={loadingMonthly}
                hasError={!loadingMonthly && hasMonthlyError(monthlyLoad, calendarYear, calendarMonth)}
                onRetry={() => void loadMonthlyHistory(calendarYear, calendarMonth)}
                filtered={activeFilterCount > 0 || importFilterId !== null}
              />
            )
          }

          if (loading)
            return (
              <div aria-hidden className="space-y-5">
                {[1, 2].map((section) => (
                  <div key={section} className="space-y-2">
                    <div className="h-4 w-40 rounded bg-muted animate-skeleton" />
                    <div className="divide-y divide-border rounded-lg border border-border bg-card">
                      {[1, 2, 3].map((row) => (
                        <div
                          key={row}
                          className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2.5 sm:grid-cols-[3.5rem_minmax(0,1fr)_5.5rem_4.5rem_4.5rem]"
                        >
                          <div className="h-3 w-10 rounded bg-muted animate-skeleton" />
                          <div className="min-w-0 space-y-1.5">
                            <div className="h-3.5 w-56 max-w-full rounded bg-muted animate-skeleton" />
                            <div className="h-3 w-40 max-w-full rounded bg-muted animate-skeleton" />
                          </div>
                          <div className="h-3.5 w-12 rounded bg-muted animate-skeleton" />
                          <div className="hidden h-3 w-12 rounded bg-muted animate-skeleton sm:block" />
                          <div className="hidden h-8 w-16 rounded bg-muted animate-skeleton sm:block" />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          if (queryError)
            return (
              <div className="flex flex-col items-center justify-center py-8 text-center space-y-2 border border-border rounded-lg bg-card">
                <AlertTriangle aria-hidden className="h-5 w-5 text-destructive" />
                <h3 className="text-sm font-medium text-foreground">
                  Não foi possível carregar seu histórico
                </h3>
                <p className="text-[13px] text-muted-foreground">
                  Ocorreu um erro ao consultar seus registros. Tente novamente em instantes.
                </p>
                <Button
                  size="sm"
                  onClick={() => void loadHistory()}
                  className="mt-2"
                >
                  Tentar novamente
                </Button>
              </div>
            )
          if (filteredSessions.length === 0)
            return (
              <div className="flex flex-col items-center justify-center py-8 text-center space-y-2 border border-border rounded-lg bg-card">
                <HistoryIcon aria-hidden className="h-5 w-5 text-muted-foreground/70" />
                <h3 className="text-sm font-medium text-foreground">
                  {activeFilterCount > 0
                    ? "Nenhum estudo encontrado com os filtros selecionados"
                    : "Nenhum estudo registrado"}
                </h3>
                <p className="text-[13px] text-muted-foreground max-w-sm">
                  {activeFilterCount > 0
                    ? "Tente ajustar ou limpar os filtros para ver seus registros."
                    : "Comece um estudo ou registre manualmente para acompanhar seu progresso."}
                </p>
                <div className="flex items-center gap-2 pt-2">
                  <Button
                    size="sm"
                    onClick={openRegisterModal}
                    onMouseEnter={() => void loadStudyRegisterModal()}
                    onFocus={() => void loadStudyRegisterModal()}
                    onTouchStart={() => void loadStudyRegisterModal()}
                  >
                    Adicionar estudo
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={openImportModal}
                    onMouseEnter={() => void loadImportHistoryModal()}
                    onFocus={() => void loadImportHistoryModal()}
                    onTouchStart={() => void loadImportHistoryModal()}
                  >
                    Importar histórico
                  </Button>
                </div>
                {activeFilterCount > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleClearFilters}
                  >
                    Limpar filtros
                  </Button>
                )}
              </div>
            )
          // Redesign 2.0 — registro em formato de diário/log: um bloco por
          // dia, linhas compactas separadas por divisórias (sem um card por
          // registro). Pendência offline é informação funcional discreta.
          return (
            <div className="space-y-5">
              {activeFilterCount > 0 && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  {filteredSessions.length} resultado{filteredSessions.length !== 1 ? "s" : ""} com os filtros atuais
                </p>
              )}

              {visibleDays.visible.map((day) => (
                <section key={day.day} aria-label={day.label} className="space-y-2">
                  <div className="flex items-baseline justify-between gap-3 flex-wrap">
                    <div className="flex items-baseline gap-2">
                      <h2 className="type-h3 text-foreground">{day.label}</h2>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {day.activityCount} registro{day.activityCount !== 1 ? "s" : ""}
                      </span>
                    </div>
                    <span className="text-[13px] tabular-nums text-foreground">
                      <span className="text-muted-foreground">Total </span>
                      {formatDuration(day.totalSeconds)}
                    </span>
                  </div>

                  <ul className="rounded-lg border border-border bg-card divide-y divide-border">
                    {day.sessions.map((session) => {
                      const disc = session.disciplines
                      const color = disciplineColorHex(
                        session.discipline_id || "",
                        disc?.color_hex ?? null,
                      )
                      const studyTypeLabel = session.study_type
                        ? STUDY_TYPES.find((t) => t.value === session.study_type)?.label ||
                          session.study_type
                        : null
                      const sessionQuestions = sessionQuestionTotals(session.metadata)
                      const questionsAnswered = sessionQuestions.answered
                      const flashcardsReviewed = clampCount(session.metadata?.["flashcards_reviewed"])
                      return (
                        <li
                          key={session.id}
                          className="group grid grid-cols-[3.25rem_minmax(0,1fr)_auto] sm:grid-cols-[3.5rem_minmax(0,1fr)_5.5rem_4.5rem_4.5rem] items-center gap-x-3 gap-y-1 px-3 py-2.5 hover:bg-muted/30 transition-colors"
                        >
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {formatSavedAt(session.started_at) || "—"}
                          </span>

                          <div className="min-w-0">
                            <p className="flex items-center gap-2 min-w-0">
                              <span
                                aria-hidden
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{ backgroundColor: color }}
                              />
                              <span className="line-clamp-2 sm:line-clamp-1 break-words text-sm font-medium text-foreground">
                                {disc?.name || "Estudo livre"}
                              </span>
                            </p>
                            <p
                              className="pl-4 text-xs text-muted-foreground truncate"
                              title={disc?.name || "Estudo livre"}
                            >
                              {[
                                studyTypeLabel,
                                session.origin_source
                                  ? `Importado · ${originDisplayName(
                                      session.origin_source,
                                      session.origin_source_name,
                                    )}`
                                  : null,
                                questionsAnswered > 0
                                  ? `Questões ${sessionQuestions.correct}/${questionsAnswered}`
                                  : null,
                                flashcardsReviewed > 0
                                  ? `Flashcards ${flashcardsReviewed} (${pluralize(Math.min(flashcardsReviewed, clampCount(session.metadata?.["flashcards_correct"])), "acerto", "acertos")})`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                            {session._offlinePending && (
                              <p className="pl-4 mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                <CloudOff aria-hidden className="h-3 w-3" />
                                Pendente de sincronização
                              </p>
                            )}
                          </div>

                          <span className="text-[13px] tabular-nums font-medium text-foreground text-right">
                            {formatDuration(sessionRealSeconds(session))}
                          </span>

                          <span className="hidden sm:block text-xs tabular-nums text-muted-foreground text-right">
                            {session.metadata?.["focus_percentage"] !== null &&
                            session.metadata?.["focus_percentage"] !== undefined
                              ? `Foco ${formatPercentOrDash(Math.min(100, clampCount(session.metadata["focus_percentage"])))}`
                              : "—"}
                          </span>

                          <div className="col-start-3 row-start-2 sm:col-start-auto sm:row-start-auto flex items-center justify-end gap-0.5">
                            {!session._offlinePending && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleEditSession(session)}
                                  className="h-8 w-8 inline-flex items-center justify-center rounded-md text-muted-foreground/70 hover:text-foreground hover:bg-muted transition-colors max-md:h-10 max-md:w-10"
                                  title="Editar"
                                  aria-label="Editar registro"
                                >
                                  <SquarePen className="h-3.5 w-3.5" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDeleteSession(session.id)}
                                  className="h-8 w-8 inline-flex items-center justify-center rounded-md text-muted-foreground/70 hover:text-destructive hover:bg-destructive/10 transition-colors max-md:h-10 max-md:w-10"
                                  title="Excluir"
                                  aria-label="Excluir registro"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ))}

              {visibleDays.hiddenDayCount > 0 && (
                <div className="flex flex-col items-center gap-1 pt-2">
                  <Button variant="outline" size="sm" onClick={handleShowMoreDays}>
                    Mostrar dias anteriores
                  </Button>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {visibleDays.visibleSessionCount.toLocaleString("pt-BR")} de{" "}
                    {(visibleDays.visibleSessionCount + visibleDays.hiddenSessionCount).toLocaleString("pt-BR")}{" "}
                    {pluralWord(
                      visibleDays.visibleSessionCount + visibleDays.hiddenSessionCount,
                      "registro exibido",
                      "registros exibidos",
                    )}
                  </p>
                </div>
              )}
            </div>
          )
        })()}
      </div>

      {(isRegisterOpen || registerModalMounted) && (
        <StudyRegisterModal
          open={isRegisterOpen}
          onOpenChange={handleModalClose}
          mode={editingSession ? "edit" : "create"}
          {...(editingSession ? { sessionToEdit: editingSession } : {})}
        />
      )}

      {(isImportOpen || importModalMounted) && (
        <ImportHistoryModal
          open={isImportOpen}
          onOpenChange={setIsImportOpen}
          onImported={() => {
            void loadHistory()
          }}
        />
      )}

      {(isManageOpen || manageModalMounted) && (
        <ManageImportsModal
          open={isManageOpen}
          onOpenChange={setIsManageOpen}
          onChanged={() => {
            void loadHistory()
          }}
          onImportClick={openImportModal}
        />
      )}

      <Dialog
        open={pendingDeleteId !== null}
        onOpenChange={(open) => {
          if (!open && !isDeletingSession) setPendingDeleteId(null)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Excluir sessão de estudo?</DialogTitle>
            <DialogDescription>
              Esta ação remove a sessão do histórico e recalcula seus totais. Não pode ser desfeita.
              Revisões já respondidas e tentativas de questões são registros separados e não são apagados.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isDeletingSession}
              onClick={() => setPendingDeleteId(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isDeletingSession}
              onClick={() => void confirmDeleteSession()}
            >
              {isDeletingSession ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                  Excluindo...
                </>
              ) : (
                "Excluir sessão"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
