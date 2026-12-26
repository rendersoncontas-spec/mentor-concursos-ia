"use client"

import { useCallback, useEffect, useState } from "react"
import { RefreshCw, Trash2 } from "lucide-react"
import { toast } from "sonner"

import {
  deleteCatalogEntryAction,
  listRecentCatalogEntriesAction,
  type CatalogModerationEntry,
} from "@/application/admin/catalog-moderation.actions"
import { Button } from "@/components/ui/button"

const KIND_LABEL: Record<CatalogModerationEntry["kind"], string> = {
  discipline: "Disciplina",
  topic: "Tópico",
  subtopic: "Subtópico",
}

/**
 * A3 — moderação mínima do catálogo global: linhas mais recentes com
 * remoção confirmada. Item em uso é recusado pelo servidor com o motivo
 * (nada de aluno é apagado por aqui). Layout compacto de propósito.
 */
export function CatalogModeration() {
  const [entries, setEntries] = useState<CatalogModerationEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  // Fase 4C: busca como cadeia de promessa — setState só nos callbacks
  // assíncronos (.then/.catch/.finally), nunca síncrono no efeito. O
  // efeito inicial já nasce com loading=true; o botão Atualizar usa
  // load(), que liga o loading no clique (evento, não efeito).
  const fetchEntries = useCallback(
    () =>
      listRecentCatalogEntriesAction(30)
        .then((res) => {
          if (res.success) setEntries(res.entries)
          else toast.error(res.error || "Erro ao listar o catálogo.")
        })
        .catch(() => {
          toast.error("Erro ao listar o catálogo.")
        })
        .finally(() => {
          setLoading(false)
        }),
    [],
  )

  const load = useCallback(() => {
    setLoading(true)
    return fetchEntries()
  }, [fetchEntries])

  useEffect(() => {
    void fetchEntries()
  }, [fetchEntries])

  const handleDelete = async (entry: CatalogModerationEntry) => {
    setDeleting(entry.id)
    try {
      const res = await deleteCatalogEntryAction(entry.kind, entry.id)
      if (res.success) {
        toast.success(`"${entry.name}" removido do catálogo.`)
        setEntries((prev) => prev.filter((e) => e.id !== entry.id))
      } else {
        toast.error(res.error || "Não foi possível remover.")
      }
    } catch {
      toast.error("Não foi possível remover.")
    } finally {
      setDeleting(null)
      setPendingDelete(null)
    }
  }

  let emptyMessage: string | null = null
  if (loading && entries.length === 0) emptyMessage = "Carregando catálogo…"
  else if (entries.length === 0) emptyMessage = "Nenhuma linha recente no catálogo."

  return (
    <section aria-label="Moderação do catálogo" className="bg-card rounded-lg border border-border">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b">
        <div>
          <h2 className="text-xs font-semibold text-foreground">Catálogo global — moderação</h2>
          <p className="text-[11px] text-muted-foreground">
            Linhas mais recentes. Item em uso não é excluído.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="h-7 px-2 text-[11px]">
          <RefreshCw aria-hidden className={`w-3.5 h-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>
      {emptyMessage ? (
        <p className="px-3 py-2 text-[11px] text-muted-foreground">{emptyMessage}</p>
      ) : (
        <ul className="divide-y divide-border">
          {entries.map((entry) => (
            <li key={`${entry.kind}-${entry.id}`} className="flex items-center gap-2 px-3 py-1.5 text-xs">
              <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {KIND_LABEL[entry.kind]}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">{entry.name}</span>
              <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">
                {entry.createdAt ? new Date(entry.createdAt).toLocaleDateString("pt-BR") : "—"}
                {entry.createdBy ? " · com autor" : " · sistema/legado"}
              </span>
              {pendingDelete === entry.id ? (
                <span className="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={deleting === entry.id}
                    onClick={() => void handleDelete(entry)}
                    className="h-6 px-2 text-[11px]"
                  >
                    Confirmar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={deleting === entry.id}
                    onClick={() => setPendingDelete(null)}
                    className="h-6 px-2 text-[11px]"
                  >
                    Cancelar
                  </Button>
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPendingDelete(entry.id)}
                  aria-label={`Remover ${entry.name} do catálogo`}
                  className="h-6 shrink-0 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <Trash2 aria-hidden className="w-3.5 h-3.5 mr-1" /> Remover
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
