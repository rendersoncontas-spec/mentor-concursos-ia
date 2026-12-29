"use client"

import { useEffect, useRef, useState } from "react"

import { ArrowUpDown, Check, ChevronDown, ChevronUp, Plus, SquarePen, Trash2, X } from "lucide-react"
import { toast } from "sonner"

import { updateDisciplineAppearanceAction } from "@/application/disciplines/discipline-actions"
import { saveDisciplineTopicsAction } from "@/application/edital/edital.action"
import { customEditalTopicsVersion } from "@/application/edital/edital-topics"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  DEFAULT_DISCIPLINE_COLOR,
  DISCIPLINE_COLOR_PALETTE,
  disciplineColorHex,
} from "@/domain/disciplines/discipline-colors"
import { canonicalDisciplineKey } from "@/domain/disciplines/discipline-naming"
import { RemoveDisciplineDialog } from "@/features/disciplines/components/remove-discipline-dialog"

const COLOR_OPTIONS = DISCIPLINE_COLOR_PALETTE.map((hex) => ({ value: hex, name: hex }))

export interface DisciplineTopicItem {
  id: string
  title: string
  badgeText?: string
}

export interface EditDisciplineModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  disciplineName: string
  disciplineColor?: string
  /** Id da disciplina GLOBAL (para persistir a cor no banco). */
  disciplineId?: string | null
  /**
   * A2: linha do vínculo exibido (alias quando só ele está no concurso),
   * para o rename escopado. Sem ela, usa `disciplineId`.
   */
  appearanceDisciplineId?: string | null
  /** A2: concurso do vínculo (null = sem concurso ativo/legado). */
  targetId?: string | null
  /** Nome do concurso, para o diálogo de exclusão. */
  targetName?: string | null
  /** Cor persistida no banco (null = Automática). */
  storedColorHex?: string | null
  badgeText?: string
  initialTopics?: DisciplineTopicItem[]
  /** Nomes exibidos das OUTRAS disciplinas (pré-checagem P2-10 de duplicada). */
  otherDisciplineNames?: string[]
  onSave?: (data: { name: string; color: string; topics: DisciplineTopicItem[] }) => void
  onRemove?: () => void
}

/** Títulos como são gravados (sem a numeração "1. " da tela). */
function sanitizeTopicList(
  list: DisciplineTopicItem[],
): Array<{ id?: string; title: string }> {
  return list
    .map((t) => {
      const id = t.id.trim()
      const title = t.title.replace(/^\d+\.\s*/, "").trim()
      return id ? { id, title } : { title }
    })
    .filter((t) => t.title.length > 0)
}

export function EditDisciplineModal({
  open,
  onOpenChange,
  disciplineName,
  disciplineColor: _disciplineColor,
  disciplineId,
  appearanceDisciplineId,
  targetId,
  targetName,
  storedColorHex = null,
  badgeText,
  initialTopics,
  otherDisciplineNames,
  onSave,
  onRemove,
}: EditDisciplineModalProps) {
  const [name, setName] = useState(disciplineName)
  const [colorHex, setColorHex] = useState<string | null>(storedColorHex)
  const [topics, setTopics] = useState<DisciplineTopicItem[]>(initialTopics || [])
  // Fase 2C (item 4): versão da lista como o modal a recebeu ao abrir
  // (escopo "titles": o modal não conhece nem regrava link). Se outra
  // aba mexeu nos tópicos enquanto o modal estava aberto, o servidor
  // recusa a lista velha em vez de sobrescrever a nova.
  const topicsVersionRef = useRef<string>(
    customEditalTopicsVersion(sanitizeTopicList(initialTopics || []), "titles"),
  )
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null)
  const [editingTopicText, setEditingTopicText] = useState("")
  const [newTopicText, setNewTopicText] = useState("")
  const [showAddTopicInput, setShowAddTopicInput] = useState(false)

  // G1.10: trava de reentrância — duplo clique não dispara dois saves.
  const [isSaving, setIsSaving] = useState(false)
  // A2: remover pede confirmação (diálogo), nunca é clique direto.
  const [isRemoveConfirmOpen, setIsRemoveConfirmOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      setName(disciplineName)
      setColorHex(storedColorHex)
      setTopics(initialTopics && initialTopics.length > 0 ? initialTopics : [])
      topicsVersionRef.current = customEditalTopicsVersion(
        sanitizeTopicList(initialTopics || []),
        "titles",
      )
    }, 0)
    return () => clearTimeout(timer)
  }, [disciplineName, storedColorHex, initialTopics, open])

  const handleSave = async () => {
    if (isSaving) return
    if (!name.trim()) {
      toast.error("Informe o nome da disciplina.")
      return
    }
    // P2-10: pré-checagem instantânea contra as outras disciplinas da
    // lista (servidor é a autoridade e recusa mesmo sem esta lista).
    const nameKey = canonicalDisciplineKey(name)
    if ((otherDisciplineNames ?? []).some((other) => canonicalDisciplineKey(other) === nameKey)) {
      toast.error("Já existe uma disciplina com esse nome neste concurso. Escolha outro nome.")
      return
    }
    const sanitizedTopics = sanitizeTopicList(topics)
    if (sanitizedTopics.some((t) => !t.title)) {
      toast.error("Remova os tópicos sem título antes de salvar.")
      return
    }
    setIsSaving(true)
    try {
      if (disciplineId) {
        // A2: rename/cor só no vínculo deste concurso (targetId informado
        // quando a tela conhece o escopo; senão o servidor usa o ativo).
        const res = await updateDisciplineAppearanceAction(
          appearanceDisciplineId ?? disciplineId,
          {
            name: name.trim(),
            colorHex,
            ...(targetId !== undefined ? { targetId } : {}),
          },
        )
        if (!res.success) {
          toast.error(res.error || "Erro ao salvar disciplina.")
          return
        }
        // P0-2: os tópicos do modal são a MESMA entidade exibida no Edital.
        // Só confirmamos sucesso depois que o servidor persistiu os dois.
        const topicsRes = await saveDisciplineTopicsAction(
          disciplineId,
          sanitizedTopics,
          topicsVersionRef.current,
        )
        if (!topicsRes.success) {
          toast.error(topicsRes.error || "Erro ao salvar os tópicos da disciplina.")
          return
        }
        topicsVersionRef.current = customEditalTopicsVersion(sanitizedTopics, "titles")
        // P2-10: fecha assim que o servidor confirma os dois saves, antes
        // do onSave do pai (que atualiza a lista e dispara router.refresh)
        // — era a espera percebida com o modal aberto após salvar.
        onOpenChange(false)
        if (onSave) {
          onSave({
            name: name.trim(),
            color: disciplineColorHex(disciplineId, colorHex),
            topics: sanitizedTopics.map((t, index) => ({
              id: t.id ?? `topic-${index + 1}`,
              title: t.title,
            })),
            // (o tipo garante id?: string; abaixo normalizamos para o modal)
          })
        } else {
          toast.success(`Disciplina "${name.trim()}" salva com sucesso!`)
        }
        return
      }
      onOpenChange(false)
      if (onSave) {
        onSave({ name: name.trim(), color: disciplineColorHex("", colorHex), topics })
      } else {
        toast.success(`Disciplina "${name}" salva com sucesso!`)
      }
    } catch {
      toast.error("Erro inesperado ao salvar a disciplina. Tente novamente.")
    } finally {
      setIsSaving(false)
    }
  }

  const handleRemoveDiscipline = () => {
    setIsRemoveConfirmOpen(true)
  }

  const confirmRemoveDiscipline = () => {
    setIsRemoveConfirmOpen(false)
    if (onRemove) {
      // Quem chamou executa e só mostra sucesso após o servidor confirmar.
      onRemove()
      onOpenChange(false)
    } else {
      // Sem executor, nada foi removido de verdade: não fingir sucesso.
      toast.error("Remoção indisponível nesta tela. Nada foi excluído.")
    }
  }

  const handleAddTopic = () => {
    if (!newTopicText.trim()) return
    const newTopic: DisciplineTopicItem = {
      id: `topic-${Date.now()}`,
      title: `${topics.length + 1}. ${newTopicText.trim()}`,
      ...(badgeText ? { badgeText } : {}),
    }
    setTopics([...topics, newTopic])
    setNewTopicText("")
    setShowAddTopicInput(false)
    // Nada de sucesso antes do servidor: o tópico ainda é local até "Salvar".
    toast.info("Tópico adicionado à lista. Clique em Salvar para confirmar.")
  }

  const handleMoveUp = (index: number) => {
    if (index === 0) return
    const updated = [...topics]
    const currentTopic = updated[index]
    const previousTopic = updated[index - 1]
    if (!currentTopic || !previousTopic) return
    updated[index - 1] = currentTopic
    updated[index] = previousTopic
    setTopics(updated)
  }

  const handleMoveDown = (index: number) => {
    if (index === topics.length - 1) return
    const updated = [...topics]
    const currentTopic = updated[index]
    const nextTopic = updated[index + 1]
    if (!currentTopic || !nextTopic) return
    updated[index + 1] = currentTopic
    updated[index] = nextTopic
    setTopics(updated)
  }

  const handleRemoveTopic = (id: string) => {
    setTopics(topics.filter((t) => t.id !== id))
  }

  const handleSaveEditTopic = (id: string) => {
    setTopics(topics.map((t) => (t.id === id ? { ...t, title: editingTopicText } : t)))
    setEditingTopicId(null)
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-4 sm:p-6 sm:max-w-2xl">
        <div className="space-y-5">
          {/* Header com Título da Disciplina */}
          <h2 className="text-xl font-semibold text-foreground tracking-tight">
            {name || "Editar Disciplina"}
          </h2>

          {/* Formulário de Nome & Cor */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-1">
              <label className="type-label block">
                NOME
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full bg-transparent border-b border-primary text-base sm:text-sm font-semibold text-foreground py-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 rounded-sm max-md:min-h-10"
              />
            </div>

            <div className="sm:col-span-1 space-y-1">
              <label className="type-label block">
                COR
              </label>
              <div className="flex items-center gap-2">
                <div
                  className="w-4 h-4 rounded-xs border shrink-0"
                  style={{ backgroundColor: colorHex ?? DEFAULT_DISCIPLINE_COLOR }}
                />
                <select
                  value={colorHex ?? ""}
                  onChange={(e) => setColorHex(e.target.value === "" ? null : e.target.value)}
                  className="w-full h-8 bg-transparent border-b border-primary text-base sm:text-sm font-semibold text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer max-md:min-h-10"
                >
                  <option value="">Automática</option>
                  {COLOR_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Cabeçalho da Seção de Tópicos (ORDENAR TÓPICOS + NOVO TÓPICO) */}
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <span className="type-label block">
                TÓPICOS
              </span>

              <div className="flex items-center gap-3 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => toast.info("Arraste os botões de seta para reordenar os tópicos.")}
                  className="flex items-center gap-1 text-primary hover:underline max-md:min-h-10"
                >
                  <ArrowUpDown className="h-3.5 w-3.5" />
                  <span>Ordenar tópicos</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowAddTopicInput(true)}
                  className="flex items-center gap-1 text-primary hover:underline max-md:min-h-10"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Novo tópico</span>
                </button>
              </div>
            </div>

            {/* Input Adicionar Tópico */}
            {showAddTopicInput && (
              <div className="flex items-center gap-2 p-2 bg-muted/30 rounded-lg">
                <Input
                  placeholder="Nome do novo tópico..."
                  value={newTopicText}
                  onChange={(e) => setNewTopicText(e.target.value)}
                  className="h-8 text-base sm:text-sm flex-1"
                  autoFocus
                />
                <Button
                  size="sm"
                  onClick={handleAddTopic}
                  className="h-8 bg-primary text-primary-foreground font-semibold text-xs"
                >
                  Adicionar
                </Button>
                <button
                  onClick={() => setShowAddTopicInput(false)}
                  className="text-muted-foreground p-1 max-md:flex max-md:h-10 max-md:w-10 max-md:shrink-0 max-md:items-center max-md:justify-center"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Lista Scrollável de Tópicos */}
            <div className="border rounded-lg max-h-64 overflow-y-auto divide-y bg-card">
              {topics.length === 0 && (
                <div className="p-6 text-center text-xs text-muted-foreground font-medium">
                  Nenhum tópico cadastrado. Use &quot;NOVO TÓPICO&quot; para adicionar.
                </div>
              )}
              {topics.map((t, idx) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between p-2.5 hover:bg-muted/20 transition-colors text-xs font-semibold text-foreground group"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                    {(t.badgeText || badgeText) && (
                      <span className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground font-semibold text-[11px] shrink-0">
                        {t.badgeText || badgeText}
                      </span>
                    )}

                    {editingTopicId === t.id ? (
                      <div className="flex items-center gap-1 flex-1">
                        <Input
                          value={editingTopicText}
                          onChange={(e) => setEditingTopicText(e.target.value)}
                          className="h-7 text-base sm:text-sm flex-1"
                        />
                        <button
                          onClick={() => handleSaveEditTopic(t.id)}
                          className="p-1 text-emerald-600 hover:bg-emerald-50 rounded max-md:flex max-md:h-10 max-md:w-10 max-md:shrink-0 max-md:items-center max-md:justify-center"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <span className="truncate" title={t.title}>
                        {t.title}
                      </span>
                    )}
                  </div>

                  {/* Ações de Reordenação, Edição e Exclusão */}
                  <div className="flex items-center gap-1 text-muted-foreground shrink-0 max-md:[&_button]:flex max-md:[&_button]:h-10 max-md:[&_button]:w-10 max-md:[&_button]:items-center max-md:[&_button]:justify-center">
                    <button
                      type="button"
                      onClick={() => handleMoveUp(idx)}
                      disabled={idx === 0}
                      className="p-1 hover:text-foreground disabled:opacity-30 max-md:flex max-md:h-10 max-md:w-10 max-md:shrink-0 max-md:items-center max-md:justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title="Mover para cima"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleMoveDown(idx)}
                      disabled={idx === topics.length - 1}
                      className="p-1 hover:text-foreground disabled:opacity-30 max-md:flex max-md:h-10 max-md:w-10 max-md:shrink-0 max-md:items-center max-md:justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title="Mover para baixo"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingTopicId(t.id)
                        setEditingTopicText(t.title)
                      }}
                      className="p-1 hover:text-primary max-md:flex max-md:h-10 max-md:w-10 max-md:shrink-0 max-md:items-center max-md:justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title="Editar tópico"
                      aria-label="Editar tópico"
                    >
                      <SquarePen className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemoveTopic(t.id)}
                      className="p-1 hover:text-rose-500 max-md:flex max-md:h-10 max-md:w-10 max-md:shrink-0 max-md:items-center max-md:justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title="Excluir tópico"
                      aria-label="Excluir tópico"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Rodapé do Modal (Remover & Salvar) */}
          <div className="flex items-center justify-between pt-3 border-t">
            <Button
              type="button"
              variant="ghost"
              onClick={handleRemoveDiscipline}
              disabled={isSaving}
              className="font-semibold text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              Remover
            </Button>

            <Button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
            >
              Salvar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    <RemoveDisciplineDialog
      open={isRemoveConfirmOpen}
      disciplineName={disciplineName || name}
      {...(targetName !== undefined ? { targetName } : {})}
      topicsTotal={topics.length}
      onCancel={() => setIsRemoveConfirmOpen(false)}
      onConfirm={confirmRemoveDiscipline}
    />
    </>
  )
}
