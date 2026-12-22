"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { type WidgetConfigItem } from "@/domain/dashboard/dashboard.types"
import {
  diffWidgetLayoutChanges,
  resizeWidgetLayout,
  setWidgetVisibility,
  type WidgetLayoutChange,
} from "@/domain/dashboard/dashboard-widget-layout"
import { WIDGET_REGISTRY } from "./dashboard-widget-catalog"

interface DashboardCustomizationModalProps {
  isOpen: boolean
  onClose: () => void
  layout: WidgetConfigItem[]
  // Só o que o usuário alterou neste modal (diff contra a base de abertura),
  // nunca o layout inteiro: salvar o retrato completo regravava vizinhos
  // que já divergiam na tela/servidor (M voltava para P sem pedir).
  onSave: (changes: WidgetLayoutChange[]) => void
  onRestoreDefault: () => void
}

export function DashboardCustomizationModal({
  isOpen,
  onClose,
  layout,
  onSave,
  onRestoreDefault,
}: DashboardCustomizationModalProps) {
  const [editedLayout, setEditedLayout] = useState<WidgetConfigItem[]>(layout)
  // Base de abertura do modal: o diff contra ela é o que o usuário alterou.
  // Vizinho que já divergia da tela ao abrir não entra no diff e, portanto,
  // não é regravado ao salvar um redimensionamento.
  const [baselineLayout, setBaselineLayout] = useState<WidgetConfigItem[]>(layout)

  const [prevOpen, setPrevOpen] = useState(isOpen)
  const [prevLayout, setPrevLayout] = useState(layout)
  if (isOpen !== prevOpen || layout !== prevLayout) {
    setPrevOpen(isOpen)
    setPrevLayout(layout)
    if (isOpen) {
      setEditedLayout(layout)
      setBaselineLayout(layout)
    }
  }

  const handleToggleVisibility = (widgetId: string, visible: boolean) => {
    setEditedLayout((prev) => setWidgetVisibility(prev, widgetId, visible))
  }

  const handleColSpanChange = (widgetId: string, colSpan: 1 | 2 | 3) => {
    setEditedLayout((prev) => resizeWidgetLayout(prev, widgetId, colSpan))
  }

  const handleSave = () => {
    onSave(diffWidgetLayoutChanges(baselineLayout, editedLayout))
    onClose()
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl flex flex-col p-0">
        <DialogHeader className="p-6 pb-0">
          <DialogTitle>Personalizar Home</DialogTitle>
          <DialogDescription>
            Ative ou desative widgets e ajuste o tamanho de cada um para moldar a página de acordo com a sua preferência.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 my-4">
          {[...editedLayout]
            .sort((a, b) => (WIDGET_REGISTRY[a.widget_id]?.name || "").localeCompare(WIDGET_REGISTRY[b.widget_id]?.name || ""))
            .map((item) => {
              const widgetInfo = WIDGET_REGISTRY[item.widget_id]
              if (!widgetInfo) return null

              return (
                <div key={item.widget_id} className="flex flex-col gap-3 p-3 border rounded-lg bg-muted/10 mb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex-1 min-w-0">
                    <h4 className="font-semibold text-sm text-foreground">{widgetInfo.name}</h4>
                    <p className="text-xs text-muted-foreground">{widgetInfo.description}</p>
                  </div>
                  
                  <div className="flex items-center justify-between gap-4 sm:justify-start">
                    {/* Size Selector — Fase 1 estética (frente A): P/M/G visível
                        também no celular (antes hidden abaixo de sm). */}
                    <div className="flex items-center gap-1 bg-muted p-1 rounded-lg">
                      <button
                        onClick={() => handleColSpanChange(item.widget_id, 1)}
                        className={`font-semibold px-2 py-1 text-xs rounded-md transition-colors max-md:min-h-10 max-md:min-w-10 ${item.col_span === 1 ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        P
                      </button>
                      <button
                        onClick={() => handleColSpanChange(item.widget_id, 2)}
                        className={`font-semibold px-2 py-1 text-xs rounded-md transition-colors max-md:min-h-10 max-md:min-w-10 ${item.col_span === 2 ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        M
                      </button>
                      <button
                        onClick={() => handleColSpanChange(item.widget_id, 3)}
                        className={`font-semibold px-2 py-1 text-xs rounded-md transition-colors max-md:min-h-10 max-md:min-w-10 ${item.col_span === 3 ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        G
                      </button>
                    </div>

                      <label className="flex items-center justify-center max-md:h-10 max-md:w-10">
                        <input
                          type="checkbox"
                          checked={item.visible}
                          onChange={(e) => handleToggleVisibility(item.widget_id, e.target.checked)}
                          className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary max-md:h-5 max-md:w-5"
                        />
                      </label>
                  </div>
                </div>
              )
            })}
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-6 pt-4 border-t bg-background">
          <Button variant="ghost" onClick={() => { onRestoreDefault(); onClose() }} className="text-muted-foreground w-full sm:w-auto">
            Restaurar Padrão
          </Button>
          <div className="flex gap-2 w-full sm:w-auto">
            <Button variant="outline" onClick={onClose} className="w-full sm:w-auto">Cancelar</Button>
            <Button onClick={handleSave} className="w-full sm:w-auto">Salvar Alterações</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
