"use client"

import { useEffect, useRef, useState } from "react"

import { toast } from "sonner"

import {
  resetDashboardLayoutAction,
  saveDashboardLayoutAction,
  saveDashboardWidgetChangesAction,
} from "@/application/dashboard/dashboard-layout.action"
import { SectionHeader } from "@/components/ui/section-header"
import { shouldShowDailyGoalCard } from "@/domain/dashboard/daily-goal"
import { type DashboardSnapshot, type WidgetConfigItem } from "@/domain/dashboard/dashboard.types"
import {
  applyWidgetLayoutChanges,
  dashboardLayoutVersion,
  rollbackWidgetLayoutChanges,
  type WidgetLayoutChange,
} from "@/domain/dashboard/dashboard-widget-layout"

import { DailyGoalCard } from "./daily-goal-card"
import { DashboardCustomizationModal } from "./dashboard-customization-modal"
import { DashboardDndContext } from "./dashboard-dnd-context"
import { WIDGET_REGISTRY } from "./dashboard-widget-catalog"
import { SortableWidget } from "./sortable-widget"

export interface DashboardWidgetsGridProps {
  snapshot: DashboardSnapshot
  initialLayout: WidgetConfigItem[]
}

// Widgets-âncora: representam "o que preciso fazer agora" e ficam fixos em uma
// área de destaque acima da grade, fora do fluxo de arrastar-e-soltar. Continuam
// respeitando visibilidade (hide/show) e persistência do layout do usuário —
// apenas não participam da reordenação/redimensionamento da grade abaixo.
const HERO_WIDGET_IDS = new Set(["ciclo_estudo", "estudos_hoje"])

/**
 * Fase F.3 (performance) — extraído de `DashboardLayout` para poder ficar
 * atrás de um `<Suspense>` (ver `dashboard-widgets-section.tsx`) sem atrasar o
 * cabeçalho. `DashboardLayout` continua cuidando só do cabeçalho e dos modais
 * que não dependem dos 4 loaders de widgets (registrar estudo, metas, exame).
 * O modal de personalização de layout e o estado `layout`/`isCustomizationOpen`
 * vieram para aqui, porque pertencem à grade, não ao cabeçalho.
 *
 * `onOpenGoalsModal` deixou de ser uma função passada por prop a partir de
 * `DashboardLayout` (que agora está fora desta árvore, do outro lado do
 * Suspense) e passou a disparar o evento global `open-dashboard-goals-modal`,
 * no mesmo padrão já usado por `header.tsx` para abrir a personalização
 * (`open-dashboard-customization`). `DashboardLayout` escuta esse evento e
 * abre o `WeeklyGoalsModal`, exatamente como antes.
 */
export function DashboardWidgetsGrid({ snapshot, initialLayout }: DashboardWidgetsGridProps) {
  const [layout, setLayout] = useState<WidgetConfigItem[]>(() => {
    // Fase F (performance): o layout salvo no servidor tem prioridade (o
    // efeito abaixo já o aplicava logo após montar). Começar direto com ele
    // evita um segundo render logo após a hidratação — e a divergência entre
    // o HTML do servidor e o primeiro render do cliente. O localStorage
    // continua como fallback quando o servidor não tem layout.
    if (initialLayout && initialLayout.length > 0) return initialLayout
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("mentor_dashboard_layout")
        if (saved) return JSON.parse(saved) as WidgetConfigItem[]
      } catch { /* localStorage indisponível (modo privado/cota cheia): segue sem o cache local */ }
    }
    return initialLayout
  })
  const [isCustomizationOpen, setIsCustomizationOpen] = useState(false)
  // Fase 2C (item 5): initialLayout vazio = leitura do servidor falhou
  // (a action não devolve mais o padrão fingindo sucesso). O cache local
  // só EXIBE o layout real; editar fica bloqueado até recarregar, para a
  // tela sem versão confirmada não sobrescrever o layout gravado.
  const layoutLoadFailed = !initialLayout || initialLayout.length === 0
  // Versão do layout que a tela exibiu; avança só com gravação nossa.
  const layoutVersionRef = useRef<string | undefined>(
    layoutLoadFailed ? undefined : dashboardLayoutVersion(initialLayout),
  )

  // Fase 4C: layout novo vindo do servidor (router.refresh) é adotado
  // durante o render (padrão "valor anterior" do React), sem setState em
  // efeito. O efeito abaixo só sincroniza o sistema externo
  // (localStorage), que é o papel legítimo de um efeito.
  const [seenInitialLayout, setSeenInitialLayout] = useState(initialLayout)
  if (seenInitialLayout !== initialLayout) {
    setSeenInitialLayout(initialLayout)
    if (initialLayout && initialLayout.length > 0) {
      setLayout(initialLayout)
    }
  }

  useEffect(() => {
    if (initialLayout && initialLayout.length > 0) {
      try {
        localStorage.setItem("mentor_dashboard_layout", JSON.stringify(initialLayout))
      } catch { /* localStorage indisponível (modo privado/cota cheia): segue sem o cache local */ }
    }
  }, [initialLayout])

  useEffect(() => {
    const handleOpenCustomization = () => setIsCustomizationOpen(true)
    window.addEventListener("open-dashboard-customization", handleOpenCustomization)
    return () => {
      window.removeEventListener("open-dashboard-customization", handleOpenCustomization)
    }
  }, [])

  // A grade arrastável agora só contém os widgets que não são âncora ("Hoje").
  // Ao reordenar, reconstruímos o layout completo preservando a posição dos
  // widgets-âncora e de quaisquer itens ocultos, para não perdê-los.
  const handleReorder = async (newGridOrder: WidgetConfigItem[]) => {
    if (layoutLoadFailed) {
      toast.error("Não foi possível carregar sua personalização. Recarregue a página para editar.")
      return
    }
    const heroIds = new Set(heroWidgets.map((w) => w.widget_id))
    const gridIds = new Set(newGridOrder.map((w) => w.widget_id))
    const rest = layout.filter((w) => !heroIds.has(w.widget_id) && !gridIds.has(w.widget_id))
    const merged = [...heroWidgets, ...newGridOrder, ...rest].map((item, index) => ({
      ...item,
      position_order: index + 1,
    }))

    // G1.10 (G-49): snapshot para rollback — sem ele, uma falha de
    // persistência deixava a UI (e o reload, via localStorage) fingindo
    // ordem salva.
    const previous = layout
    const persistLocal = (value: WidgetConfigItem[]) => {
      try {
        localStorage.setItem("mentor_dashboard_layout", JSON.stringify(value))
      } catch { /* localStorage indisponível (modo privado/cota cheia): segue sem o cache local */ }
    }
    setLayout(merged)
    persistLocal(merged)
    const result = await saveDashboardLayoutAction(merged, layoutVersionRef.current)
    if (result.success) {
      layoutVersionRef.current = result.version ?? dashboardLayoutVersion(merged)
    } else {
      setLayout(previous)
      persistLocal(previous)
      toast.error(result.error || "Erro ao salvar ordem dos widgets.")
    }
  }

  const handleSaveLayout = async (changes: WidgetLayoutChange[]) => {
    // Redimensionar/ocultar só muda o widget alvo: as mudanças do modal são
    // aplicadas sobre o layout ATUAL (não substituem a tela pelo retrato do
    // modal) e só elas são persistidas. Antes o layout inteiro do retrato
    // era regravado em lote e vizinho M voltava para P sem o usuário pedir.
    if (layoutLoadFailed) {
      toast.error("Não foi possível carregar sua personalização. Recarregue a página para editar.")
      return
    }
    if (changes.length === 0) {
      toast.success("Home personalizada com sucesso!")
      return
    }
    const previous = layout
    const persistLocal = (value: WidgetConfigItem[]) => {
      try {
        localStorage.setItem("mentor_dashboard_layout", JSON.stringify(value))
      } catch { /* localStorage indisponível (modo privado/cota cheia): segue sem o cache local */ }
    }
    const merged = applyWidgetLayoutChanges(layout, changes)
    setLayout(merged)
    persistLocal(merged)
    const result = await saveDashboardWidgetChangesAction(changes)
    if (result.success) {
      layoutVersionRef.current = result.version ?? dashboardLayoutVersion(merged)
      toast.success("Home personalizada com sucesso!")
    } else {
      // Rollback só dos widgets alterados, sobre o layout corrente: vizinho
      // mexido enquanto salvava (ex.: reordenar) não é desfeito junto.
      setLayout((current) => {
        const rolled = rollbackWidgetLayoutChanges(current, previous, changes)
        persistLocal(rolled)
        return rolled
      })
      toast.error(result.error || "Erro ao salvar personalização.")
    }
  }

  const handleRestoreDefault = async () => {
    const result = await resetDashboardLayoutAction()
    if (result.success && result.data) {
      setLayout(result.data)
      layoutVersionRef.current = dashboardLayoutVersion(result.data)
      try {
        localStorage.removeItem("mentor_dashboard_layout")
      } catch { /* localStorage indisponível (modo privado/cota cheia): segue sem o cache local */ }
      toast.success("Layout restaurado para o padrão.")
    } else {
      // Reset que não confirmou os dois destinos não finge padrão na tela.
      toast.error(result.error || "Erro ao restaurar o layout.")
    }
  }

  // Obter apenas widgets visíveis na grade
  const hasActivePlan = snapshot?.cycleBlocks && snapshot.cycleBlocks.length > 0
  const visibleWidgets = layout
    .filter((item) => item.visible && item.widget_id !== "mensagem_dia" && !(item.widget_id === "estudos_hoje" && !hasActivePlan))
    .sort((a, b) => a.position_order - b.position_order)

  // Widgets-âncora ("Hoje") ficam fora da grade arrastável, em destaque editorial.
  // Continuam respeitando visibilidade e ordem entre si — apenas não são
  // reordenados/redimensionados junto com o restante da grade.
  const heroWidgets = visibleWidgets.filter((item) => HERO_WIDGET_IDS.has(item.widget_id))
  // Meta do dia só com ciclo/plano vigente (ou leitura do plano falhando):
  // sem isso o cartão nem aparece, e a seção não fica só com o título.
  const showDailyGoal = shouldShowDailyGoalCard({
    hasPlan:
      (snapshot?.cycleBlocks?.length ?? 0) > 0 ||
      (snapshot?.todayPlanItems?.length ?? 0) > 0 ||
      (snapshot?.planScope !== null && snapshot?.planScope !== undefined),
    planDataUnavailable: Boolean(
      snapshot?.dataIssues?.cycle || snapshot?.dataIssues?.todayPlan,
    ),
  })
  const gridWidgets = visibleWidgets.filter((item) => !HERO_WIDGET_IDS.has(item.widget_id))

  const buildCycleBlocks = () =>
    snapshot?.cycleBlocks?.map((b) => ({
      id: b.id,
      disciplineName: b.disciplineName,
      disciplineId: b.disciplineId,
      durationMinutes: b.durationMinutes,
      studiedMinutes: b.studiedMinutes ?? 0,
      color: b.color || "#2563EB",
      completed: b.status === "CONCLUIDO",
    })) || []

  const openGoalsModal = () => window.dispatchEvent(new CustomEvent("open-dashboard-goals-modal"))

  return (
    // Fase 2 estética (frente A): wrapper único entre as seções (antes o
    // fragmento deixava "Foco de hoje" colado em "Visão geral", só com
    // pt-1). Home compacta (22/12/2026): space-y-3.5 (antes space-y-5) e
    // título de seção 14px só na home (leading 16px na segunda passada,
    // 24/12/2026). O skeleton espelha o wrapper. O gap interno da grade
    // (gap-2.5) mora em DASHBOARD_GRID_CLASS (domain/dashboard-grid.ts),
    // fora desta frente — mexer nele pede skeleton + loading juntos.
    <div className="space-y-3.5">
      {/* Área de destaque: foco de hoje (fora da grade arrastável) */}
      {/* Meta do dia no Foco só quando há ciclo/plano vigente para
          distribuir (qualquer usuário/concurso); sem ciclo/plano o
          cartão nem aparece. */}
      {(showDailyGoal || heroWidgets.length > 0) && (
        <section aria-labelledby="foco-de-hoje" className="space-y-1.5">
          {/* Segunda passada (24/12/2026, frente A): título 14px/16px
              (antes leading 18px) — o skeleton h-4 espelha os 16px. */}
          <SectionHeader id="foco-de-hoje" title="Foco de hoje" className="[&_h2]:text-sm [&_h2]:leading-4" />
          {showDailyGoal && <DailyGoalCard snapshot={snapshot} />}
          {heroWidgets.map((item) => {
            const widgetInfo = WIDGET_REGISTRY[item.widget_id]
            if (!widgetInfo) return null
            const WidgetComponent = widgetInfo.component
            return (
              <div
                key={item.widget_id}
                className="rounded-lg border border-border bg-card overflow-hidden"
              >
                <WidgetComponent
                  snapshot={snapshot}
                  colSpan={item.col_span}
                  cycleBlocks={buildCycleBlocks()}
                  onOpenGoalsModal={openGoalsModal}
                />
              </div>
            )
          })}
        </section>
      )}

      {/* Grade personalizável (arrastar-e-soltar, redimensionar, ocultar).
          Segunda passada (24/12/2026, frente A): sem widget visível na
          grade, a seção inteira sai do DOM — antes ela renderizava vazia
          e o space-y-3.5 do wrapper cobrava 14px por nada. Título no
          mesmo 14px/16px do "Foco de hoje". Ordem do DOM, P/M/G e layout
          salvo não mudam: é o mesmo map sobre gridWidgets. */}
      {gridWidgets.length > 0 && (
        <section aria-label="Visão geral" className="space-y-1.5">
          <SectionHeader title="Visão geral" className="[&_h2]:text-sm [&_h2]:leading-4" />
          <DashboardDndContext items={gridWidgets} onReorder={handleReorder}>
            {gridWidgets.map((item) => {
              const widgetInfo = WIDGET_REGISTRY[item.widget_id]
              if (!widgetInfo) return null

              const WidgetComponent = widgetInfo.component

              return (
                <SortableWidget key={item.widget_id} id={item.widget_id} colSpan={item.col_span}>
                  <WidgetComponent
                    snapshot={snapshot}
                    colSpan={item.col_span}
                    cycleBlocks={buildCycleBlocks()}
                    onOpenGoalsModal={openGoalsModal}
                  />
                </SortableWidget>
              )
            })}
          </DashboardDndContext>
        </section>
      )}

      <DashboardCustomizationModal
        isOpen={isCustomizationOpen}
        onClose={() => setIsCustomizationOpen(false)}
        layout={layout}
        onSave={handleSaveLayout}
        onRestoreDefault={handleRestoreDefault}
      />
    </div>
  )
}
