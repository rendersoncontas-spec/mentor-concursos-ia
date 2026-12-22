"use client"

import React from "react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripVertical } from "lucide-react"
import { widgetSpanClass } from "@/domain/dashboard/dashboard-grid"
import { cn } from "@/lib/utils"

interface SortableWidgetProps {
  id: string
  colSpan: 1 | 2 | 3
  children: React.ReactNode
}

export function SortableWidget({ id, colSpan, children }: SortableWidgetProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : "auto",
  }

  // Grade com largura real (22/12/2026): o colSpan vira col-span de
  // verdade na grade única (P=1, M=2, G=largura toda — mapeamento por
  // breakpoint em dashboard-grid.ts). h-full + stretch da grade alinham
  // o rodapé dos cartões da mesma linha; o conteúdo interno usa mt-auto
  // onde já existia.
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group relative flex h-full w-full min-w-0 flex-col rounded-lg border border-border bg-card transition-shadow",
        widgetSpanClass(colSpan),
        isDragging && "shadow-lg opacity-90 ring-1 ring-primary/40 z-50",
      )}
    >
      {/* Drag handle — G2.21: fica sobre a borda superior do card (metade no
          espaço entre cards). Antes, a 10px do canto, ele cobria parte dos botões
          do cabeçalho de 5 widgets ("Editar metas semanais", "Criar lembrete",
          "Ver Todas", "Próximo mês", "Ver Histórico") e roubava o clique. */}
      {/* Fase 1 estética (frente A): no toque a alça fica visível (sem hover)
          e a área de toque cresce para 40px via pseudo-elemento, sem o
          visual cobrir os botões do cabeçalho do card (G2.21). */}
      <div
        {...attributes}
        {...listeners}
        className="absolute -top-2.5 right-3 p-1 rounded-md bg-card text-muted-foreground/40 hover:text-foreground hover:bg-muted cursor-grab active:cursor-grabbing z-20 transition-all opacity-30 group-hover:opacity-100 focus-within:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:opacity-70 max-md:after:absolute max-md:after:-inset-[9px] max-md:after:content-['']"
        title="Arraste para reorganizar"
        aria-label="Arraste para reorganizar"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </div>

      <div className="flex w-full min-w-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  )
}
