"use client"

import React, { useSyncExternalStore } from "react"
import type { DragEndEvent } from "@dnd-kit/core"
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable"
import { DASHBOARD_GRID_CLASS } from "@/domain/dashboard/dashboard-grid"
import { type WidgetConfigItem } from "@/domain/dashboard/dashboard.types"

interface DashboardDndContextProps {
  items: WidgetConfigItem[]
  onReorder: (newItems: WidgetConfigItem[]) => void
  children: React.ReactNode
}

/**
 * Grade do dashboard com largura real (22/12/2026).
 *
 * Substitui a distribuição round-robin em colunas flex independentes, em que
 * a leitura visual era 1,2,3 mas tabulação/leitor de tela percorria
 * 1,4,7,2,5,8 e o tamanho P/M/G não mudava a largura do widget.
 *
 * Agora é um CSS grid único (1 coluna até lg, 2 em lg, 3 em xl) e os
 * filhos são renderizados na ordem de `items` — ordem do DOM = ordem
 * visual = ordem de tabulação. O col-span real de cada widget vem de
 * `widgetSpanClass` no próprio SortableWidget (ver dashboard-grid.ts).
 *
 * A responsividade é só CSS: sem matchMedia, sem estrutura adaptativa de
 * SSR e sem salto na hidratação — o HTML do servidor já é a grade final em
 * qualquer largura. O DnD usa rectSortingStrategy, a estratégia do
 * dnd-kit para grade (a vertical pressupunha colunas/lista).
 */
export function DashboardDndContext({ items, onReorder, children }: DashboardDndContextProps) {
  const isMounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over) return

    if (active.id !== over.id) {
      const oldIndex = items.findIndex((i) => i.widget_id === active.id)
      const newIndex = items.findIndex((i) => i.widget_id === over.id)

      if (oldIndex !== -1 && newIndex !== -1) {
        const newItems = [...items]
        const movedItem = newItems.splice(oldIndex, 1)[0]
        if (movedItem) {
          newItems.splice(newIndex, 0, movedItem)

          // Update position_order
          const updatedItems = newItems.map((item, index) => ({
            ...item,
            position_order: index + 1,
          }))

          onReorder(updatedItems)
        }
      }
    }
  }

  const content = (
    <SortableContext items={items.map((i) => i.widget_id)} strategy={rectSortingStrategy}>
      <div className={DASHBOARD_GRID_CLASS} data-dashboard-grid="">
        {children}
      </div>
    </SortableContext>
  )

  if (!isMounted) {
    return content
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      {content}
    </DndContext>
  )
}
