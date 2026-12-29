"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { ArrowLeft, CircleDot, Layers, Plus, RefreshCcw } from "lucide-react"
import { toast } from "sonner"

import {
  activateCycleAction,
  deleteCycleAction,
  getCyclesAction,
  pauseCycleAction,
} from "@/application/study-cycle/study-cycle.actions"
import { pickActiveCycleOverview } from "@/application/study-cycle/pick-active-cycle"
import { getDisciplinesForAutocomplete } from "@/application/study-session/get-disciplines.action"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { PageHeader } from "@/components/ui/page-header"
import type { CycleOverview } from "@/domain/study-cycle/study-cycle.types"
import { ActiveCyclePanel } from "@/features/study-cycle/components/active-cycle-panel"
import { CycleCard } from "@/features/study-cycle/components/cycle-card"
import { cn } from "@/lib/utils"

import dynamic from "next/dynamic"

// Modais fora do bundle inicial da rota (28/12/2026): chunk sob demanda,
// montados no primeiro clique e pré-carregados no hover/foco/toque.
const loadCreateCycleModal = () =>
  import("@/features/study-cycle/components/create-cycle-modal").then(
    (mod) => mod.CreateCycleModal,
  )
const CreateCycleModal = dynamic(loadCreateCycleModal, { ssr: false })
const loadEditCycleModal = () =>
  import("@/features/study-cycle/components/edit-cycle-modal").then(
    (mod) => mod.EditCycleModal,
  )
const EditCycleModal = dynamic(loadEditCycleModal, { ssr: false })

interface DisciplineOption {
  id: string
  name: string
  area: string | null
}

/**
 * Fase F (performance): dados já carregados no servidor pela página
 * (`app/(protected)/ciclos/page.tsx`), em paralelo e na mesma renderização.
 * Antes, a tela montava vazia com "Carregando seus ciclos de estudo..." e só
 * então disparava 3 Server Actions — que o Next.js executa em fila, uma por
 * vez, cada uma repetindo a autenticação.
 */
export interface StudyCyclesInitialData {
  cycles: CycleOverview[]
  activeCycle: CycleOverview | null
  disciplines: DisciplineOption[]
  reconcileErrors: string[]
  error?: string | null
}

function notifyReconcileErrors(reconcileErrors: string[]) {
  if (reconcileErrors.length === 0) return
  const hasMigrationError = reconcileErrors.some(e =>
    e.includes("COLUNAS V2") || e.includes("does not exist")
  )
  if (hasMigrationError) {
    toast.error("Erro ao sincronizar estudos com o ciclo. Execute a migration V2 no painel do Supabase.", {
      duration: 10000,
    })
  } else {
    toast.warning(`Sincronização do ciclo com erros: ${reconcileErrors[0]}`, {
      duration: 8000,
    })
  }
}

export function StudyCyclesView({ initialData }: { initialData?: StudyCyclesInitialData | undefined }) {
  const [cycles, setCycles] = useState<CycleOverview[]>(initialData?.cycles ?? [])
  const [activeCycle, setActiveCycle] = useState<CycleOverview | null>(initialData?.activeCycle ?? null)
  const [selectedCycleId, setSelectedCycleId] = useState<string | null>(null)
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
  const [createModalMounted, setCreateModalMounted] = useState(false)
  const openCreateModal = () => {
    setCreateModalMounted(true)
    setIsCreateModalOpen(true)
  }
  const [editingOverview, setEditingOverview] = useState<CycleOverview | null>(null)
  const [editModalMounted, setEditModalMounted] = useState(false)
  const [availableDisciplines, setAvailableDisciplines] = useState<DisciplineOption[]>(
    initialData?.disciplines ?? [],
  )
  const [loadError, setLoadError] = useState<string | null>(initialData?.error ?? null)
  const [isLoading, setIsLoading] = useState(!initialData)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null)
  // A4 frente 3: lista com janela — mostra os primeiros e expande sob
  // demanda, com o total sempre visível no cabeçalho da seção.
  const [visibleCycleCount, setVisibleCycleCount] = useState(9)

  // Fase F.2: quando a página é re-renderizada no servidor (ex.: um estudo
  // salvo nesta aba — a Server Action revalida /ciclos e devolve a página
  // nova), os dados novos chegam aqui como um NOVO `initialData`. Antes eles
  // eram ignorados depois da montagem e a lista ficava com os números antigos.
  // Padrão "valor da renderização anterior" do React (sem efeito).
  const [seenInitialData, setSeenInitialData] = useState(initialData)
  if (initialData && initialData !== seenInitialData) {
    setSeenInitialData(initialData)
    setCycles(initialData.cycles)
    setActiveCycle(initialData.activeCycle)
    setAvailableDisciplines(initialData.disciplines)
    setLoadError(initialData.error ?? null)
  }

  // `withDisciplines`: a lista de disciplinas só muda ao criar/editar um ciclo
  // (que pode cadastrar disciplinas novas). Ativar, pausar, excluir ou pular
  // etapa não a altera — nesses casos ela não é buscada de novo.
  const loadData = useCallback(async (options?: { withDisciplines?: boolean }) => {
    try {
      // Fase F.1: o ciclo ativo sai da própria lista (mesmo critério e mesmos
      // dados de getActiveCycleAction) — uma Server Action a menos na fila e
      // as sessões do ciclo ativo não são lidas duas vezes.
      const [cyclesResult, disciplinesResult] = await Promise.all([
        getCyclesAction(),
        options?.withDisciplines ? getDisciplinesForAutocomplete() : Promise.resolve(null),
      ])
      if (cyclesResult.error) {
        // Erro ≠ lista vazia: não mostra "Nenhum ciclo cadastrado".
        setLoadError(cyclesResult.error)
        toast.error(cyclesResult.error || "Erro ao carregar ciclos de estudo.")
        notifyReconcileErrors(cyclesResult.reconcileErrors)
        return
      }
      setLoadError(null)
      setCycles(cyclesResult.data)
      setActiveCycle(pickActiveCycleOverview(cyclesResult.data))
      if (disciplinesResult) {
        if (disciplinesResult.error) {
          toast.error(disciplinesResult.error || "Erro ao carregar disciplinas.")
        } else {
          setAvailableDisciplines(disciplinesResult.allDisciplines || [])
        }
      }
      notifyReconcileErrors(cyclesResult.reconcileErrors)
    } catch (err) {
      console.error("[StudyCyclesView] Erro ao carregar ciclos:", err)
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar ciclos de estudo.")
      toast.error("Erro ao carregar ciclos de estudo.")
    } finally {
      setIsLoading(false)
      setIsRefreshing(false)
    }
  }, [])

  const reloadWithDisciplines = useCallback(() => loadData({ withDisciplines: true }), [loadData])

  const refreshCycles = useCallback(() => loadData(), [loadData])

  // initialData vale só para a montagem (vem do servidor); mudanças de
  // referência depois disso não devem disparar nova carga.
  const initialDataRef = useRef(initialData)
  useEffect(() => {
    const serverData = initialDataRef.current
    if (serverData) {
      // Os avisos de sincronização que vieram do servidor continuam aparecendo.
      notifyReconcileErrors(serverData.reconcileErrors)
      return
    }
    loadData({ withDisciplines: true })
  }, [loadData])

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true)
    loadData({ withDisciplines: true })
  }, [loadData])

  const handleActivate = useCallback(
    async (id: string) => {
      const result = await activateCycleAction(id)
      if (result.success) {
        toast.success("Ciclo de estudos ativado com sucesso!")
        loadData()
      } else {
        toast.error(result.error || "Erro ao ativar ciclo.")
      }
    },
    [loadData]
  )

  const handlePause = useCallback(
    async (id: string) => {
      const result = await pauseCycleAction(id)
      if (result.success) {
        toast.success("Ciclo pausado.")
        loadData()
      } else {
        toast.error(result.error || "Erro ao pausar ciclo.")
      }
    },
    [loadData]
  )

  const handleDelete = useCallback(
    async (id: string) => {
      const result = await deleteCycleAction(id)
      if (result.success) {
        toast.success("Ciclo excluído.")
        if (selectedCycleId === id) setSelectedCycleId(null)
        loadData()
      } else {
        toast.error(result.error || "Erro ao excluir ciclo.")
      }
      setDeleteConfirmId(null)
    },
    [selectedCycleId, loadData]
  )

  const selectedCycleOverview = cycles.find((c) => c.cycle.id === selectedCycleId) || null

  if (isLoading) {
    return (
      <div className="flex flex-col min-h-full">
        <PageHeader
          icon={CircleDot}
          title="Ciclos de estudo"
          description="Suas matérias em uma sequência contínua, sem dias fixos"
        />
        <div role="status" aria-label="Carregando seus ciclos de estudo" className="page-container space-y-5 py-5">
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <div className="h-3 w-32 rounded bg-muted animate-skeleton" />
            <div className="h-5 w-64 max-w-full rounded bg-muted animate-skeleton" />
            <div className="grid grid-cols-2 gap-4 border-y border-border py-3 lg:grid-cols-5">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="space-y-2">
                  <div className="h-3 w-16 rounded bg-muted animate-skeleton" />
                  <div className="h-5 w-12 rounded bg-muted animate-skeleton" />
                </div>
              ))}
            </div>
            <div className="h-1 w-full rounded-full bg-muted animate-skeleton" />
          </div>
          {/* Cabeçalho da lista espelhado: sem ele a grade saltava ao carregar. */}
          <div aria-hidden className="space-y-2.5">
            <div className="flex items-end justify-between">
              <div className="h-5 w-36 rounded bg-muted animate-skeleton" />
              <div className="h-3 w-16 rounded bg-muted animate-skeleton" />
            </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="space-y-2.5 rounded-lg border border-border bg-card p-4">
                <div className="h-4 w-40 max-w-full rounded bg-muted animate-skeleton" />
                <div className="h-3 w-56 max-w-full rounded bg-muted animate-skeleton" />
                <div className="h-1 w-full rounded-full bg-muted animate-skeleton" />
                <div className="h-8 w-24 rounded-lg bg-muted animate-skeleton" />
              </div>
            ))}
          </div>
          </div>
          <p className="sr-only">Carregando seus ciclos de estudo…</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col min-h-full bg-background">
      <PageHeader
        icon={CircleDot}
        title="Ciclos de estudo"
        description="Suas matérias em uma sequência contínua, sem dias fixos"
        actions={
          <>
            <Button
              variant="outline"
              size="icon-sm"
              onClick={handleRefresh}
              disabled={isRefreshing}
              title="Atualizar ciclos"
              aria-label="Atualizar ciclos"
            >
              <RefreshCcw aria-hidden className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")} />
            </Button>
            <Button
              size="sm"
              onClick={openCreateModal}
              onMouseEnter={() => void loadCreateCycleModal()}
              onFocus={() => void loadCreateCycleModal()}
              onTouchStart={() => void loadCreateCycleModal()}
            >
              <Plus aria-hidden className="h-4 w-4" />
              Criar ciclo
            </Button>
          </>
        }
      />

      <div className="flex-1 page-container py-5 space-y-5">
        {loadError && (
          <Card className="border-destructive/40">
            <div role="alert" className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">Erro ao carregar ciclos de estudo</p>
                <p className="text-xs text-muted-foreground mt-0.5 break-words">{loadError}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="shrink-0"
              >
                <RefreshCcw aria-hidden className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")} />
                Tentar novamente
              </Button>
            </div>
          </Card>
        )}
        {/* VISUALIZAÇÃO: MODO DETALHE DE CICLO SELECIONADO OU MODO GERAL */}
        {selectedCycleId && selectedCycleOverview ? (
          <div className="space-y-5 animate-in fade-in duration-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedCycleId(null)}
                className="gap-1 -ml-2 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Voltar para todos os ciclos
              </Button>

              {selectedCycleOverview.cycle.status !== "ACTIVE" && (
                <Button
                  size="sm"
                  onClick={() => handleActivate(selectedCycleOverview.cycle.id)}
                >
                  Ativar como ciclo principal
                </Button>
              )}
            </div>

            <ActiveCyclePanel
              overview={selectedCycleOverview}
              onRefresh={refreshCycles}
              onSelectAnotherCycle={() => setSelectedCycleId(null)}
              onEditCycle={() => setEditingOverview(selectedCycleOverview)}
            />
          </div>
        ) : (
          <div className="space-y-5">
            {/* 1. DESTAQUE DO CICLO ATIVO */}
            {activeCycle && (
              <div>
                <ActiveCyclePanel
                  overview={activeCycle}
                  onRefresh={refreshCycles}
                  onEditCycle={() => setEditingOverview(activeCycle)}
                />
              </div>
            )}

            {/* 2. LISTA DE TODOS OS CICLOS */}
            <div className="space-y-2.5">
              <div className="flex items-end justify-between">
                <h3 className="type-h3 text-foreground">
                  {activeCycle ? "Todos os ciclos" : "Meus ciclos de estudo"}
                </h3>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {cycles.length} {cycles.length === 1 ? "ciclo" : "ciclos"}
                </span>
              </div>

              {!loadError && cycles.length === 0 && (
                <Card className="border-dashed">
                  <EmptyState
                    compact
                    icon={Layers}
                    title="Nenhum ciclo cadastrado"
                    description="Crie um ciclo para organizar suas matérias em uma sequência rotativa, sem prender disciplinas a dias fixos."
                    action={
                      <Button
                        onClick={openCreateModal}
                        onMouseEnter={() => void loadCreateCycleModal()}
                        onFocus={() => void loadCreateCycleModal()}
                        onTouchStart={() => void loadCreateCycleModal()}
                        size="sm"
                      >
                        <Plus className="h-4 w-4" />
                        Criar primeiro ciclo
                      </Button>
                    }
                  />
                </Card>
              )}
              {cycles.length > 0 && (
                <>
                {/* A4 frente 3: 1 ciclo atravessa a grade e 2 dividem a
                    largura — sem célula órfã vazia ao lado. */}
                <div
                  className={cn(
                    "grid gap-3",
                    cycles.length === 2 && "sm:grid-cols-2",
                    cycles.length > 2 && "sm:grid-cols-2 lg:grid-cols-3",
                  )}
                  onMouseEnter={() => void loadEditCycleModal()}
                  onTouchStart={() => void loadEditCycleModal()}
                >
                  {cycles.slice(0, visibleCycleCount).map((overview) => (
                    <CycleCard
                      key={overview.cycle.id}
                      overview={overview}
                      onActivate={handleActivate}
                      onPause={handlePause}
                      onDelete={(id) => setDeleteConfirmId(id)}
                      onSelect={(id) => setSelectedCycleId(id)}
                      onEdit={(ov) => {
                        setEditModalMounted(true)
                        setEditingOverview(ov)
                      }}
                    />
                  ))}
                </div>
                {cycles.length > visibleCycleCount && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      Mostrando {Math.min(visibleCycleCount, cycles.length)} de {cycles.length}{" "}
                      {cycles.length === 1 ? "ciclo" : "ciclos"}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setVisibleCycleCount((count) => count + 9)}
                    >
                      Mostrar mais ciclos
                    </Button>
                  </div>
                )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MODAL DE CRIAÇÃO */}
      {(isCreateModalOpen || createModalMounted) && (
        <CreateCycleModal
          open={isCreateModalOpen}
          onOpenChange={setIsCreateModalOpen}
          availableDisciplines={availableDisciplines}
          onComplete={reloadWithDisciplines}
        />
      )}

      {/* MODAL DE EDIÇÃO */}
      {(Boolean(editingOverview) || editModalMounted) && (
        <EditCycleModal
          open={Boolean(editingOverview)}
          onOpenChange={(open) => {
            if (!open) setEditingOverview(null)
          }}
          overview={editingOverview}
          availableDisciplines={availableDisciplines}
          onComplete={reloadWithDisciplines}
        />
      )}

      {/* DIÁLOGO DE CONFIRMAÇÃO DE EXCLUSÃO */}
      <Dialog
        open={Boolean(deleteConfirmId)}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirmId(null)
        }}
      >
        <DialogContent className="p-4 sm:p-6 max-w-sm">
          <DialogHeader>
            <DialogTitle>Excluir ciclo de estudos?</DialogTitle>
            <DialogDescription>
              Esta ação removerá a fila de matérias deste ciclo. O histórico de sessões já estudadas
              permanecerá preservado no seu relatório geral de horas e estatísticas.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" size="sm" onClick={() => setDeleteConfirmId(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => deleteConfirmId && handleDelete(deleteConfirmId)}
              className="font-semibold text-xs"
            >
              Excluir ciclo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
