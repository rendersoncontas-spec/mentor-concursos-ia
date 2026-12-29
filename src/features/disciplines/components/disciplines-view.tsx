"use client"

import { useEffect, useMemo, useState } from "react"

import { useRouter } from "next/navigation"

import { Folder, Plus, Search, ShieldCheck, SquarePen, Target, Trash2, Trophy } from "lucide-react"
import { toast } from "sonner"

import {
  addUserDisciplineAction,
  getDisciplineCatalogTopicsAction,
  getDisciplineDetailStatsAction,
  removeUserDisciplineAction,
} from "@/application/disciplines/discipline-actions"
import { type DisciplineDetailStats } from "@/application/disciplines/discipline-actions"
import { type DisciplinesPageData } from "@/application/disciplines/disciplines.service"
import { formatPercentOrDash, percentOf } from "@/application/study-analytics/metrics"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/ui/empty-state"
import { Metric, MetricStrip } from "@/components/ui/metric"
import { Progress } from "@/components/ui/progress"
import { DUPLICATE_DISCIPLINE_ERROR } from "@/domain/disciplines/discipline-duplicate"
import { useUrlFilters } from "@/hooks/use-url-filters"
import { pluralize, pluralWord } from "@/lib/plural"
import { urlFilterValue } from "@/lib/url-filters"
import { canonicalDisciplineKey } from "@/domain/disciplines/discipline-naming"
import { type CatalogTopicWithSubTopics } from "@/domain/topic-catalog/topic-catalog.types"
import { DisciplineDetailView } from "@/features/disciplines/components/discipline-detail-view"
import { RemoveDisciplineDialog } from "@/features/disciplines/components/remove-discipline-dialog"

import dynamic from "next/dynamic"

// Modal fora do bundle inicial da rota (28/12/2026): chunk sob demanda,
// montado no primeiro clique e pré-carregado no hover/foco/toque.
const loadEditDisciplineModal = () =>
  import("@/features/disciplines/components/edit-discipline-modal").then(
    (mod) => mod.EditDisciplineModal,
  )
const EditDisciplineModal = dynamic(loadEditDisciplineModal, { ssr: false })

export interface DisciplineCardData {
  id: string
  disciplineId?: string
  /** Linha do vínculo exibido (alias quando só ele está no concurso). */
  linkDisciplineId?: string
  name: string
  topicsStudied: number
  topicsTotal: number
  questionsSolved: number
  color: string
  colorHex?: string | null
  accuracy?: number | null
  area?: string | null
  totalMinutes?: number
  status?: string
  topics?: { id: string; title: string }[]
}

// Função auxiliar para determinar classificação
function getClassification(
  topicsStudied: number,
  topicsTotal: number,
  questionsSolved: number,
  accuracy: number | null,
): "DOMINIO" | "ATENCAO" | "PRIORIDADE" | "SEM_DADOS" {
  if (topicsTotal === 0 && questionsSolved === 0) return "SEM_DADOS"
  const progresso = topicsTotal > 0 ? topicsStudied / topicsTotal : 0
  const acc = accuracy ?? 0
  // Exige amostra mínima de questões para classificar como DOMINIO
  if (questionsSolved >= 5 && progresso >= 0.8 && acc >= 80) return "DOMINIO"
  if (progresso < 0.3 || (questionsSolved >= 3 && acc < 60)) return "PRIORIDADE"
  return "ATENCAO"
}

function StatusBadge({ status }: { status: "DOMINIO" | "ATENCAO" | "PRIORIDADE" | "SEM_DADOS" }) {
  // Fase E — situação como ponto + texto (antes: pílula sólida colorida em
  // caixa alta, que competia com o nome da disciplina).
  const configs = {
    DOMINIO: { color: "bg-success", label: "Domínio" },
    ATENCAO: { color: "bg-warning", label: "Atenção" },
    PRIORIDADE: { color: "bg-destructive", label: "Prioridade" },
    SEM_DADOS: { color: "bg-muted-foreground/40", label: "Sem dados" },
  }
  const c = configs[status]
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-foreground">
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${c.color}`} />
      {c.label}
    </span>
  )
}

function formatHours(min: number): string {
  if (min <= 0) return "0h"
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h > 0 ? `${h}h${m.toString().padStart(2, "0")}` : `${m} min`
}

/** Percentual exibido em pt-BR: decimal com vírgula (ex.: 66,7%), inteiro sem casa. */
function formatPercent(value: number): string {
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
}

interface DisciplinesViewProps {
  initialData?: DisciplinesPageData | null
}

export function DisciplinesView({ initialData }: DisciplinesViewProps) {
  const router = useRouter()
  // Filtros na URL (28/12/2026): busca/ordem/status, ao lado do `name`
  // que já existia (preservado na escrita dos filtros).
  const { searchParams, writeUrlFilters } = useUrlFilters()
  const nameParam = searchParams.get("name")

  const [disciplines, setDisciplines] = useState<DisciplineCardData[]>(() => {
    return initialData?.disciplines || []
  })

  useEffect(() => {
    // P2-10: a lista do servidor é a verdade, inclusive quando fica vazia
    // (antes, length === 0 era ignorado e um cartão removido permanecia).
    if (initialData?.disciplines) {
      const timer = setTimeout(() => setDisciplines(initialData.disciplines), 0)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [initialData])

  const targetInfo = initialData?.target || {
    name: "Nenhum Concurso Ativo",
    editalName: "N/A",
    role: "N/A",
    observations: "Selecione ou crie um concurso para começar",
  }

  const totalStats = initialData?.totalStats || {
    studyTimeFormatted: "0h00min",
    totalQuestions: 0,
    accuracyPercentage: null,
    disciplinesCount: 0,
    topicsTotal: 0,
    topicsConcluded: 0,
  }

  const [viewingDiscipline, setViewingDiscipline] = useState<DisciplineCardData | null>(null)
  const [catalogTopics, setCatalogTopics] = useState<CatalogTopicWithSubTopics[]>([])
  const [disciplineStats, setDisciplineStats] = useState<DisciplineDetailStats | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)
  const [editModalMounted, setEditModalMounted] = useState(false)
  const [editingDisc, setEditingDisc] = useState<DisciplineCardData | null>(null)
  const [disciplineNameInput, setDisciplineNameInput] = useState("")
  const [isSavingDiscipline, setIsSavingDiscipline] = useState(false)
  // A2: exclusão pede confirmação antes de qualquer escrita.
  const [pendingRemove, setPendingRemove] = useState<DisciplineCardData | null>(null)
  const [isRemovingDiscipline, setIsRemovingDiscipline] = useState(false)

  const openDiscipline = async (disc: DisciplineCardData) => {
    setViewingDiscipline(disc)
    setCatalogTopics([])
    setDisciplineStats(null)
    const [catalogRes, statsRes] = await Promise.all([
      getDisciplineCatalogTopicsAction(disc.name, disc.disciplineId ?? null),
      getDisciplineDetailStatsAction(disc.name, disc.disciplineId ?? null),
    ])
    if (catalogRes.success) setCatalogTopics(catalogRes.topics)
    if (statsRes.success) setDisciplineStats(statsRes.data)
  }

  useEffect(() => {
    if (!nameParam) return
    const found = disciplines.find((d) => d.name.toLowerCase() === nameParam.toLowerCase())
    const discipline = found ?? {
      id: "custom",
      name: nameParam,
      topicsStudied: 0,
      topicsTotal: 0,
      questionsSolved: 0,
      color: "#fef08a",
    }
    let cancelled = false
    ;(async () => {
      const [catalogRes, statsRes] = await Promise.all([
        getDisciplineCatalogTopicsAction(discipline.name, discipline.disciplineId ?? null),
        getDisciplineDetailStatsAction(discipline.name, discipline.disciplineId ?? null),
      ])
      if (cancelled) return
      setViewingDiscipline(discipline)
      setCatalogTopics(catalogRes.success ? catalogRes.topics : [])
      setDisciplineStats(statsRes.success ? statsRes.data : null)
    })()
    return () => {
      cancelled = true
    }
  }, [nameParam, disciplines])

  const handleAddDiscipline = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSavingDiscipline) return
    const nameClean = disciplineNameInput.trim()
    if (!nameClean) return

    // P2-10: pré-checagem instantânea na lista exibida (o servidor continua
    // sendo a autoridade e recusa duplicada mesmo se esta lista estiver
    // desatualizada). Nada de toast de sucesso antes da confirmação.
    const nameKey = canonicalDisciplineKey(nameClean)
    if (disciplines.some((d) => canonicalDisciplineKey(d.name) === nameKey)) {
      toast.error(DUPLICATE_DISCIPLINE_ERROR)
      return
    }

    setIsSavingDiscipline(true)
    try {
      const res = await addUserDisciplineAction(nameClean)
      if (!res.success) {
        toast.error(res.error || "Erro ao salvar disciplina.")
        // Mantém o modal aberto para o usuário corrigir o nome.
        return
      }
      // Fecha o modal assim que o servidor confirma, antes do refresh da
      // rota (era a espera percebida ao salvar). A lista recebe o vínculo
      // REAL devolvido pelo servidor, sem id local inventado.
      setIsModalOpen(false)
      setDisciplineNameInput("")
      setEditingDisc(null)
      if (res.discipline) {
        const created: DisciplineCardData = {
          id: res.discipline.id,
          disciplineId: res.discipline.disciplineId,
          name: res.discipline.name,
          topicsStudied: 0,
          topicsTotal: 0,
          questionsSolved: 0,
          color: "#fef08a",
          topics: [],
        }
        setDisciplines((prev) =>
          prev.some((d) => d.id === created.id) ? prev : [...prev, created],
        )
      }
      toast.success("Disciplina cadastrada com sucesso!")
      router.refresh()
    } catch {
      toast.error("Erro inesperado ao salvar a disciplina. Tente novamente.")
    } finally {
      setIsSavingDiscipline(false)
    }
  }

  // Executa a exclusão já confirmada (lixeira confirma aqui; o modal de
  // edição confirma no próprio diálogo e chama isto via onRemove).
  const handleRemoveDiscipline = async (id: string, name: string) => {
    if (isRemovingDiscipline) return
    // P0: somente remove da lista após o servidor confirmar. IDs locais
    // (criados via otimismo antigo) não têm vínculo no banco.
    if (id.startsWith("disc-")) {
      setDisciplines((prev) => prev.filter((d) => d.id !== id))
      setPendingRemove(null)
      return
    }
    setIsRemovingDiscipline(true)
    try {
      const res = await removeUserDisciplineAction(id)
      if (res.success) {
        setDisciplines((prev) => prev.filter((d) => d.id !== id))
        setPendingRemove(null)
        toast.success(`Disciplina "${name}" removida!`)
        router.refresh()
      } else {
        toast.error(res.error || "Erro ao remover disciplina.")
      }
    } catch {
      toast.error("Erro inesperado ao remover a disciplina. Tente novamente.")
    } finally {
      setIsRemovingDiscipline(false)
    }
  }

  const handleOpenEdit = (disc: DisciplineCardData) => {
    setEditingDisc(disc)
    setEditModalMounted(true)
    setIsEditModalOpen(true)
  }

  // Sem parâmetro = busca vazia, ordem por prioridade, todas (de sempre);
  // ordem/status inválidos na URL caem no padrão.
  const urlSearchQuery = urlFilterValue(searchParams, "busca", "")
  const urlSortBy = urlFilterValue(searchParams, "ordem", "prioridade", [
    "prioridade",
    "progresso",
    "desempenho",
    "tempo",
    "nome",
  ]) as "prioridade" | "progresso" | "desempenho" | "tempo" | "nome"
  const urlFilterStatus = urlFilterValue(searchParams, "status", "todas", [
    "todas",
    "dominio",
    "atencao",
    "prioridade",
    "sem_dados",
  ]) as "todas" | "dominio" | "atencao" | "prioridade" | "sem_dados"
  const [searchQuery, setSearchQuery] = useState(urlSearchQuery)
  const [sortBy, setSortBy] = useState<
    "prioridade" | "progresso" | "desempenho" | "tempo" | "nome"
  >(urlSortBy)
  const [filterStatus, setFilterStatus] = useState<
    "todas" | "dominio" | "atencao" | "prioridade" | "sem_dados"
  >(urlFilterStatus)
  // Voltar/avançar muda a URL sem remontar: busca/ordem/status acompanham.
  const urlSearch = searchParams.toString()
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch)
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch)
    // Comparação aparada: espaço sendo digitado no fim da busca não pode
    // ser apagado pela sincronização (a URL guarda a busca aparada).
    if (urlSearchQuery !== searchQuery.trim()) setSearchQuery(urlSearchQuery)
    if (urlSortBy !== sortBy) setSortBy(urlSortBy)
    if (urlFilterStatus !== filterStatus) setFilterStatus(urlFilterStatus)
  }
  // Estado → URL, sem navegar. Padrão sai da URL; `name` é preservado.
  useEffect(() => {
    writeUrlFilters({
      busca: searchQuery.trim() || null,
      ordem: sortBy === "prioridade" ? null : sortBy,
      status: filterStatus === "todas" ? null : filterStatus,
    })
  }, [writeUrlFilters, searchQuery, sortBy, filterStatus])

  // Ordenação e Filtros
  const enriched = useMemo(() => {
    return disciplines.map((d) => {
      const accuracy = d.accuracy ?? null
      // A1: sem tópicos não há base — null ("—"), nunca 0%.
      const progress = percentOf(d.topicsStudied, d.topicsTotal)
      const classification = getClassification(
        d.topicsStudied,
        d.topicsTotal,
        d.questionsSolved,
        accuracy,
      )
      return { ...d, progress, classification }
    })
  }, [disciplines])

  const processedDisciplines = useMemo(() => {
    let list = enriched

    // Buscar
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      list = list.filter(
        (d) => d.name.toLowerCase().includes(q) || (d.area && d.area.toLowerCase().includes(q)),
      )
    }

    // Filtrar
    if (filterStatus !== "todas") {
      list = list.filter((d) => d.classification.toLowerCase() === filterStatus)
    }

    // Ordenar
    return [...list].sort((a, b) => {
      if (sortBy === "progresso") return (b.progress ?? -1) - (a.progress ?? -1)
      if (sortBy === "desempenho") {
        const accA = a.accuracy ?? -1
        const accB = b.accuracy ?? -1
        return accB - accA
      }
      if (sortBy === "tempo") return (b.totalMinutes || 0) - (a.totalMinutes || 0)
      if (sortBy === "nome") return a.name.localeCompare(b.name)
      // Padrão: prioridade
      const priorityOrder = { PRIORIDADE: 0, ATENCAO: 1, DOMINIO: 2, SEM_DADOS: 3 }
      return priorityOrder[a.classification] - priorityOrder[b.classification]
    })
  }, [enriched, searchQuery, sortBy, filterStatus])

  // PRÓXIMA PRIORIDADE: primeira com classificação PRIORIDADE, senão ATENCAO,
  // senão a de menor progresso. Amostra mínima de questões é regra do getClassification.
  const nextPriority = useMemo(() => {
    const sorted = [...enriched].sort((a, b) => {
      const priorityOrder = { PRIORIDADE: 0, ATENCAO: 1, DOMINIO: 2, SEM_DADOS: 3 }
      if (priorityOrder[a.classification] !== priorityOrder[b.classification]) {
        return priorityOrder[a.classification] - priorityOrder[b.classification]
      }
      return (a.progress ?? -1) - (b.progress ?? -1)
    })
    return sorted[0] || null
  }, [enriched])

  // MELHOR DESEMPENHO: maior acerto entre disciplinas com amostra mínima de 5 questões
  const bestDiscipline = useMemo(() => {
    const candidates = enriched.filter(
      (d) => d.questionsSolved >= 5 && d.accuracy !== null && d.accuracy !== undefined,
    )
    if (candidates.length === 0) return null
    return [...candidates].sort((a, b) => (b.accuracy ?? 0) - (a.accuracy ?? 0))[0] || null
  }, [enriched])

  const totalTopics = disciplines.reduce((acc, d) => acc + d.topicsTotal, 0)
  const totalStudied = disciplines.reduce((acc, d) => acc + d.topicsStudied, 0)
  const totalProgress = percentOf(totalStudied, totalTopics)

  if (viewingDiscipline) {
    const targetRole = initialData?.target ? targetInfo.role : undefined
    return (
      <DisciplineDetailView
        disciplineName={viewingDiscipline.name}
        topicsTotal={viewingDiscipline.topicsTotal}
        catalogTopics={catalogTopics}
        stats={disciplineStats}
        {...(targetRole ? { targetName: targetRole } : {})}
        onBack={() => {
          setCatalogTopics([])
          setDisciplineStats(null)
          setViewingDiscipline(null)
        }}
      />
    )
  }

  return (
    <div className="space-y-5">
      {/* BARRA DE CONTEXTO + AÇÕES — Fase E: o título está no cabeçalho fixo;
          aqui ficam o concurso atual, a busca e a ação principal numa só linha
          (antes: banner com H1 repetido + cartão só para o concurso). */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <ShieldCheck aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
          <p
            className="min-w-0 truncate text-[13px] text-muted-foreground"
            title={`${targetInfo.name} · Cargo: ${targetInfo.role}`}
          >
            <span className="font-medium text-foreground">{targetInfo.name}</span>
            <span> · Cargo: {targetInfo.role}</span>
          </p>
        </div>

        <div className="flex w-full items-center gap-2 md:w-auto">
          <div className="relative flex-1 md:w-64 md:flex-none">
            <Search aria-hidden className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Buscar disciplina"
              placeholder="Buscar disciplina…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-9 pl-8 text-base sm:text-xs"
            />
          </div>
          <Button
            onClick={() => {
              setEditingDisc(null)
              setDisciplineNameInput("")
              setIsModalOpen(true)
            }}
            className="shrink-0"
          >
            <Plus aria-hidden className="h-4 w-4" />
            Nova disciplina
          </Button>
        </div>
      </div>

      {/* RESUMO GERAL — uma faixa de métricas; o progresso do edital fica na
          própria faixa (antes era um terceiro bloco separado). */}
      {/* Fase 3C: escopo de cada total no próprio cartão — tempo,
          questões e acerto são do histórico geral (todas as sessões,
          inclusive de outros concursos/sem disciplina, decisão P0);
          disciplinas e progresso são as linhas do concurso ativo.
          Sem o rótulo, o topo parecia não bater com a soma dos cartões. */}
      <MetricStrip>
        <Metric label="Tempo total de estudo" value={totalStats.studyTimeFormatted} hint="histórico geral" />
        <Metric label="Questões (total)" value={totalStats.totalQuestions} hint="histórico geral" />
        {/* Fase H: sem questões não há acerto — "—", não "0%". */}
        <Metric
          label="Acerto"
          value={formatPercentOrDash(totalStats.accuracyPercentage, totalStats.totalQuestions > 0)}
          hint="histórico geral"
        />
        <Metric label="Disciplinas" value={disciplines.length} hint="no concurso ativo" />
        <div className="col-span-2 min-w-0 space-y-1.5 lg:col-span-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">Progresso do edital</span>
            <span className="text-lg font-semibold tabular-nums text-foreground">{formatPercentOrDash(totalProgress)}</span>
          </div>
          <Progress value={totalProgress ?? 0} aria-label="Progresso do edital" />
          <p className="text-[11px] tabular-nums text-muted-foreground">
            {totalStudied} de {totalTopics} {pluralWord(totalTopics, "tópico", "tópicos")} do concurso ativo
          </p>
        </div>
      </MetricStrip>

      {/* PAINÉIS DE PRIORIDADE E DESEMPENHO */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="flex h-full flex-col rounded-lg border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
              <Target aria-hidden className="h-4 w-4 text-muted-foreground" />
              Próxima prioridade
            </span>
            {nextPriority && <StatusBadge status={nextPriority.classification} />}
          </div>
          {nextPriority ? (
            <div className="flex flex-1 flex-col gap-3 pt-3">
              <h3 className="type-h2 text-foreground truncate" title={nextPriority.name}>
                {nextPriority.name}
              </h3>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-muted-foreground">Progresso</span>
                  <span className="text-foreground">{formatPercentOrDash(nextPriority.progress)}</span>
                </div>
                <Progress value={nextPriority.progress ?? 0} aria-label={`Progresso em ${nextPriority.name}`} />
                <p className="text-[11px] tabular-nums text-muted-foreground">
                  {nextPriority.topicsStudied} / {nextPriority.topicsTotal}{" "}
                  {pluralWord(nextPriority.topicsTotal, "tópico", "tópicos")} ·{" "}
                  {pluralize(nextPriority.questionsSolved, "questão", "questões")} ·{" "}
                  {formatHours(nextPriority.totalMinutes || 0)}{" "}
                  {pluralWord(nextPriority.totalMinutes || 0, "estudado", "estudados")}
                </p>
              </div>
              <Button onClick={() => openDiscipline(nextPriority)} variant="outline" size="sm" className="mt-auto self-start">
                Ver disciplina
              </Button>
            </div>
          ) : (
            <p className="pt-3 text-[13px] text-muted-foreground">
              Nenhuma disciplina com prioridade no momento. Bons estudos!
            </p>
          )}
        </div>

        <div className="flex h-full flex-col rounded-lg border border-border bg-card p-4">
          <span className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
            <Trophy aria-hidden className="h-4 w-4 text-muted-foreground" />
            Melhor desempenho
          </span>
          {bestDiscipline ? (
            <div className="flex flex-1 flex-col gap-3 pt-3">
              <h3
                className="type-h2 text-foreground truncate"
                title={bestDiscipline.name}
              >
                {bestDiscipline.name}
              </h3>
              <div className="flex items-end gap-6">
                <div>
                  <span className="text-2xl font-semibold tabular-nums text-foreground block leading-none">
                    {formatPercentOrDash(bestDiscipline.accuracy)}
                  </span>
                  <span className="type-label">
                    Acerto
                  </span>
                </div>
                <div>
                  <span className="text-2xl font-semibold tabular-nums text-foreground block leading-none">
                    {bestDiscipline.questionsSolved}
                  </span>
                  <span className="type-label">
                    Questões
                  </span>
                </div>
              </div>
              <Button onClick={() => openDiscipline(bestDiscipline)} variant="outline" size="sm" className="mt-auto self-start">
                Ver disciplina
              </Button>
            </div>
          ) : (
            <p className="pt-3 text-[13px] text-muted-foreground">
              Responda pelo menos 5 questões em uma disciplina para revelar seu melhor desempenho.
            </p>
          )}
        </div>
      </div>

      {/* FILTROS — Fase E: segmented control + ordenação (a busca foi para a
          barra do topo e vale para todas as larguras de tela). */}
      <section aria-labelledby="lista-disciplinas" className="space-y-2.5">
        {/* Mobile: título + ordenação na 1ª linha e o filtro ocupando a 2ª
            linha inteira; desktop: tudo numa linha. */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="lista-disciplinas" className="type-h3 mr-auto text-foreground">
            Todas as disciplinas
          </h2>
          <div className="order-last flex w-full items-center gap-2 sm:order-none sm:w-auto">
            <div
              role="group"
              aria-label="Filtrar por situação"
              className="no-scrollbar flex w-full items-center overflow-x-auto rounded-md bg-muted p-0.5 sm:inline-flex sm:w-auto"
            >
              {(
                [
                  ["todas", "Todas"],
                  ["dominio", "Domínio"],
                  ["atencao", "Atenção"],
                  ["prioridade", "Prioridade"],
                  ["sem_dados", "Sem dados"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilterStatus(value)}
                  aria-pressed={filterStatus === value}
                  className={`flex-1 rounded-[5px] px-2 py-1 max-md:min-h-10 text-xs sm:flex-none sm:px-2.5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    filterStatus === value
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Ordenar disciplinas"
              className="h-8 shrink-0 rounded-md border border-input bg-card px-2 text-base sm:text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-10"
            >
              <option value="prioridade">Prioridade</option>
              <option value="progresso">Progresso</option>
              <option value="desempenho">Desempenho</option>
              <option value="tempo">Tempo</option>
              <option value="nome">Nome</option>
            </select>
        </div>

        {/* LISTA — tabela no desktop, linhas compactas no mobile (antes: grade
            de cards com ações que só apareciam no hover). */}
        {processedDisciplines.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border">
            <EmptyState
              icon={Folder}
              title="Nenhuma disciplina encontrada"
              description="Adicione uma disciplina ou ajuste os filtros para ver as matérias do seu edital."
              action={
                <Button
                  onClick={() => {
                    setEditingDisc(null)
                    setDisciplineNameInput("")
                    setIsModalOpen(true)
                  }}
                >
                  <Plus aria-hidden className="h-4 w-4" />
                  Nova disciplina
                </Button>
              }
            />
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="type-label hidden grid-cols-[minmax(0,2.2fr)_110px_minmax(140px,1.2fr)_90px_90px_80px_120px_76px] gap-4 border-b border-border bg-muted/40 px-4 py-2 lg:grid">
              <span>Disciplina</span>
              <span>Situação</span>
              <span>Progresso</span>
              <span className="text-right">Questões</span>
              <span className="text-right">Acerto</span>
              <span className="text-right">Tempo</span>
              <span>Área</span>
              <span className="text-right">Ações</span>
            </div>
            <ul className="divide-y divide-border">
              {processedDisciplines.map((disc) => (
                <li
                  key={disc.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-muted/30 lg:grid-cols-[minmax(0,2.2fr)_110px_minmax(140px,1.2fr)_90px_90px_80px_120px_76px]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: disc.color }}
                    />
                    <button
                      type="button"
                      onClick={() => openDiscipline(disc)}
                      className="inline-flex min-w-0 items-center truncate text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm max-md:min-h-10"
                      title={disc.name}
                    >
                      {disc.name}
                    </button>
                  </div>
                  <div className="justify-self-end lg:justify-self-start">
                    <StatusBadge status={disc.classification} />
                  </div>
                  <div className="col-span-2 flex min-w-0 items-center gap-2.5 lg:col-span-1">
                    <Progress value={disc.progress ?? 0} className="flex-1" aria-label={`Progresso em ${disc.name}`} />
                    <span className="w-24 shrink-0 text-right text-xs tabular-nums text-muted-foreground lg:w-auto">
                      {formatPercentOrDash(disc.progress)} · {disc.topicsStudied}/{disc.topicsTotal}
                    </span>
                  </div>
                  <p className="min-w-0 text-xs tabular-nums text-muted-foreground lg:hidden">
                    {pluralize(disc.questionsSolved, "questão", "questões")} ·{" "}
                    {disc.accuracy !== null && disc.accuracy !== undefined ? `${formatPercent(disc.accuracy)} de acerto` : "sem acerto"} ·{" "}
                    {formatHours(disc.totalMinutes || 0)}
                  </p>
                  <span className="hidden text-right text-sm tabular-nums text-foreground lg:block">
                    {disc.questionsSolved}
                  </span>
                  <span className="hidden text-right text-sm tabular-nums text-foreground lg:block">
                    {disc.accuracy !== null && disc.accuracy !== undefined ? formatPercent(disc.accuracy) : "—"}
                  </span>
                  <span className="hidden text-right text-sm tabular-nums text-foreground lg:block">
                    {formatHours(disc.totalMinutes || 0)}
                  </span>
                  <span
                    className="hidden truncate text-xs text-muted-foreground lg:block"
                    title={disc.area || "Geral"}
                  >
                    {disc.area || "Geral"}
                  </span>
                  <div className="flex items-center justify-end gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => handleOpenEdit(disc)}
                      onMouseEnter={() => void loadEditDisciplineModal()}
                      onFocus={() => void loadEditDisciplineModal()}
                      onTouchStart={() => void loadEditDisciplineModal()}
                      title="Editar disciplina" 
                      aria-label={`Editar ${disc.name}`}
                    >
                      <SquarePen aria-hidden className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setPendingRemove(disc)}
                      className="text-muted-foreground hover:text-destructive"
                      title="Remover disciplina"
                      aria-label={`Remover ${disc.name}`}
                    >
                      <Trash2 aria-hidden className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Modal Criar / Editar Disciplina */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="p-4 sm:p-6 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              Adicionar Nova Disciplina
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleAddDiscipline} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-muted-foreground">
                Nome da Disciplina *
              </label>
              <Input
                placeholder="Ex: Direito Financeiro, Auditoria..."
                value={disciplineNameInput}
                onChange={(e) => setDisciplineNameInput(e.target.value)}
                autoFocus
                required
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsModalOpen(false)}
                disabled={isSavingDiscipline}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={isSavingDiscipline}
                className="bg-emerald-500 hover:bg-emerald-600 text-white font-semibold"
              >
                {isSavingDiscipline ? "Salvando..." : "Salvar Disciplina"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal Editar Disciplina */}
      {(isEditModalOpen || editModalMounted) && (
        <EditDisciplineModal
        open={isEditModalOpen}
        onOpenChange={setIsEditModalOpen}
        disciplineName={editingDisc?.name || ""}
        disciplineColor={editingDisc?.color || "#fef08a"}
        disciplineId={editingDisc?.disciplineId ?? null}
        appearanceDisciplineId={editingDisc?.linkDisciplineId ?? editingDisc?.disciplineId ?? null}
        targetId={initialData?.target?.id ?? null}
        targetName={initialData?.target?.id ? targetInfo.name : null}
        storedColorHex={editingDisc?.colorHex ?? null}
        initialTopics={editingDisc?.topics ?? []}
        otherDisciplineNames={disciplines
          .filter((d) => d.id !== editingDisc?.id)
          .map((d) => d.name)}
        onSave={(data) => {
          if (editingDisc) {
            setDisciplines(
              disciplines.map((d) =>
                d.id === editingDisc.id
                  ? {
                      ...d,
                      name: data.name,
                      color: data.color,
                      topics: data.topics.map((t) => ({ id: t.id, title: t.title })),
                      topicsTotal: data.topics.length,
                    }
                  : d,
              ),
            )
            toast.success(`Disciplina "${data.name}" atualizada!`)
            router.refresh()
          }
        }}
          onRemove={() => {
            if (editingDisc) {
              handleRemoveDiscipline(editingDisc.id, editingDisc.name)
            }
          }}
        />
      )}

      {/* A2: confirmação de exclusão (lixeira), padrão do Histórico */}
      <RemoveDisciplineDialog
        open={pendingRemove !== null}
        disciplineName={pendingRemove?.name ?? ""}
        targetName={initialData?.target?.id ? targetInfo.name : null}
        {...(pendingRemove
          ? { topicsTotal: pendingRemove.topicsTotal, topicsStudied: pendingRemove.topicsStudied }
          : {})}
        isRemoving={isRemovingDiscipline}
        onCancel={() => setPendingRemove(null)}
        onConfirm={() => {
          if (pendingRemove) {
            void handleRemoveDiscipline(pendingRemove.id, pendingRemove.name)
          }
        }}
      />
    </div>
  )
}
