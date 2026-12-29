"use client"

import { useCallback, useEffect, useRef, useState, useTransition } from "react"

import { useRouter } from "next/navigation"
import { Archive, PauseCircle, Play, Plus, RotateCcw } from "lucide-react"
import { toast } from "sonner"

import {
  filterReviewQueue,
  newReviewCount,
  REVIEW_PERIOD_FILTERS,
  reviewDueBucketLabel,
  reviewItemLabel,
  reviewQueueSummaryText,
  type ReviewPeriodFilter,
} from "@/application/review-engine/review-queue"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Metric, MetricStrip } from "@/components/ui/metric"
import { SectionHeader } from "@/components/ui/section-header"
import {
  REVIEW_SOURCE_LABEL,
  REVIEW_STATE_LABEL,
  type ReviewItemView,
  type ReviewsOverview,
} from "@/domain/reviews/models"
import { useReviewActionsRef } from "@/features/reviews/review-actions"
import { useUrlFilters } from "@/hooks/use-url-filters"
import { pluralWord } from "@/lib/plural"
import { urlFilterValue } from "@/lib/url-filters"

import dynamic from "next/dynamic"

// Modais fora do bundle inicial da rota (28/12/2026): chunk sob demanda,
// montados no primeiro clique e pré-carregados no hover/foco/toque.
const loadReviewSessionModal = () =>
  import("@/features/reviews/components/review-session-modal").then(
    (mod) => mod.ReviewSessionModal,
  )
const ReviewSessionModal = dynamic(loadReviewSessionModal, { ssr: false })
const loadAddToReviewModal = () =>
  import("@/features/reviews/components/add-to-review-modal").then(
    (mod) => mod.AddToReviewModal,
  )
const AddToReviewModal = dynamic(loadAddToReviewModal, { ssr: false })
import { daysAgoKeyInSaoPaulo, formatStudyDateInSaoPaulo, todayKeyInSaoPaulo } from "@/lib/sao-paulo"

/** Data/hora de vencimento em texto curto, no fuso do aluno. */
function dueLabel(iso: string): string {
  return formatStudyDateInSaoPaulo(iso) || "—"
}


/** "Próximas" visíveis conforme o filtro de período (ordem do servidor). */
function visibleUpcomingItems(
  periodFilter: ReviewPeriodFilter,
  upcoming: ReviewItemView[],
  todayKey: string,
  horizonKey: string,
): ReviewItemView[] {
  if (periodFilter === "todas") return upcoming
  if (periodFilter === "proximos-7d") return filterReviewQueue(upcoming, periodFilter, todayKey, horizonKey)
  return []
}

/** Título do vazio da fila conforme o filtro ativo. */
function emptyQueueTitle(periodFilter: ReviewPeriodFilter): string {
  if (periodFilter === "atrasadas") return "Nenhuma revisão atrasada"
  if (periodFilter === "hoje") return "Nada vencendo hoje"
  return "Nenhuma revisão para agora"
}

/** Orientação do vazio: filtro, agendadas ou de onde vêm as revisões. */
function emptyQueueDescription(isFiltered: boolean, globallyEmpty: boolean, upcomingCount: number): string {
  if (isFiltered && !globallyEmpty) {
    return "Nenhum item neste período. Troque o filtro para ver o restante da fila."
  }
  if (upcomingCount > 0) return "Os itens agendados aparecem em “Próximas”."
  return "Estude ou registre um simulado: o conteúdo e os erros entram aqui automaticamente no dia seguinte. Você também pode adicionar um tópico do edital."
}

function ItemRow({
  item,
  actions,
  bucketLabel,
}: {
  item: ReviewItemView
  actions?: React.ReactNode
  /** Rótulo de vencimento na fila ("Atrasada"/"Para hoje"/"Nova"). */
  bucketLabel?: string
}) {
  return (
    <li className="flex items-center justify-between gap-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p
          className="truncate text-[13px] font-medium text-foreground"
          title={reviewItemLabel(item)}
        >
          {reviewItemLabel(item)}
        </p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground" title={item.disciplineName}>
          {item.disciplineName} · {REVIEW_SOURCE_LABEL[item.sourceType]} · {REVIEW_STATE_LABEL[item.state]}
          {bucketLabel ? ` · ${bucketLabel}` : ""}
          {item.reps > 0 ? ` · ${item.reps} ${item.reps === 1 ? "revisão" : "revisões"}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="tabular-nums text-xs text-muted-foreground">{dueLabel(item.dueAt)}</span>
        {actions}
      </div>
    </li>
  )
}

/** A4 frente 3: rodapé da janela de uma lista — total visível e caminho
 * para ver o resto, sem renderizar a fila inteira de uma vez. */
function ShowMoreFooter({
  shown,
  total,
  label,
  onShowMore,
}: {
  shown: number
  total: number
  label: string
  onShowMore: () => void
}) {
  if (total <= shown) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
      <span className="text-xs text-muted-foreground tabular-nums">
        Mostrando {shown} de {total} {label}
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onShowMore}>
        Mostrar mais
      </Button>
    </div>
  )
}

const REVIEW_PAGE_SIZE = 10

export function ReviewsView({ initialOverview }: { initialOverview: ReviewsOverview }) {
  const router = useRouter()
  const reviewRef = useReviewActionsRef()
  const [overview, setOverview] = useState<ReviewsOverview>(initialOverview)
  const [sessionOpen, setSessionOpen] = useState(false)
  const [sessionModalMounted, setSessionModalMounted] = useState(false)
  const [sessionItemId, setSessionItemId] = useState<string | null>(null)
  const openSession = (itemId: string | null) => {
    setSessionItemId(itemId)
    setSessionModalMounted(true)
    setSessionOpen(true)
  }
  const [addOpen, setAddOpen] = useState(false)
  const [addModalMounted, setAddModalMounted] = useState(false)
  const openAdd = () => {
    setAddModalMounted(true)
    setAddOpen(true)
  }
  const [isPending, startTransition] = useTransition()
  // G2.24: ao fechar a sessão, `refresh()` deixa o botão "Iniciar revisão"
  // desabilitado por um instante (isPending) e o foco que o diálogo devolve a
  // ele se perdia no <body>. Marcamos que o foco deve voltar e o devolvemos
  // quando a atualização termina (ou ao resumo, se não houver mais o que revisar).
  const startButtonRef = useRef<HTMLButtonElement>(null)
  const summaryRef = useRef<HTMLElement>(null)
  const returnFocusRef = useRef(false)
  useEffect(() => {
    if (isPending || !returnFocusRef.current) return
    returnFocusRef.current = false
    const start = startButtonRef.current
    if (start && !start.disabled) start.focus()
    else summaryRef.current?.focus()
  }, [isPending, overview])
  // G2.1 FASE 2 — filtro de período client-side (apresentação; o cache e os
  // dados canônicos não mudam). Desde 28/12/2026 ele mora na URL
  // (?periodo=), como os filtros das outras telas: sem parâmetro, "todas";
  // valor inválido cai em "todas".
  const { searchParams, writeUrlFilters } = useUrlFilters()
  const urlPeriodFilter = urlFilterValue(
    searchParams,
    "periodo",
    "todas",
    REVIEW_PERIOD_FILTERS.map((f) => f.id),
  ) as ReviewPeriodFilter
  const [periodFilter, setPeriodFilter] = useState<ReviewPeriodFilter>(urlPeriodFilter)
  const urlSearch = searchParams.toString()
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch)
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch)
    if (urlPeriodFilter !== periodFilter) setPeriodFilter(urlPeriodFilter)
  }
  useEffect(() => {
    writeUrlFilters({ periodo: periodFilter === "todas" ? null : periodFilter })
  }, [writeUrlFilters, periodFilter])
  // A4 frente 3: janela por seção (fila/próximas/suspensas/arquivadas).
  const [visibleCounts, setVisibleCounts] = useState({
    due: REVIEW_PAGE_SIZE,
    upcoming: REVIEW_PAGE_SIZE,
    suspended: REVIEW_PAGE_SIZE,
    archived: REVIEW_PAGE_SIZE,
  })
  const showMore = useCallback((section: keyof typeof visibleCounts) => {
    setVisibleCounts((prev) => ({ ...prev, [section]: prev[section] + REVIEW_PAGE_SIZE }))
  }, [])

  const refresh = useCallback(async () => {
    // P1 item 6: falha ao atualizar não pode deixar a tela presa nem exigir
    // reload — mantém o que já estava na tela e avisa.
    try {
      const res = await reviewRef.current.getReviewsOverviewAction()
      if (res.data) setOverview(res.data)
      else if (res.error) toast.error(res.error)
    } catch {
      toast.error("Não foi possível atualizar as revisões. Tente novamente.")
    }
    startTransition(() => router.refresh())
  }, [router, reviewRef])

  const flag = useCallback(
    async (itemId: string, action: "SUSPEND" | "UNSUSPEND" | "ARCHIVE" | "RESTORE", message: string) => {
      const res = await reviewRef.current.setReviewItemFlagAction(itemId, action)
      if (res.error) {
        toast.error(res.error)
        return
      }
      toast.success(message)
      await refresh()
    },
    [refresh, reviewRef],
  )

  const { counts, due, upcoming, suspended, archived, retention, nextDueAt } = overview

  // Fase I.5 (achado A2): `counts === null` quer dizer que a leitura NÃO
  // aconteceu. Nesse caso a página não monta resumo, fila nem seções — todas
  // ficariam zeradas e pareceriam "você não tem revisões", que é justamente a
  // mentira que esta correção elimina. O aluno vê o que de fato houve: uma falha
  // de carregamento, com a opção de tentar de novo.
  if (counts === null) {
    return (
      <div className="space-y-5">
        <section
          aria-label="Erro ao carregar as revisões"
          className="rounded-lg border border-border bg-card p-4"
        >
          <EmptyState
            compact
            title="Não foi possível carregar suas revisões"
            description="A consulta ao servidor falhou, então não temos como dizer quantas revisões você tem. Nada foi perdido: tente novamente em instantes."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="outline" size="sm" disabled={isPending} onClick={() => void refresh()}>
                  <RotateCcw aria-hidden className="mr-1.5 h-3.5 w-3.5" />
                  Tentar novamente
                </Button>
                {/* A sessão é aberta pelo servidor e não depende das contagens:
                    não desabilitamos por falta de um dado que não conseguimos ler. */}
                <Button
                  size="sm"
                  onClick={() => openSession(null)}
                  onMouseEnter={() => void loadReviewSessionModal()}
                  onFocus={() => void loadReviewSessionModal()}
                  onTouchStart={() => void loadReviewSessionModal()}
                >
                  <Play aria-hidden className="mr-1.5 h-3.5 w-3.5" fill="currentColor" />
                  {overview.hasActiveSession ? "Continuar revisão" : "Iniciar revisão"}
                </Button>
              </div>
            }
          />
        </section>

        {(sessionOpen || sessionModalMounted) && (
          <ReviewSessionModal
            open={sessionOpen}
            itemId={sessionItemId}
            onOpenChange={(open) => {
              setSessionOpen(open)
              if (!open) void refresh()
            }}
          />
        )}
      </div>
    )
  }

  const dueTotal = counts.overdue + counts.today + counts.newItems

  // Filtro aplicado sobre as listas já ordenadas do servidor (ordem canônica
  // preservada). Resumo/contagens seguem globais (verdade do servidor).
  const todayKey = todayKeyInSaoPaulo()
  // Horizonte de 7 dias derivado da chave de hoje (sem relógio no render:
  // daysAgo negativo desloca para frente, na mesma aritmética de calendário).
  const horizonKey = daysAgoKeyInSaoPaulo(-7, todayKey)
  const visibleDue =
    periodFilter === "proximos-7d" ? [] : filterReviewQueue(due, periodFilter, todayKey, horizonKey)
  const visibleUpcoming = visibleUpcomingItems(periodFilter, upcoming, todayKey, horizonKey)
  const isFiltered = periodFilter !== "todas"
  const globallyEmpty = due.length === 0 && upcoming.length === 0

  return (
    <div className="space-y-5">
      {/* Resumo: só números medidos. Sem revisões respondidas, a retenção é "—". */}
      <section
        ref={summaryRef}
        tabIndex={-1}
        aria-label="Resumo das revisões"
        className="rounded-lg border border-border bg-card focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <MetricStrip className="border-y-0">
          <Metric
            label="Para revisar agora"
            value={dueTotal}
            hint={`${counts.overdue} ${pluralWord(counts.overdue, "atrasada", "atrasadas")}`}
          />
          <Metric label="Novas" value={newReviewCount(counts)} hint="nunca revisadas, vencendo até hoje" />
          <Metric label="Próximas" value={counts.upcoming} hint="já agendadas" />
          <Metric
            label="Retenção"
            value={retention.rate === null ? "—" : `${Math.round(retention.rate * 100)}%`}
            hint={
              retention.answered === 0
                ? "sem respostas ainda"
                : `${retention.answered} ${retention.answered === 1 ? "resposta" : "respostas"} (12 meses)`
            }
          />
        </MetricStrip>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4">
          <p className="text-[13px] text-muted-foreground">
            {reviewQueueSummaryText({
              dueTotal,
              overdue: counts.overdue,
              nextDueLabel: nextDueAt ? dueLabel(nextDueAt) : null,
            })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={openAdd}
              onMouseEnter={() => void loadAddToReviewModal()}
              onFocus={() => void loadAddToReviewModal()}
              onTouchStart={() => void loadAddToReviewModal()}
            >
              <Plus aria-hidden className="mr-1.5 h-3.5 w-3.5" />
              Adicionar tópico
            </Button>
            <Button
              ref={startButtonRef}
              size="sm"
              disabled={dueTotal === 0 || isPending}
              onClick={() => openSession(null)}
              onMouseEnter={() => void loadReviewSessionModal()}
              onFocus={() => void loadReviewSessionModal()}
              onTouchStart={() => void loadReviewSessionModal()}
            >
              <Play aria-hidden className="mr-1.5 h-3.5 w-3.5" fill="currentColor" />
              {overview.hasActiveSession ? "Continuar revisão" : "Iniciar revisão"}
            </Button>
          </div>
        </div>
      </section>

      {/* Fila: atrasadas → de hoje → novas (ordem do servidor). */}
      <section aria-label="Fila de revisão" className="space-y-3">
        <SectionHeader
          as="h2"
          title="Para revisar agora"
          description="Atrasadas primeiro, depois as de hoje e as novas"
        />
        {/* G2.1 FASE 2 — filtro por período (na URL desde 28/12/2026). */}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar revisões por período">
          {REVIEW_PERIOD_FILTERS.map((f) => {
            const active = periodFilter === f.id
            return (
              <Button
                key={f.id}
                type="button"
                variant={active ? "default" : "outline"}
                size="sm"
                aria-pressed={active}
                onClick={() => {
                  setPeriodFilter(f.id)
                  setVisibleCounts((prev) => ({
                    ...prev,
                    due: REVIEW_PAGE_SIZE,
                    upcoming: REVIEW_PAGE_SIZE,
                  }))
                }}
              >
                {f.label}
              </Button>
            )
          })}
        </div>
        <div className="rounded-lg border border-border bg-card">
          {visibleDue.length === 0 ? (
            <EmptyState
              compact
              title={emptyQueueTitle(periodFilter)}
              description={emptyQueueDescription(isFiltered, globallyEmpty, counts.upcoming)}
              action={
                globallyEmpty ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={openAdd}
                    onMouseEnter={() => void loadAddToReviewModal()}
                    onFocus={() => void loadAddToReviewModal()}
                    onTouchStart={() => void loadAddToReviewModal()}
                  >
                    Adicionar tópico
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="divide-y divide-border">
              {visibleDue.slice(0, visibleCounts.due).map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  bucketLabel={reviewDueBucketLabel(item, todayKey)}
                  actions={
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Suspender ${reviewItemLabel(item)}`}
                      onClick={() => void flag(item.id, "SUSPEND", "Item suspenso.")}
                    >
                      <PauseCircle aria-hidden className="h-3.5 w-3.5" />
                    </Button>
                  }
                />
              ))}
            </ul>
          )}
          <ShowMoreFooter
            shown={Math.min(visibleCounts.due, visibleDue.length)}
            total={visibleDue.length}
            label={pluralWord(visibleDue.length, "item na fila", "itens na fila")}
            onShowMore={() => showMore("due")}
          />
        </div>
      </section>

      {visibleUpcoming.length > 0 && (
        <section aria-label="Próximas revisões" className="space-y-3">
          <SectionHeader
            as="h2"
            title={periodFilter === "proximos-7d" ? "Próximos 7 dias" : "Próximas"}
            description="Datas calculadas pelas suas respostas"
          />
          <div className="rounded-lg border border-border bg-card">
            <ul className="divide-y divide-border">
              {visibleUpcoming.slice(0, visibleCounts.upcoming).map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  actions={
                    // A2: item futuro não abre sessão (era modal vazio "0 de
                    // 0"): botão desabilitado dizendo quando vence — a data
                    // já está na linha, o motivo fica no próprio botão.
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled
                      title={`Vence em ${dueLabel(item.dueAt)}`}
                      aria-label={`${reviewItemLabel(item)} vence em ${dueLabel(item.dueAt)}`}
                    >
                      Vence {dueLabel(item.dueAt)}
                    </Button>
                  }
                />
              ))}
            </ul>
            <ShowMoreFooter
              shown={Math.min(visibleCounts.upcoming, visibleUpcoming.length)}
              total={visibleUpcoming.length}
              label={pluralWord(visibleUpcoming.length, "revisão próxima", "revisões próximas")}
              onShowMore={() => showMore("upcoming")}
            />
          </div>
        </section>
      )}

      {suspended.length > 0 && (
        <section aria-label="Revisões suspensas" className="space-y-3">
          <SectionHeader as="h2" title="Suspensas" description="Fora da fila, com o progresso preservado" />
          <div className="rounded-lg border border-border bg-card">
            <ul className="divide-y divide-border">
              {suspended.slice(0, visibleCounts.suspended).map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  actions={
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Reativar ${reviewItemLabel(item)}`}
                        onClick={() => void flag(item.id, "UNSUSPEND", "Item reativado.")}
                      >
                        <RotateCcw aria-hidden className="mr-1.5 h-3.5 w-3.5" />
                        Reativar
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Arquivar ${reviewItemLabel(item)}`}
                        onClick={() => void flag(item.id, "ARCHIVE", "Item arquivado.")}
                      >
                        <Archive aria-hidden className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  }
                />
              ))}
            </ul>
            <ShowMoreFooter
              shown={Math.min(visibleCounts.suspended, suspended.length)}
              total={suspended.length}
              label={pluralWord(suspended.length, "revisão suspensa", "revisões suspensas")}
              onShowMore={() => showMore("suspended")}
            />
          </div>
        </section>
      )}

      {archived.length > 0 && (
        <section aria-label="Revisões arquivadas" className="space-y-3">
          <SectionHeader
            as="h2"
            title="Arquivadas"
            description="Fora das revisões; o histórico de respostas continua guardado"
          />
          <div className="rounded-lg border border-border bg-card">
            <ul className="divide-y divide-border">
              {archived.slice(0, visibleCounts.archived).map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  actions={
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Restaurar ${reviewItemLabel(item)}`}
                      onClick={() => void flag(item.id, "RESTORE", "Item restaurado.")}
                    >
                      <RotateCcw aria-hidden className="mr-1.5 h-3.5 w-3.5" />
                      Restaurar
                    </Button>
                  }
                />
              ))}
            </ul>
            <ShowMoreFooter
              shown={Math.min(visibleCounts.archived, archived.length)}
              total={archived.length}
              label={pluralWord(archived.length, "revisão arquivada", "revisões arquivadas")}
              onShowMore={() => showMore("archived")}
            />
          </div>
        </section>
      )}

      {counts.archived > archived.length && (
        <p className="text-xs text-muted-foreground">
          Mostrando {Math.min(visibleCounts.archived, archived.length)} de {counts.archived}{" "}
          {pluralWord(counts.archived, "item arquivado", "itens arquivados")}.
        </p>
      )}

      {/* G2.24: era <p> com <Badge> (um <div>) dentro — HTML inválido que gerava erro de hidratação. */}
      <div className="text-xs text-muted-foreground">
        <Badge variant="outline">Como funciona</Badge>{" "}
        Sessões de estudo e erros em simulados entram automaticamente na revisão, vencendo no dia
        seguinte (24h); erros novos antecipam um item já agendado. Depois disso, cada resposta
        recalcula a próxima data pelo algoritmo FSRS, a partir do seu histórico — e o prazo exibido
        em cada botão é exatamente o vencimento gravado. Você também pode adicionar tópicos do
        edital manualmente, e suspender ou arquivar o que não quiser revisar.
      </div>

      {(sessionOpen || sessionModalMounted) && (
        <ReviewSessionModal
          open={sessionOpen}
          itemId={sessionItemId}
          onOpenChange={(open) => {
            setSessionOpen(open)
            if (!open) {
              returnFocusRef.current = true
              void refresh()
            }
          }}
        />
      )}
      {(addOpen || addModalMounted) && (
        <AddToReviewModal
          open={addOpen}
          onOpenChange={(open) => {
            setAddOpen(open)
            if (!open) void refresh()
          }}
        />
      )}
    </div>
  )
}
