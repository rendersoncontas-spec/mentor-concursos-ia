"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react" 

import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ClipboardList,
  Eye,
  ListCheck,
  Loader2,
  Plus,
  Timer,
  TrendingDown,
  TrendingUp,
  Trash2,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { canonicalizeSimuladoRecords } from "@/application/simulados/simulado-identity"
import {
  buildSimuladoQuickTemplate,
  type SimuladoQuickTemplate,
} from "@/application/simulados/simulado-quick-template"
import {
  EMPTY_DISCIPLINE_IDENTITY,
  subjectIdentityKey,
  type DisciplineIdentitySnapshot,
} from "@/domain/disciplines/discipline-identity"
import {
  buildEvolutionPoints,
  buildSubjectBreakdown,
  buildSubjectWeightedContributions,
  computePanelStats,
  computeWeightedPanelStats,
  computeWeightedResult,
  describeBottleneck,
  findBottlenecks,
  formatDuration,
  hasWeightedSubjects,
  performanceBandOf,
  sortRecordsRecentFirst,
  sourceLabel,
} from "@/application/simulados/simulado-stats.service"
import {
  PERFORMANCE_BANDS,
  type SimuladoBottleneckReason,
  type SimuladoEvolutionPoint,
  type SimuladoRecord,
  type SimuladoSubjectAnalysis,
} from "@/domain/simulados/types"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { PageHeader } from "@/components/ui/page-header"
import { Badge } from "@/components/ui/badge"
import { useUrlFilters } from "@/hooks/use-url-filters"
import { pluralize, pluralWord } from "@/lib/plural"
import {
  urlFilterPositiveInt,
  urlFilterValue,
  urlFilterValueOrNull,
} from "@/lib/url-filters"
import { todayKeyInSaoPaulo } from "@/lib/sao-paulo"
import { cn } from "@/lib/utils"

import dynamic from "next/dynamic"

import { useSimuladosActions } from "../simulados-actions"
import { StudyPerformanceSection } from "./study-performance-section"

// Modal grande fora do bundle inicial da rota: chunk sob demanda,
// montado no primeiro clique e pré-carregado no hover/foco do botão.
const loadSimuladoRecordModal = () =>
  import("./simulado-record-modal").then((mod) => mod.SimuladoRecordModal)
const SimuladoRecordModal = dynamic(loadSimuladoRecordModal, { ssr: false })

const PERIOD_OPTIONS: { label: string; days: number | null }[] = [
  { label: "Todo período", days: null },
  { label: "7 dias", days: 7 },
  { label: "30 dias", days: 30 },
  { label: "90 dias", days: 90 },
  { label: "6 meses", days: 182 },
  { label: "1 ano", days: 365 },
]

function accuracyColor(accuracy: number | null): string {
  if (accuracy === null) return "text-muted-foreground"
  if (accuracy >= 85) return "text-emerald-700 dark:text-emerald-400"
  if (accuracy >= 75) return "text-primary"
  if (accuracy >= 60) return "text-amber-700 dark:text-amber-400"
  return "text-rose-600 dark:text-rose-400"
}

function formatDateBR(dateStr: string): string {
  if (!dateStr) return ""
  const [y, m, d] = dateStr.split("-")
  if (y && m && d) return `${d}/${m}/${y}`
  return dateStr
}

function pct(value: number | null): string {
  return value === null ? "—" : `${Math.round(value)}%`
}

/** Variação em p.p. com sinal; null → "—". */
function formatPp(value: number | null): string {
  if (value === null) return "—"
  const v = String(Math.abs(value)).replace(".", ",")
  let sign = ""
  if (value > 0) sign = "+"
  else if (value < 0) sign = "−"
  return `${sign}${v} p.p.`
}

/** Percentual ponderado com 1 casa pt-BR (72,5%); null → "—". */
function pctWeighted(value: number | null): string {
  return value === null
    ? "—"
    : `${value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
}

/** Nota na escala da prova: 1 casa no mínimo, até 2 (72,5 / 3,0 / 72,55). */
function formatScore(value: number): string {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })
}

/** Máxima/peso sem casa forçada: 100, 120, 1,5, 2. */
function formatDecimal(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })
}

function hasValidMaxScore(record: SimuladoRecord): record is SimuladoRecord & { maxScore: number } {
  return (
    record.maxScore !== null &&
    record.maxScore !== undefined &&
    Number.isFinite(record.maxScore) &&
    record.maxScore > 0
  )
}

function hasValidCutoffScore(record: SimuladoRecord): record is SimuladoRecord & { cutoffScore: number } {
  return (
    record.cutoffScore !== null &&
    record.cutoffScore !== undefined &&
    Number.isFinite(record.cutoffScore) &&
    record.cutoffScore >= 0
  )
}

/**
 * Diferença nota ponderada − corte (2 casas), só com máxima e corte
 * válidos: sem máxima a escala do corte não é conhecida, então nada é
 * inventado. Null quando não dá para comparar.
 */
function cutoffDifference(record: SimuladoRecord): number | null {
  if (!hasValidMaxScore(record) || !hasValidCutoffScore(record)) return null
  const { weightedScore } = computeWeightedResult(record)
  if (weightedScore === null) return null
  return Math.round((weightedScore - record.cutoffScore) * 100) / 100
}

/** "acima do corte por 2,5" / "falta 1,0 para o corte" / "faltam 3,0 para o corte" / "no corte". */
function cutoffDifferenceLabel(difference: number): string {
  if (difference === 0) return "no corte"
  if (difference > 0) return `acima do corte por ${formatScore(difference)}`
  const missing = Math.abs(difference)
  return `${pluralWord(missing, "falta", "faltam")} ${formatScore(missing)} para o corte`
}

/** Diferença detalhada do modal: "+2,5 pontos acima do corte" / "−1,0 ponto abaixo do corte". */
function cutoffDifferenceDetailLabel(difference: number): string {
  if (difference === 0) return "no corte"
  const abs = Math.abs(difference)
  const direction = difference > 0 ? "acima do corte" : "abaixo do corte"
  return `${difference > 0 ? "+" : "−"}${formatScore(abs)} ${pluralWord(abs, "ponto", "pontos")} ${direction}`
}

function cutoffDifferenceColor(difference: number): string {
  return difference >= 0
    ? "text-emerald-700 dark:text-emerald-400"
    : "text-rose-600 dark:text-rose-400"
}

type EvolutionMetric = "accuracy" | "weighted"

const BOTTLENECK_REASON_LABEL: Record<SimuladoBottleneckReason, string> = {
  BELOW_AVERAGE: "abaixo da média geral",
  LOW_PERFORMANCE: "aproveitamento abaixo de 60%",
  RECENT_DROP: "queda no último simulado",
}

const BAND_FILTER_OPTIONS = (Object.keys(PERFORMANCE_BANDS) as (keyof typeof PERFORMANCE_BANDS)[]).map((b) => ({
  value: b,
  label: PERFORMANCE_BANDS[b].label,
}))

/** Registros da primeira carga, lidos no servidor pela página. */
export interface SimuladosInitialData {
  records: SimuladoRecord[]
  identity: DisciplineIdentitySnapshot
}

export function SimuladosView({
  initialData = null,
}: {
  initialData?: SimuladosInitialData | null
}) {
  const actions = useSimuladosActions()
  const [loading, setLoading] = useState(!initialData)
  // G2.21: falha na leitura ≠ "nenhum simulado". Sem isso, um erro de rede
  // mostrava o estado vazio ("Nenhum simulado registrado") como se fosse real.
  const [loadError, setLoadError] = useState<string | null>(null)
  const [records, setRecords] = useState<SimuladoRecord[]>(initialData?.records ?? [])
  // G2.12: identidade canônica das matérias (aliases do catálogo + nome
  // pessoal). Só as análises usam; lista e edição mostram o que foi gravado.
  const [identity, setIdentity] = useState<DisciplineIdentitySnapshot>(
    initialData?.identity ?? EMPTY_DISCIPLINE_IDENTITY,
  )
  const [modalOpen, setModalOpen] = useState(false)
  const [modalMounted, setModalMounted] = useState(false)
  const [editing, setEditing] = useState<SimuladoRecord | null>(null)
  const [quickTemplate, setQuickTemplate] = useState<SimuladoQuickTemplate | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // Filtros na URL (28/12/2026): dias/concurso/cargo/fonte/materia/
  // desempenho. Sem parâmetro = sem filtro, como sempre; valor inválido
  // (dias fora das opções, faixa inexistente) cai para sem filtro.
  const { searchParams, writeUrlFilters } = useUrlFilters()
  const urlDaysFilter = urlFilterPositiveInt(
    searchParams,
    "dias",
    PERIOD_OPTIONS.map((o) => o.days).filter((d): d is number => d !== null),
  )
  const urlExamFilter = urlFilterValueOrNull(searchParams, "concurso")
  const urlRoleFilter = urlFilterValueOrNull(searchParams, "cargo")
  const urlSourceFilter = urlFilterValueOrNull(searchParams, "fonte")
  const urlDisciplineFilter = urlFilterValueOrNull(searchParams, "materia")
  const urlBandFilter = urlFilterValueOrNull(
    searchParams,
    "desempenho",
    BAND_FILTER_OPTIONS.map((o) => o.value),
  )
  const [daysFilter, setDaysFilter] = useState<number | null>(urlDaysFilter)
  const [examFilter, setExamFilter] = useState<string | null>(urlExamFilter)
  const [roleFilter, setRoleFilter] = useState<string | null>(urlRoleFilter)
  const [sourceFilter, setSourceFilter] = useState<string | null>(urlSourceFilter)
  const [disciplineFilter, setDisciplineFilter] = useState<string | null>(urlDisciplineFilter)
  const [bandFilter, setBandFilter] = useState<string | null>(urlBandFilter)
  const [detail, setDetail] = useState<SimuladoRecord | null>(null)
  // Métrica do gráfico de evolução. O toggle só aparece quando algum
  // simulado filtrado tem peso ≠ 1 ou máxima/corte; sem isso a tela é a
  // mesma de sempre (acertos %).
  const urlEvolutionMetric: EvolutionMetric =
    urlFilterValue(searchParams, "metrica", "acertos", ["acertos", "ponderada"]) === "ponderada"
      ? "weighted"
      : "accuracy"
  const [evolutionMetric, setEvolutionMetric] = useState<EvolutionMetric>(urlEvolutionMetric)
  // Voltar/avançar muda a URL sem remontar: os filtros acompanham (padrão
  // "valor da renderização anterior"). A escrita da própria tela também
  // passa aqui, com os mesmos valores.
  const urlSearch = searchParams.toString()
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch)
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch)
    if (urlDaysFilter !== daysFilter) setDaysFilter(urlDaysFilter)
    if (urlExamFilter !== examFilter) setExamFilter(urlExamFilter)
    if (urlRoleFilter !== roleFilter) setRoleFilter(urlRoleFilter)
    if (urlSourceFilter !== sourceFilter) setSourceFilter(urlSourceFilter)
    if (urlDisciplineFilter !== disciplineFilter) setDisciplineFilter(urlDisciplineFilter)
    if (urlBandFilter !== bandFilter) setBandFilter(urlBandFilter)
    if (urlEvolutionMetric !== evolutionMetric) setEvolutionMetric(urlEvolutionMetric)
  }
  // Estado → URL, sem navegar nem refazer leitura. Sem filtro = sem
  // parâmetro (URL limpa abre a tela como sempre).
  useEffect(() => {
    writeUrlFilters({
      dias: daysFilter === null ? null : String(daysFilter),
      concurso: examFilter,
      cargo: roleFilter,
      fonte: sourceFilter,
      materia: disciplineFilter,
      desempenho: bandFilter,
      metrica: evolutionMetric === "weighted" ? "ponderada" : null,
    })
  }, [
    writeUrlFilters,
    daysFilter,
    examFilter,
    roleFilter,
    sourceFilter,
    disciplineFilter,
    bandFilter,
    evolutionMetric,
  ])
  // G2.11: avisa a seção Estudo × desempenho para recalcular depois de
  // registrar, editar ou excluir um simulado.
  const [analysisVersion, setAnalysisVersion] = useState(0)

  // Fase 4C: busca como cadeia de promessa (setState só nos callbacks
  // assíncronos); loadData manual liga o loading no evento. O efeito
  // inicial já nasce com loading=true.
  // G2.21: a chamada pode REJEITAR (rede caiu, servidor fora do ar). Antes,
  // nesse caso o spinner "Carregando seus simulados…" ficava para sempre.
  const fetchData = useCallback(
    () =>
      actions
        .getRecords()
        .then((res) => {
          if (res.data) {
            setRecords(res.data)
            setIdentity(res.identity ?? EMPTY_DISCIPLINE_IDENTITY)
            setLoadError(null)
          }
          if (res.error) {
            setLoadError(res.error)
            toast.error(res.error)
          }
        })
        .catch(() => {
          const message =
            "Não foi possível carregar seus simulados. Verifique sua conexão e tente novamente."
          setLoadError(message)
          toast.error(message)
        })
        .finally(() => {
          setAnalysisVersion((v) => v + 1)
          setLoading(false)
        }),
    [actions],
  )

  const loadData = useCallback(() => {
    setLoading(true)
    return fetchData()
  }, [fetchData])

  const skipInitialLoadRef = useRef(Boolean(initialData))
  useEffect(() => {
    if (skipInitialLoadRef.current) {
      skipInitialLoadRef.current = false
      return
    }
    void fetchData()
  }, [fetchData])

  // Cópia "analítica" dos registros: matérias na identidade canônica (G2.12).
  const analysisRecords = useMemo(() => canonicalizeSimuladoRecords(records, identity), [records, identity])

  // Registros filtrados — mais recente primeiro, com desempate determinístico
  // (data → momento do registro → id). Os cálculos ordenam por conta própria.
  // O filtro de matéria compara IDENTIDADES (alias e canônica juntas).
  const filteredAnalysisRecords = useMemo(() => {
    let list = analysisRecords
    if (daysFilter) {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - daysFilter)
      const cutoffStr = cutoff.toISOString().slice(0, 10)
      list = list.filter((r) => r.simuladoDate >= cutoffStr)
    }
    if (examFilter) list = list.filter((r) => (r.examName || "") === examFilter)
    if (roleFilter) list = list.filter((r) => (r.roleName || "") === roleFilter)
    if (sourceFilter) list = list.filter((r) => r.source === sourceFilter)
    if (disciplineFilter) {
      list = list.filter((r) => r.subjects.some((s) => subjectIdentityKey(s) === disciplineFilter))
    }
    if (bandFilter) list = list.filter((r) => performanceBandOf(r.accuracy) === bandFilter)
    return sortRecordsRecentFirst(list)
  }, [analysisRecords, daysFilter, examFilter, roleFilter, sourceFilter, disciplineFilter, bandFilter])

  // Os mesmos registros, como foram gravados (lista, detalhe e edição).
  const filteredRecords = useMemo(() => {
    const byId = new Map(records.map((r) => [r.id, r]))
    return filteredAnalysisRecords.map((r) => byId.get(r.id)).filter((r): r is SimuladoRecord => !!r)
  }, [records, filteredAnalysisRecords])

  const stats = useMemo(() => computePanelStats(filteredRecords), [filteredRecords])
  const weightedStats = useMemo(() => computeWeightedPanelStats(filteredRecords), [filteredRecords])
  const evolution = useMemo(() => buildEvolutionPoints(filteredRecords), [filteredRecords])
  // Toggle da ponderada: só com peso ≠ 1 ou máxima/corte em algum filtrado.
  const showWeightedToggle = useMemo(
    () =>
      filteredRecords.some(
        (r) => hasWeightedSubjects(r.subjects) || hasValidMaxScore(r) || hasValidCutoffScore(r)
      ),
    [filteredRecords]
  )
  // Se o filtro tirar todos os ponderados, volta para acertos sem apagar a
  // escolha (ela reaparece se um ponderado voltar ao filtro).
  const activeMetric: EvolutionMetric = showWeightedToggle ? evolutionMetric : "accuracy"
  const isWeightedMetric = activeMetric === "weighted"
  // Estatísticas abaixo do gráfico + tendência seguem a métrica escolhida.
  const evolutionStats = isWeightedMetric
    ? {
        average: weightedStats.averageWeightedAccuracy,
        best: weightedStats.bestWeightedAccuracy,
        worst: weightedStats.worstWeightedAccuracy,
        last: weightedStats.lastWeightedAccuracy,
        firstToLastPp: weightedStats.firstToLastWeightedPp,
        last5Average: weightedStats.last5AverageWeightedAccuracy,
        trend: weightedStats.weightedTrend,
        trendMessage: weightedStats.weightedTrendMessage,
      }
    : {
        average: stats.averageAccuracy,
        best: stats.bestAccuracy,
        worst: stats.worstAccuracy,
        last: stats.lastAccuracy,
        firstToLastPp: stats.firstToLastPp,
        last5Average: stats.last5AverageAccuracy,
        trend: stats.trend,
        trendMessage: stats.trendMessage,
      }
  const formatEvolutionPct = isWeightedMetric ? pctWeighted : pct
  // Fase 3B (item 5-parcial): o detalhamento soma o total — o resíduo sem
  // matéria entra rotulado em subjectBreakdown.undetailed, fora dos gargalos.
  const subjectBreakdown = useMemo(() => buildSubjectBreakdown(filteredAnalysisRecords), [filteredAnalysisRecords])
  const subjectAnalysis = subjectBreakdown.subjects
  const undetailedBreakdown = subjectBreakdown.undetailed
  const bottlenecks = useMemo(
    () => findBottlenecks(subjectAnalysis, stats.averageAccuracy),
    [subjectAnalysis, stats.averageAccuracy],
  )

  // Opções únicas para filtros (derivadas dos dados reais)
  const examOptions = useMemo(
    () => Array.from(new Set(records.map((r) => r.examName).filter((e): e is string => !!e))),
    [records]
  )
  const roleOptions = useMemo(
    () => Array.from(new Set(records.map((r) => r.roleName).filter((r): r is string => !!r))),
    [records]
  )
  const sourceOptions = useMemo(
    () => Array.from(new Set(records.map((r) => r.source))),
    [records]
  )
  const disciplineOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const r of analysisRecords) {
      for (const s of r.subjects) map.set(subjectIdentityKey(s), s.disciplineName)
    }
    return [...map.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))
  }, [analysisRecords])

  // Lançamento rápido: o último simulado do aluno (sem filtro da tela),
  // qualquer concurso/banca/fonte. Sem anterior, não há molde — o botão
  // fica desabilitado em vez de inventar estrutura.
  const latestRecord = useMemo(() => sortRecordsRecentFirst(records)[0] ?? null, [records])
  const openRegister = () => {
    setEditing(null)
    setQuickTemplate(null)
    setModalOpen(true)
  }
  const openQuickRegister = () => {
    const template = buildSimuladoQuickTemplate(latestRecord, todayKeyInSaoPaulo())
    if (!template) return
    setEditing(null)
    setQuickTemplate(template)
    setModalOpen(true)
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm("Excluir este simulado permanentemente?")) return
    setDeletingId(id)
    let res: { error: string | null; warning?: string; alreadyDeleted?: boolean }
    try {
      res = await actions.deleteRecord(id)
    } catch {
      res = { error: "Não foi possível excluir o simulado. Verifique sua conexão e tente novamente." }
    } finally {
      setDeletingId(null)
    }
    if (res.error) {
      toast.error(res.error)
      return
    }
    if (res.warning) {
      toast.info(res.warning)
    } else {
      toast.success("Simulado excluído.")
    }
    setDetail(null)
    await loadData()
  }

  // G2.11: o spinner de página inteira só aparece no primeiro carregamento. Ao
  // recarregar depois de salvar/excluir, a tela continua montada (sem piscar e
  // sem perder o período escolhido na seção Estudo × desempenho).
  if (loading && records.length === 0) {
    return (
      <>
        <PageHeader icon={ListCheck} title="Simulados" description="Desempenho, evolução e pontos fortes e fracos" />
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
          <Loader2 aria-hidden className="h-5 w-5 animate-spin" />
          <p className="text-[13px]">Carregando seus simulados…</p>
        </div>
      </>
    )
  }

  // G2.21: primeira leitura falhou e não há nada para mostrar — erro com
  // "Tentar novamente", nunca o estado vazio.
  if (loadError && records.length === 0) {
    return (
      <>
        <PageHeader icon={ListCheck} title="Simulados" description="Desempenho, evolução e pontos fortes e fracos" />
        <div className="flex-1 page-container py-5">
          <div role="alert" className="rounded-xl border bg-card p-6 flex flex-col items-center text-center gap-3">
            <AlertTriangle aria-hidden className="h-6 w-6 text-amber-600" />
            <div className="space-y-1 max-w-sm">
              <h2 className="text-base font-semibold text-foreground">Não foi possível carregar seus simulados</h2>
              <p className="text-xs text-muted-foreground">{loadError}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void loadData()} disabled={loading}>
              {loading && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
              Tentar novamente
            </Button>
          </div>
        </div>
      </>
    )
  }

  // Fase 4C: sem ternário aninhado.
  let trendIcon = ArrowRight
  if (evolutionStats.trend === "UP") trendIcon = TrendingUp
  else if (evolutionStats.trend === "DOWN") trendIcon = TrendingDown

  return (
    <>
      <PageHeader
        icon={ListCheck}
        title="Simulados"
        description="Desempenho, evolução e pontos fortes e fracos"
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={openQuickRegister}
              disabled={!latestRecord}
              title={
                latestRecord
                  ? "Reaproveita a estrutura do seu último simulado; só preencher acertos e brancos"
                  : "Registre um simulado primeiro para reaproveitar a estrutura dele"
              }
            >
              <Timer aria-hidden className="h-4 w-4" /> Lançar em 30s
            </Button>
            <Button
              size="sm"
              onClick={openRegister}
              onMouseEnter={() => void loadSimuladoRecordModal()}
              onFocus={() => void loadSimuladoRecordModal()}
              onTouchStart={() => void loadSimuladoRecordModal()}
            >
              <Plus aria-hidden className="h-4 w-4" /> Registrar simulado
            </Button>
          </div>
        }
      />
      <div className="flex-1 page-container py-5 space-y-6">
        {/* MÉTRICAS DO DASHBOARD: uma única superfície com hierarquia (não 5 cards
            idênticos, cada um repetindo ícone + título + número) */}
        <div className="rounded-xl border bg-card grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 divide-x-0 lg:divide-x divide-border">
          <MetricStat label="Simulados realizados" value={String(stats.totalSimulados)} />
          <MetricStat
            label="Questões respondidas"
            value={stats.totalQuestions.toLocaleString("pt-BR")}
          />
          <MetricStat
            label="Média de acertos"
            value={stats.averageAccuracy !== null ? `${Math.round(stats.averageAccuracy)}%` : "—"}
            hint={stats.totalQuestions > 0 ? `${stats.totalCorrect}/${stats.totalQuestions} acertos` : undefined}
          />
          <MetricStat
            label="Melhor desempenho"
            value={stats.bestAccuracy !== null ? `${Math.round(stats.bestAccuracy)}%` : "—"}
          />
          <MetricStat
            label="Último simulado"
            value={stats.lastAccuracy !== null ? `${Math.round(stats.lastAccuracy)}%` : "—"}
          />
        </div>

        {/* EVOLUÇÃO + TENDÊNCIA */}
        {evolution.length >= 2 && (
          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-x-3 gap-y-2">
              <h3 className="text-[13px] font-semibold text-foreground">
                {isWeightedMetric ? "Evolução ponderada" : "Evolução de acertos"}
              </h3>
              <div className="flex items-center flex-wrap gap-x-3 gap-y-2 min-w-0">
                {showWeightedToggle && (
                  <div
                    role="group"
                    aria-label="Métrica do gráfico de evolução"
                    className="inline-flex max-w-full items-center rounded-md bg-muted p-0.5"
                  >
                    {(
                      [
                        { value: "accuracy", label: "Acertos %" },
                        { value: "weighted", label: "Ponderada %" },
                      ] as { value: EvolutionMetric; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setEvolutionMetric(opt.value)}
                        aria-pressed={activeMetric === opt.value}
                        className={cn(
                          "min-h-10 whitespace-nowrap rounded-[5px] px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          activeMetric === opt.value
                            ? "bg-card text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
                {evolutionStats.trendMessage && (
                  <Badge
                    variant="outline"
                    className={cn(
                      "border-transparent bg-transparent px-0 text-[11px] font-medium gap-1",
                      evolutionStats.trend === "UP" && "text-primary",
                      evolutionStats.trend === "DOWN" && "text-rose-700 dark:text-rose-400",
                      evolutionStats.trend === "STABLE" && "text-muted-foreground"
                    )}
                  >
                    {(() => {
                      const Icon = trendIcon
                      return <Icon className="h-3 w-3" />
                    })()}
                    {evolutionStats.trendMessage}
                  </Badge>
                )}
              </div>
            </div>
            {/* Gráfico de linha simples (SVG), eixo fixo 0–100 */}
            <EvolutionChart points={evolution} metric={activeMetric} />
            <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-2 text-xs">
              <EvolutionStat label="Média" value={formatEvolutionPct(evolutionStats.average)} />
              <EvolutionStat label="Melhor" value={formatEvolutionPct(evolutionStats.best)} />
              <EvolutionStat label="Pior" value={formatEvolutionPct(evolutionStats.worst)} />
              <EvolutionStat label="Último" value={formatEvolutionPct(evolutionStats.last)} />
              <EvolutionStat label="Primeiro → último" value={formatPp(evolutionStats.firstToLastPp)} />
              <EvolutionStat label="Últimos 5" value={formatEvolutionPct(evolutionStats.last5Average)} />
            </dl>
            {evolutionStats.trend === null && evolution.length === 2 && (
              <p className="text-xs text-muted-foreground">
                Com 2 simulados já dá para ver a variação, mas a tendência só aparece a partir do 3º.
              </p>
            )}
          </div>
        )}

        {/* FILTROS — Fase E: período em segmented control e demais filtros na
            mesma linha (antes: botões com borda + uma segunda linha de filtros). */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div role="group" aria-label="Período" className="inline-flex max-w-full items-center overflow-x-auto no-scrollbar rounded-md bg-muted p-0.5">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => setDaysFilter(opt.days)}
                aria-pressed={daysFilter === opt.days}
                className={cn(
                  "whitespace-nowrap rounded-[5px] px-2.5 py-1 max-md:min-h-10 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  daysFilter === opt.days
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {(examOptions.length > 0 || roleOptions.length > 0 || sourceOptions.length > 0) && (
            <>
            {examOptions.length > 0 && (
              <SelectPill
                label="Concurso"
                options={examOptions.map((e) => ({ value: e, label: e }))}
                value={examFilter}
                onChange={setExamFilter}
              />
            )}
            {roleOptions.length > 0 && (
              <SelectPill
                label="Cargo"
                options={roleOptions.map((r) => ({ value: r, label: r }))}
                value={roleFilter}
                onChange={setRoleFilter}
              />
            )}
            {sourceOptions.length > 0 && (
              <SelectPill
                label="Fonte"
                options={sourceOptions.map((s) => ({ value: s, label: sourceLabel(s) }))}
                value={sourceFilter}
                onChange={setSourceFilter}
              />
            )}
            {disciplineOptions.length > 0 && (
              <SelectPill
                label="Matéria"
                options={disciplineOptions}
                value={disciplineFilter}
                onChange={setDisciplineFilter}
              />
            )}
            <SelectPill label="Desempenho" options={BAND_FILTER_OPTIONS} value={bandFilter} onChange={setBandFilter} />
            </>
          )}
        </div>

        {/* GARGALOS — G2.10: calculados pelo sistema (findBottlenecks), sem IA.
            Uma frase principal com números reais e, abaixo, as demais matérias
            apontadas com o motivo. */}
        {bottlenecks.primary && (
          <section aria-labelledby="gargalos" className="rounded-xl border bg-card p-4 space-y-3">
            <h3 id="gargalos" className="text-[13px] font-semibold text-foreground">
              Onde você está perdendo pontos
            </h3>
            <p className="text-sm text-foreground">
              <span className="font-semibold">Gargalo atual: </span>
              {describeBottleneck(bottlenecks.primary, bottlenecks.overallAccuracy)}.
            </p>
            {bottlenecks.items.length > 1 && (
              <ul className="divide-y divide-border border-t border-border">
                {bottlenecks.items.slice(1, 6).map((b) => (
                  <li key={b.disciplineId ?? b.disciplineName} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-xs">
                    <span className="font-semibold text-foreground">{b.disciplineName}</span>
                    <span className="text-muted-foreground">
                      {pct(b.accuracy)} · {b.reasons.map((r) => BOTTLENECK_REASON_LABEL[r]).join(", ")}
                      {b.lowData && " · 1 simulado"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* G2.11 — estudo × desempenho por matéria (período próprio: 4/8 semanas ou tudo). */}
        <StudyPerformanceSection refreshKey={analysisVersion} />

        {/* Fase E: em telas largas a lista e a análise por matéria ficam lado a
            lado (antes empilhadas, com linhas de 1.600px quase vazias). */}
        <div className="grid items-start gap-4 min-[1440px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          {/* LISTA DE SIMULADOS */}
          <div className="rounded-xl border bg-card overflow-hidden">
            <div className="p-4 border-b bg-card flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-[13px] font-semibold text-foreground">
                Simulados recentes
              </h3>
              <Badge variant="outline" className="text-[11px] font-semibold">
                {pluralize(filteredRecords.length, "registro", "registros")}
              </Badge>
            </div>

            {filteredRecords.length === 0 ? (
              <div className="p-6 flex flex-col items-center justify-center text-center space-y-4">
                <div className="h-14 w-14 rounded-xl bg-muted/40 border flex items-center justify-center">
                  <ClipboardList className="h-7 w-7 text-muted-foreground" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <h3 className="text-base font-semibold text-foreground">Nenhum simulado registrado</h3>
                  <p className="text-xs text-muted-foreground font-medium">
                    Fez um simulado fora do NomeIA? Registre o resultado e acompanhe sua evolução.
                  </p>
                </div>
                <Button onClick={openRegister}>
                  <Plus className="h-4 w-4" /> Registrar primeiro simulado
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {filteredRecords.map((r) => {
                  const band = performanceBandOf(r.accuracy)
                  const bandMeta = PERFORMANCE_BANDS[band]
                  const weightedResult = computeWeightedResult(r)
                  const showWeightedScore = hasValidMaxScore(r) && weightedResult.weightedScore !== null
                  const cutoffDiff = cutoffDifference(r)
                  return (
                    <div
                      key={r.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-muted/20 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <h4 className="font-semibold text-sm text-foreground truncate" title={r.name}>{r.name}</h4>
                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground font-semibold flex-wrap">
                          <span>{formatDateBR(r.simuladoDate)}</span>
                          <span>• {sourceLabel(r.source, r.sourceCustom)}</span>
                          {r.examName && <span>• {r.examName}</span>}
                          {r.roleName && <span>• {r.roleName}</span>}
                        </div>
                        {r.timeSpentSeconds !== null && (
                          <p className="text-[11px] text-muted-foreground font-semibold flex items-center gap-1">
                            <Timer className="h-3 w-3" /> {formatDuration(r.timeSpentSeconds)}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-x-6 min-w-0">
                        <div className="text-right text-xs tabular-nums min-w-0">
                          <div className="flex gap-2 justify-end font-semibold text-[11px]">
                            <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-0.5">{r.totalCorrect}<Check aria-hidden className="h-3 w-3" /><span className="sr-only"> {pluralWord(r.totalCorrect, "acerto", "acertos")},</span></span>
                            <span className="text-muted-foreground">{r.totalBlank}<span aria-hidden>—</span><span className="sr-only"> em branco,</span></span>
                            <span className="text-rose-600 dark:text-rose-400 inline-flex items-center gap-0.5">{r.totalWrong}<X aria-hidden className="h-3 w-3" /><span className="sr-only"> {pluralWord(r.totalWrong, "erro", "erros")}</span></span>
                          </div>
                          <span className={cn("block font-semibold text-sm", accuracyColor(r.accuracy))}>
                            {r.accuracy !== null ? `${Math.round(r.accuracy)}%` : "—"}
                          </span>
                          <span className={cn("text-[11px] font-semibold", bandMeta.color)}>{bandMeta.label}</span>
                          {showWeightedScore && weightedResult.weightedScore !== null && hasValidMaxScore(r) && (
                            <span className="block text-[11px] font-semibold text-foreground">
                              Nota ponderada: {formatScore(weightedResult.weightedScore)} de {formatDecimal(r.maxScore)}
                            </span>
                          )}
                          {cutoffDiff !== null && (
                            <span className={cn("block text-[11px] font-semibold", cutoffDifferenceColor(cutoffDiff))}>
                              {cutoffDifferenceLabel(cutoffDiff)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-lg text-xs font-semibold"
                            onClick={() => setDetail(r)}
                            aria-label={`Análise de ${r.name}`}
                          >
                            <Eye className="h-3.5 w-3.5" /> Análise
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground"
                            onClick={() => {
                              setEditing(r)
                              setModalOpen(true)
                            }}
                            aria-label={`Editar ${r.name}`}
                          >
                            Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="rounded-lg text-xs font-semibold text-muted-foreground hover:text-rose-500"
                            disabled={deletingId === r.id}
                            onClick={() => handleDelete(r.id)}
                            title="Excluir"
                            aria-label={`Excluir ${r.name}`}
                            aria-busy={deletingId === r.id}
                          >
                            {deletingId === r.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* EVOLUÇÃO POR MATÉRIA — G2.10: cada matéria abre o próprio histórico
              (só os simulados em que ela aparece) com média, primeiro, último,
              melhor, pior e tendência quando há dados suficientes. */}
          {(subjectAnalysis.length > 0 || subjectBreakdown.undetailed) && (
            <div className="rounded-xl border bg-card overflow-hidden">
              <div className="p-4 border-b bg-card">
                <h3 className="text-[13px] font-semibold text-foreground">Desempenho por matéria</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Da pior para a melhor média. Toque para ver a evolução.{" "}
                  {`Soma do detalhamento: ${subjectBreakdown.detailedCorrect + (subjectBreakdown.undetailed?.totalCorrect ?? 0)}/${subjectBreakdown.totalCorrect} acertos · ${subjectBreakdown.detailedQuestions + (subjectBreakdown.undetailed?.totalQuestions ?? 0)}/${subjectBreakdown.totalQuestions} questões.`}
                </p>
              </div>
              <ul className="divide-y divide-border">
                {subjectAnalysis.map((s) => (
                  <SubjectEvolutionRow key={s.disciplineId ?? s.disciplineName} subject={s} />
                ))}
                {undetailedBreakdown && (
                  <li className="px-4 py-3 flex items-center justify-between gap-3 bg-muted/20">
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-muted-foreground truncate">
                        {undetailedBreakdown.disciplineName}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {undetailedBreakdown.totalCorrect}/{undetailedBreakdown.totalQuestions}{" "}
                        {pluralWord(undetailedBreakdown.totalQuestions, "questão", "questões")} ·{" "}
                        {pluralize(undetailedBreakdown.simuladosCount, "simulado", "simulados")} sem detalhamento completo · não entra no ranking de matérias
                      </span>
                    </span>
                    <span className={cn("text-sm font-semibold tabular-nums shrink-0", accuracyColor(undetailedBreakdown.accuracy))}>
                      {pct(undetailedBreakdown.accuracy)}
                    </span>
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>

        {/* MODAIS (registro sob demanda) */}
        {(modalOpen || modalMounted) && (
          <SimuladoRecordModal
            open={modalOpen}
            onOpenChange={(open) => {
              if (!open) setModalMounted(true)
              setModalOpen(open)
            }}
            editing={editing}
            template={quickTemplate}
            onSaved={loadData}
          />
        )}

        {detail && <SimuladoDetailModal record={detail} onClose={() => setDetail(null)} />}
      </div>
    </>
  )
}

function MetricStat({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string | undefined
}) {
  return (
    <div className="p-4 min-w-0">
      <span className="type-label truncate block" title={label}>
        {label}
      </span>
      {/* V2.5: o valor não muda mais de cor conforme a nota (laranja/verde nas
          métricas de topo) — a faixa de acerto já aparece, com texto, abaixo. */}
      <span className="mt-1 metric-value text-2xl truncate block text-foreground" title={value}>
        {value}
      </span>
      {hint && <span className="block truncate text-[11px] text-muted-foreground">{hint}</span>}
    </div>
  )
}

function SelectPill({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: string; label: string }[]
  value: string | null
  onChange: (v: string | null) => void
}) {
  return (
    <label className="flex items-center gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <select
        aria-label={label}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
        className="h-8 max-w-[200px] truncate rounded-md border border-input bg-card px-2 text-base sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-10"
      >
        <option value="">Todos</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function EvolutionChart({ points, metric }: { points: SimuladoEvolutionPoint[]; metric: EvolutionMetric }) {
  const W = 600
  const H = 160
  const PAD = 24
  // G2.10: eixo fixo de 0 a 100%. Antes o eixo se ajustava aos dados (mín −10
  // a máx +10), o que exagerava variações pequenas e desenhava as linhas de
  // grade (0, 25, 50, 75, 100) fora da área do gráfico. Valor fora do eixo
  // (ponderada CEBRASPE negativa, corte acima da máxima) é preso à borda no
  // desenho; o número real continua no tooltip do ponto.
  const min = 0
  const max = 100
  const range = max - min
  const step = points.length > 1 ? (W - PAD * 2) / (points.length - 1) : 0
  const x = (i: number) => PAD + i * step
  const y = (v: number) => H - PAD - ((Math.max(min, Math.min(max, v)) - min) / range) * (H - PAD * 2)
  const valueOf = (p: SimuladoEvolutionPoint) => (metric === "weighted" ? p.weightedAccuracy : p.accuracy)

  // Segmentos consecutivos com valor: ponto sem valor quebra a linha em vez
  // de virar 0% inventado.
  const lineSegments: string[] = []
  let currentSegment: string[] = []
  const flushSegment = () => {
    if (currentSegment.length >= 2) lineSegments.push(currentSegment.join(" "))
    currentSegment = []
  }
  points.forEach((p, i) => {
    const value = valueOf(p)
    if (value === null) flushSegment()
    else currentSegment.push(`${x(i)},${y(value)}`)
  })
  flushSegment()

  // Linha de corte: um trecho por sequência de pontos COM corte (ponto sem
  // corte quebra a linha, sem interpolar valor). Dentro do trecho é degrau:
  // horizontal no corte de cada ponto até o meio do caminho para o próximo
  // e vertical até o corte dele — corte igual em todos vira horizontal.
  // Corte isolado vira um traço curto centrado no ponto.
  const cutoffSegments: { start: number; end: number }[] = []
  points.forEach((p, i) => {
    if (p.cutoffAccuracy === null) return
    const last = cutoffSegments[cutoffSegments.length - 1]
    if (last && last.end === i - 1) last.end = i
    else cutoffSegments.push({ start: i, end: i })
  })
  const cutoffPolyline = (segment: { start: number; end: number }): string => {
    if (segment.start === segment.end) {
      const cutoff = points[segment.start]?.cutoffAccuracy ?? 0
      const half = step > 0 ? Math.min(18, step / 2) : 18
      const x1 = Math.max(PAD, x(segment.start) - half)
      const x2 = Math.min(W - PAD, x(segment.start) + half)
      return `${x1},${y(cutoff)} ${x2},${y(cutoff)}`
    }
    const coords: string[] = []
    for (let i = segment.start; i <= segment.end; i++) {
      const cutoff = points[i]?.cutoffAccuracy ?? 0
      if (i === segment.start) {
        coords.push(`${x(i)},${y(cutoff)}`)
      } else {
        const previousCutoff = points[i - 1]?.cutoffAccuracy ?? cutoff
        const midX = (x(i - 1) + x(i)) / 2
        coords.push(`${midX},${y(previousCutoff)}`, `${midX},${y(cutoff)}`, `${x(i)},${y(cutoff)}`)
      }
    }
    return coords.join(" ")
  }
  const firstCutoffSegment = cutoffSegments[0]
  const firstCutoffPoint = firstCutoffSegment ? points[firstCutoffSegment.start] : undefined
  const cutoffLabel = (() => {
    if (!firstCutoffSegment || !firstCutoffPoint || firstCutoffPoint.cutoffAccuracy === null) return null
    const labelX = x(firstCutoffSegment.start)
    const cutoffY = y(firstCutoffPoint.cutoffAccuracy)
    return {
      x: labelX > W - 70 ? labelX - 4 : labelX + 4,
      // Perto do topo o rótulo vai abaixo da linha; senão, acima dela.
      y: Math.max(12, Math.min(H - 6, cutoffY < PAD + 12 ? cutoffY + 15 : cutoffY - 5)),
      anchor: (labelX > W - 70 ? "end" : "start") as "end" | "start",
    }
  })()

  return (
    <div className="w-full overflow-hidden">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" preserveAspectRatio="xMidYMid meet">
        {/* Linhas de grade */}
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line
              x1={PAD}
              x2={W - PAD}
              y1={y(v)}
              y2={y(v)}
              stroke="currentColor"
              className="text-muted-foreground/20"
              strokeWidth={1}
              strokeDasharray={v === 0 ? "0" : "3 4"}
            />
            <text x={4} y={y(v) + 3} className="fill-muted-foreground text-[11px] tabular-nums">
              {v}
            </text>
          </g>
        ))}
        {/* Linha de corte tracejada (degrau; quebra onde não há corte) */}
        {cutoffSegments.map((segment) => (
          <polyline
            key={`corte-${segment.start}-${segment.end}`}
            points={cutoffPolyline(segment)}
            fill="none"
            stroke="currentColor"
            className="text-amber-600 dark:text-amber-400"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            strokeLinejoin="round"
          />
        ))}
        {/* Linha de evolução da métrica escolhida */}
        {lineSegments.map((segment, i) => (
          <polyline
            key={`evolucao-${i}`}
            points={segment}
            fill="none"
            stroke="currentColor"
            className="text-primary"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {/* Pontos */}
        {points.map((p, i) => {
          const value = valueOf(p)
          if (value === null) return null
          const accuracyLabel = p.accuracy === null ? "—" : `${p.accuracy.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
          const weightedLabel =
            p.weightedAccuracy === null
              ? "—"
              : `${p.weightedAccuracy.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
          const cutoffText =
            p.cutoffAccuracy === null
              ? ""
              : ` · corte ${p.cutoffAccuracy.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
          const title =
            metric === "weighted"
              ? `${p.name}: ponderada ${weightedLabel} · acertos ${accuracyLabel}${cutoffText} (${formatDateBR(p.date)})`
              : `${p.name}: ${accuracyLabel}${cutoffText} (${formatDateBR(p.date)})`
          return (
            <circle key={p.simuladoId} cx={x(i)} cy={y(value)} r={5} className="fill-primary">
              <title>{title}</title>
            </circle>
          )
        })}
        {cutoffLabel && (
          <text
            x={cutoffLabel.x}
            y={cutoffLabel.y}
            textAnchor={cutoffLabel.anchor}
            className="fill-amber-700 dark:fill-amber-400 text-[11px] font-semibold"
          >
            corte
          </text>
        )}
      </svg>
      <div className="flex justify-between text-[11px] font-semibold text-muted-foreground px-2 mt-1">
        {points.map((p, i) => (
          <span key={p.simuladoId} className="truncate max-w-[80px] text-center" title={`${p.name} — ${formatDateBR(p.date)}`}>
            S{i + 1}
          </span>
        ))}
      </div>
    </div>
  )
}

function EvolutionStat({ label, value, valueClassName }: { label: string; value: string; valueClassName?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground truncate" title={label}>{label}</dt>
      <dd className={cn("font-semibold tabular-nums text-foreground", valueClassName)}>{value}</dd>
    </div>
  )
}

function TrendMark({ trend }: { trend: SimuladoSubjectAnalysis["trend"] }) {
  if (trend === null) return null
  const TREND_META = {
    UP: { Icon: ArrowUp, label: "em alta", cls: "text-emerald-700 dark:text-emerald-400" },
    DOWN: { Icon: ArrowDown, label: "em queda", cls: "text-rose-600" },
    STABLE: { Icon: ArrowRight, label: "estável", cls: "text-muted-foreground" },
  } as const
  const meta = TREND_META[trend]
  return (
    <span className={cn("inline-flex items-center", meta.cls)} title={`Tendência: ${meta.label}`}>
      <meta.Icon aria-hidden className="h-3.5 w-3.5" />
      <span className="sr-only">Tendência: {meta.label}</span>
    </span>
  )
}

function SubjectEvolutionRow({ subject: s }: { subject: SimuladoSubjectAnalysis }) {
  const [open, setOpen] = useState(false)
  const bandMeta = PERFORMANCE_BANDS[s.band]
  const panelId = `materia-${(s.disciplineId ?? s.disciplineName).replace(/[^a-zA-Z0-9-]/g, "-")}`
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full min-h-11 px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-muted/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="min-w-0">
          <span className="block text-xs font-semibold text-foreground truncate" title={s.disciplineName}>{s.disciplineName}</span>
          <span className="block text-[11px] text-muted-foreground">
            {s.totalCorrect}/{s.totalQuestions} {pluralWord(s.totalQuestions, "questão", "questões")} · {pluralize(s.simuladosCount, "simulado", "simulados")}
          </span>
        </span>
        <span className="flex items-center gap-2.5 shrink-0">
          <TrendMark trend={s.trend} />
          <span className={cn("text-sm font-semibold tabular-nums", accuracyColor(s.accuracy))}>{pct(s.accuracy)}</span>
          <span className={cn("hidden sm:inline text-[11px] font-semibold", bandMeta.color)}>{bandMeta.label}</span>
          <ChevronDown aria-hidden className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && (
        <div id={panelId} className="px-4 pb-4 space-y-3">
          <dl className="grid grid-cols-3 sm:grid-cols-6 gap-x-3 gap-y-2 text-xs">
            <EvolutionStat label="Média" value={pct(s.accuracy)} />
            <EvolutionStat label="Primeiro" value={pct(s.firstAccuracy)} />
            <EvolutionStat label="Último" value={pct(s.lastAccuracy)} />
            <EvolutionStat label="Melhor" value={pct(s.bestAccuracy)} />
            <EvolutionStat label="Pior" value={pct(s.worstAccuracy)} />
            <EvolutionStat label="Evolução" value={formatPp(s.evolutionPp)} />
          </dl>
          <ol className="space-y-1.5">
            {s.history.map((h) => (
              <li key={h.simuladoId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-xs">
                <span className="min-w-0 truncate text-muted-foreground" title={`${formatDateBR(h.date)} · ${h.name}`}>
                  <span className="tabular-nums">{formatDateBR(h.date)}</span> · {h.name}
                </span>
                <span className="flex items-center gap-2">
                  <span className="hidden sm:block h-1.5 w-24 rounded-full bg-muted overflow-hidden" aria-hidden>
                    <span className="block h-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, h.accuracy ?? 0))}%` }} />
                  </span>
                  <span className={cn("w-10 text-right font-semibold tabular-nums", accuracyColor(h.accuracy))}>{pct(h.accuracy)}</span>
                </span>
              </li>
            ))}
          </ol>
          {s.trend === null && (
            <p className="text-xs text-muted-foreground">
              A tendência aparece quando a matéria estiver em pelo menos 3 simulados.
            </p>
          )}
        </div>
      )}
    </li>
  )
}

function SimuladoDetailModal({ record, onClose }: { record: SimuladoRecord; onClose: () => void }) {
  const weightedResult = computeWeightedResult(record)
  const showWeightedScore = hasValidMaxScore(record) && weightedResult.weightedScore !== null
  const cutoffDiff = cutoffDifference(record)
  const showWeightedSubjects = hasWeightedSubjects(record.subjects)
  // Contribuição na mesma ordem das matérias gravadas; o par matéria +
  // contribuição é ordenado junto abaixo, sem perder a correspondência.
  const contributions = showWeightedSubjects
    ? buildSubjectWeightedContributions(record.subjects, {
        scoringRule: record.scoringRule,
        penaltyPerWrong: record.penaltyPerWrong,
      })
    : []
  const subjectRows = record.subjects.map((subject, i) => ({
    subject,
    contribution: contributions[i] ?? null,
  }))
  // G2.10: Dialog do design system (Esc fecha, foco preso no modal, leitor de
  // tela anuncia o título) no lugar da div fixa sem esses comportamentos.
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto p-0 gap-0">
        <div className="p-4 sm:p-5 border-b">
          <DialogTitle className="text-base font-semibold text-foreground pr-8">{record.name}</DialogTitle>
          <DialogDescription className="text-[11px] text-muted-foreground mt-0.5">
            {formatDateBR(record.simuladoDate)} • {sourceLabel(record.source, record.sourceCustom)}
            {record.exam_board && ` • ${record.exam_board}`}
            {record.examName && ` • ${record.examName}`}
            {record.roleName && ` • ${record.roleName}`}
          </DialogDescription>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="type-label block">Resultado</span>
              <span className="text-2xl font-semibold tabular-nums text-foreground">
                {record.totalCorrect} / {record.totalQuestions}
              </span>
            </div>
            <div className="text-right">
              <span className="type-label block">Aproveitamento</span>
              <span className={cn("text-3xl font-semibold tabular-nums", accuracyColor(record.accuracy))}>{pct(record.accuracy)}</span>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-3 text-xs border-y border-border py-3">
            <EvolutionStat label="Acertos" value={String(record.totalCorrect)} />
            <EvolutionStat label="Erros" value={String(record.totalWrong)} />
            <EvolutionStat label="Em branco" value={String(record.totalBlank)} />
          </dl>

          {showWeightedScore && weightedResult.weightedScore !== null && hasValidMaxScore(record) ? (
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 rounded-lg border border-border p-3 text-xs">
              <EvolutionStat
                label={
                  weightedResult.weightedAccuracy !== null
                    ? `Nota ponderada (${pctWeighted(weightedResult.weightedAccuracy)})`
                    : "Nota ponderada"
                }
                value={`${formatScore(weightedResult.weightedScore)} de ${formatDecimal(record.maxScore)}`}
              />
              {hasValidCutoffScore(record) && (
                <EvolutionStat label="Nota de corte" value={formatScore(record.cutoffScore)} />
              )}
              {cutoffDiff !== null && (
                <EvolutionStat
                  label="Diferença para o corte"
                  value={cutoffDifferenceDetailLabel(cutoffDiff)}
                  valueClassName={cutoffDifferenceColor(cutoffDiff)}
                />
              )}
            </dl>
          ) : (
            showWeightedSubjects &&
            weightedResult.weightedAccuracy !== null && (
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 rounded-lg border border-border p-3 text-xs">
                <EvolutionStat label="Aproveitamento ponderado" value={pctWeighted(weightedResult.weightedAccuracy)} />
              </dl>
            )
          )}

          {record.timeSpentSeconds !== null && (
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <Timer aria-hidden className="h-3.5 w-3.5" /> Tempo gasto: {formatDuration(record.timeSpentSeconds)}
            </div>
          )}

          {record.subjects.length > 0 ? (
            <div className="space-y-2">
              <h4 className="text-[13px] font-semibold text-foreground">Desempenho por matéria</h4>
              <ul className="divide-y divide-border rounded-lg border">
                {[...subjectRows]
                  .sort(
                    (a, b) =>
                      (b.subject.accuracy ?? 0) - (a.subject.accuracy ?? 0) ||
                      a.subject.disciplineName.localeCompare(b.subject.disciplineName, "pt-BR")
                  )
                  .map(({ subject: s, contribution }, i) => (
                    <li
                      key={`${s.disciplineId ?? s.disciplineName}-${i}`}
                      className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 text-xs"
                    >
                      <span className="min-w-0">
                        <span className="block font-semibold text-foreground truncate" title={s.disciplineName}>
                          {s.disciplineName}
                        </span>
                        {showWeightedSubjects && contribution && (
                          <span className="block text-[11px] tabular-nums text-muted-foreground">
                            peso {formatDecimal(contribution.weight)} · contribuição{" "}
                            {formatScore(contribution.weightedPoints)} de{" "}
                            {formatScore(contribution.weightedMaxPoints)}{" "}
                            {pluralWord(Math.abs(contribution.weightedMaxPoints), "ponto ponderado", "pontos ponderados")}
                            {contribution.percentOfWeightedMax !== null &&
                              ` · ${pctWeighted(contribution.percentOfWeightedMax)} do máximo ponderado`}
                          </span>
                        )}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {s.correctCount}/{s.questionsCount}
                      </span>
                      <span className={cn("w-10 text-right font-semibold tabular-nums", accuracyColor(s.accuracy))}>{pct(s.accuracy)}</span>
                    </li>
                  ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Resultado registrado sem detalhamento por matéria.</p>
          )}

          {record.notes && (
            <div className="space-y-1">
              <h4 className="text-[13px] font-semibold text-foreground">Observações</h4>
              <p className="text-xs text-foreground bg-muted/30 border rounded-lg p-3 leading-relaxed whitespace-pre-line">{record.notes}</p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
