"use client"

import { useCallback, useEffect, useState } from "react"

import { Download, ExternalLink, Library, Loader2, Search, SquarePen, Trash2 } from "lucide-react"
import { Import } from "lucide-react"
import dynamic from "next/dynamic"
import { toast } from "sonner"

import {
  type LibraryMaterialItem,
  createLibraryMaterialAction,
  deleteLibraryMaterialAction,
  listLibraryMaterialsAction,
  updateLibraryMaterialAction,
} from "@/application/library/library.action"
import { classifyLibraryUrl, isSafeHref } from "@/domain/library/library-url"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

// Carregado sob demanda (Fase 6, auditoria de bundle): ImportHistoryModal
// importa estaticamente a biblioteca xlsx (pesada) via excel-reader.ts. Como
// antes era um import estático no topo do arquivo, o JS do xlsx era baixado
// sempre que a página Biblioteca carregava, mesmo que o usuário nunca abrisse
// o modal de importação. Com next/dynamic, esse JS só é buscado quando o
// modal é de fato aberto (isImportOpen vira true).
const ImportHistoryModal = dynamic(
  () =>
    import("@/features/importacao/components/import-history-modal").then(
      (mod) => mod.ImportHistoryModal,
    ),
  { ssr: false },
)

export function BibliotecaView({ initialMaterials }: { initialMaterials?: LibraryMaterialItem[] | null } = {}) {
  // Fase F (performance): com a lista vinda do servidor, a tela nasce pronta
  // (sem spinner e sem a Server Action pós-hidratação).
  const [materials, setMaterials] = useState<LibraryMaterialItem[]>(initialMaterials ?? [])
  const [isLoading, setIsLoading] = useState(!initialMaterials)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  // P2 item 15: null = cadastro; item = edição desse material (mesmo modal
  // e mesmos campos do cadastro: título, disciplina, tipo e URL).
  const [editingItem, setEditingItem] = useState<LibraryMaterialItem | null>(null)
  const [isImportOpen, setIsImportOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [removingId, setRemovingId] = useState<string | null>(null)
  // A2 frente 5: exclusão pede confirmação (como no Histórico), com o
  // título do material que será apagado — a lixeira não exclui mais direto.
  const [pendingDeleteItem, setPendingDeleteItem] = useState<LibraryMaterialItem | null>(null)
  const [searchTerm, setSearchTerm] = useState("")
  // A4 frente 3: lista com janela — primeiros 20 e "mostrar mais",
  // com o total filtrado sempre visível no rodapé da lista.
  const [visibleMaterialCount, setVisibleMaterialCount] = useState(20)

  // Form State
  const [titleInput, setTitleInput] = useState("")
  const [disciplineInput, setDisciplineInput] = useState("")
  const [typeInput, setTypeInput] = useState<LibraryMaterialItem["type"]>("PDF")
  const [urlInput, setUrlInput] = useState("")

  const loadMaterials = useCallback(() => {
    void (async () => {
      await Promise.resolve()
      setIsLoading(true)
      setLoadError(null)
      const res = await listLibraryMaterialsAction()
      if (res.success && res.data) {
        setMaterials(res.data)
      } else {
        setLoadError(res.error || "Erro ao carregar biblioteca.")
      }
      setIsLoading(false)
    })()
  }, [])

  const hasInitialMaterials = Boolean(initialMaterials)
  useEffect(() => {
    if (hasInitialMaterials) return
    loadMaterials()
  }, [loadMaterials, hasInitialMaterials])

  const openAddMaterial = () => {
    setEditingItem(null)
    setTitleInput("")
    setDisciplineInput("")
    setTypeInput("PDF")
    setUrlInput("")
    setIsModalOpen(true)
  }

  const openEditMaterial = (item: LibraryMaterialItem) => {
    setEditingItem(item)
    setTitleInput(item.title)
    setDisciplineInput(item.disciplineName)
    setTypeInput(item.type)
    setUrlInput(item.url)
    setIsModalOpen(true)
  }

  const closeMaterialModal = () => {
    setIsModalOpen(false)
    setEditingItem(null)
  }

  const handleSubmitMaterial = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    if (!titleInput.trim()) {
      toast.error("Informe o título do material.")
      return
    }
    // G1.1 (G-28): checagem local por UX — o servidor decide (fail-closed),
    // com a mesma validação no cadastro e na edição.
    if (classifyLibraryUrl(urlInput) === "invalid") {
      toast.error("URL inválida. Use um link http:// ou https://.")
      return
    }

    const input = {
      title: titleInput,
      disciplineName: disciplineInput,
      type: typeInput,
      url: urlInput,
    }

    setIsSubmitting(true)
    try {
      if (editingItem) {
        const res = await updateLibraryMaterialAction(editingItem.id, input)

        if (res.alreadyDeleted) {
          // Já excluído em outra aba: tira a linha obsoleta e avisa, sem
          // prender o usuário salvando de novo no modal.
          const staleId = editingItem.id
          setMaterials((prev) => prev.filter((m) => m.id !== staleId))
          toast.info(res.warning || "Esse material já não estava mais na biblioteca.")
          closeMaterialModal()
          return
        }

        if (!res.success) {
          // Erro do servidor: modal continua aberto com o que foi digitado.
          toast.error(res.error || "Erro ao salvar alterações do material.")
          return
        }

        // Sucesso só após a confirmação do servidor; a lista é atualizada
        // com o item devolvido, sem reload manual.
        if (res.data) {
          const updatedItem = res.data
          setMaterials((prev) => prev.map((m) => (m.id === updatedItem.id ? updatedItem : m)))
        } else {
          loadMaterials()
        }
        toast.success("Material atualizado!")
        closeMaterialModal()
        return
      }

      const res = await createLibraryMaterialAction(input)

      if (!res.success) {
        toast.error(res.error || "Erro ao adicionar material.")
        return
      }

      toast.success("Material adicionado à biblioteca!")
      setTitleInput("")
      setDisciplineInput("")
      setUrlInput("")
      closeMaterialModal()
      loadMaterials()
    } catch {
      toast.error(
        editingItem
          ? "Erro inesperado ao salvar alterações do material."
          : "Erro inesperado ao adicionar material.",
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleRemoveMaterial = (item: LibraryMaterialItem) => {
    setPendingDeleteItem(item)
  }

  const confirmDeleteMaterial = async () => {
    if (!pendingDeleteItem || removingId) return
    const id = pendingDeleteItem.id
    setRemovingId(id)
    try {
      const res = await deleteLibraryMaterialAction(id)
      if (!res.success) {
        toast.error(res.error || "Erro ao remover material.")
        return
      }
      setMaterials((prev) => prev.filter((m) => m.id !== id))
      setPendingDeleteItem(null)
      if (res.alreadyDeleted) {
        toast.info(res.warning || "Esse material já não estava mais na biblioteca.")
      } else {
        toast.success("Material removido com sucesso.")
      }
    } catch {
      toast.error("Erro inesperado ao remover material.")
    } finally {
      setRemovingId(null)
    }
  }

  const normalizedSearch = searchTerm.trim().toLowerCase()
  const filteredMaterials = materials.filter((m) => {
    if (!normalizedSearch) return true
    return (
      m.title.toLowerCase().includes(normalizedSearch) ||
      m.disciplineName.toLowerCase().includes(normalizedSearch)
    )
  })

  const renderContent = () => {
    if (isLoading) {
      return (
        <div className="rounded-lg border border-border bg-card divide-y divide-border" aria-busy="true">
          <div aria-hidden className="hidden border-b border-border bg-muted/40 px-4 py-2 md:block">
            <div className="h-3 w-24 rounded bg-muted animate-skeleton" />
          </div>
          {/* Linhas na mesma grade/altura da tabela real (título +
              disciplina no celular, colunas no desktop). */}
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              aria-hidden
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-2.5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_110px_100px_128px]"
            >
              <div className="space-y-1.5">
                <div className="h-3.5 w-2/3 rounded bg-muted animate-skeleton" />
                <div className="h-3 w-1/3 rounded bg-muted animate-skeleton md:hidden" />
              </div>
              <div className="hidden h-3 w-20 rounded bg-muted animate-skeleton md:block" />
              <div className="hidden h-5 w-14 rounded bg-muted animate-skeleton md:block" />
              <div className="hidden h-3 w-16 rounded bg-muted animate-skeleton md:block" />
              <div className="ml-auto h-8 w-16 rounded bg-muted animate-skeleton" />
            </div>
          ))}
          <span className="sr-only">Carregando sua biblioteca…</span>
        </div>
      )
    }

    if (loadError) {
      return (
        <div className="rounded-lg border border-border bg-card">
          <EmptyState
            compact
            title="Não foi possível carregar a biblioteca"
            description={loadError}
            action={
              <Button onClick={loadMaterials} size="sm" variant="outline">
                Tentar novamente
              </Button>
            }
          />
        </div>
      )
    }

    if (filteredMaterials.length === 0) {
      return (
        <div className="rounded-lg border border-border bg-card">
          <EmptyState
            compact
            icon={Library}
            title={normalizedSearch ? "Nenhum material encontrado" : "Nenhum material cadastrado"}
            description={
              normalizedSearch
                ? "Tente buscar por outro termo."
                : "Guarde apostilas, resumos, links de questões e videoaulas por disciplina."
            }
            action={
              !normalizedSearch ? (
                <Button onClick={openAddMaterial} size="sm">
                  Adicionar material
                </Button>
              ) : undefined
            }
          />
        </div>
      )
    }

    // Redesign 2.0 — gerenciamento de documentos: tabela (título,
    // disciplina, tipo, data, ações) em vez de um card por material.
    return (
      <div className="rounded-lg border border-border bg-card overflow-hidden">
        <div className="type-label hidden md:grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_110px_100px_128px] gap-4 border-b border-border bg-muted/40 px-4 py-2 tracking-[0.02em]">
          <span>Título</span>
          <span>Disciplina</span>
          <span>Tipo</span>
          <span>Adicionado</span>
          <span className="text-right">Ações</span>
        </div>
        <ul className="divide-y divide-border">
          {filteredMaterials.slice(0, visibleMaterialCount).map((item) => (
            <li
              key={item.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_110px_100px_128px] items-center gap-x-4 gap-y-0.5 px-4 py-2.5 hover:bg-muted/30 transition-colors"
            >
              <div className="min-w-0">
                {/* G1.1 (G-28): linhas legadas com URL insegura não viram link. */}
                {isSafeHref(item.url) ? (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-medium text-foreground hover:text-primary hover:underline underline-offset-2 line-clamp-1"
                    title={item.title}
                  >
                    {item.title}
                  </a>
                ) : (
                  <span className="text-sm font-medium text-foreground line-clamp-1" title={item.title}>{item.title}</span>
                )}
                <p
                  className="md:hidden text-xs text-muted-foreground truncate"
                  title={[item.disciplineName, item.type, item.dateAdded].filter(Boolean).join(" · ")}
                >
                  {[item.disciplineName, item.type, item.dateAdded].filter(Boolean).join(" · ")}
                </p>
              </div>
              <span className="hidden md:block text-[13px] text-muted-foreground truncate" title={item.disciplineName || undefined}>
                {item.disciplineName || "—"}
              </span>
              <span className="hidden md:block">
                <Badge variant="secondary">{item.type}</Badge>
              </span>
              <span className="hidden md:block text-xs text-muted-foreground tabular-nums">
                {item.dateAdded}
              </span>

              <div className="flex items-center justify-end gap-0.5">
                {isSafeHref(item.url) ? (
                  <>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 w-8 max-md:h-10 max-md:w-10 inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title="Abrir material"
                      aria-label={`Abrir ${item.title}`}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <a
                      href={item.url}
                      download={item.type === "PDF" || item.type === "Resumo"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 w-8 max-md:h-10 max-md:w-10 inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title="Baixar"
                      aria-label={`Baixar ${item.title}`}
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground mr-1">Sem link</span>
                )}
                <button
                  type="button"
                  onClick={() => openEditMaterial(item)}
                  className="h-8 w-8 max-md:h-10 max-md:w-10 inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title="Editar"
                  aria-label={`Editar ${item.title}`}
                >
                  <SquarePen className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveMaterial(item)}
                  disabled={removingId === item.id}
                  className="h-8 w-8 max-md:h-10 max-md:w-10 inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title="Remover"
                  aria-label={`Remover ${item.title}`}
                >
                  {removingId === item.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </li>
          ))}
        </ul>
        {filteredMaterials.length > visibleMaterialCount && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
            <span className="text-xs text-muted-foreground tabular-nums">
              Mostrando {Math.min(visibleMaterialCount, filteredMaterials.length)} de{" "}
              {filteredMaterials.length}{" "}
              {filteredMaterials.length === 1 ? "material" : "materiais"}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setVisibleMaterialCount((count) => count + 20)}
            >
              Mostrar mais materiais
            </Button>
          </div>
        )}
      </div>
    )
  }

  const submitLabel = editingItem ? "Salvar alterações" : "Salvar material"

  return (
    <div className="space-y-4">
      {/* Header Actions */}
      {/* Barra de ferramentas: busca + ações (o título está no cabeçalho fixo da página) */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-md lg:max-w-lg">
          <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value)
              setVisibleMaterialCount(20)
            }}
            placeholder="Pesquisar por título ou disciplina"
            aria-label="Pesquisar materiais"
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setIsImportOpen(true)} className="gap-2">
            <Import className="h-4 w-4" />
            Importar histórico
          </Button>
          <Button onClick={openAddMaterial}>
            Adicionar material
          </Button>
        </div>
      </div>

      {/* Resumo da biblioteca: faixa única com divisórias. A4 frente 3:
          4 métricas reais ocupam a largura (antes 3 números curtos
          espalhados deixavam metade de cada célula vazia) e, carregando,
          a faixa vira skeleton em vez de mostrar zeros. */}
      {isLoading ? (
        <div aria-hidden className="grid grid-cols-2 border-y border-border sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-1.5 px-4 py-3">
              <div className="h-3 w-20 max-w-full rounded bg-muted animate-skeleton" />
              <div className="h-5 w-10 rounded bg-muted animate-skeleton" />
            </div>
          ))}
        </div>
      ) : (
      <div className="grid grid-cols-2 border-y border-border sm:grid-cols-4 [&>*]:border-border max-sm:[&>*:nth-child(even)]:border-l max-sm:[&>*:nth-child(n+3)]:border-t sm:divide-x sm:divide-border">
        <div className="px-4 py-3 space-y-0.5">
          <span className="text-xs text-muted-foreground block">
            Materiais
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums block">{materials.length}</span>
        </div>

        <div className="px-4 py-3 space-y-0.5">
          <span className="text-xs text-muted-foreground block">
            PDFs e resumos
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums block">
            {materials.filter((m) => m.type === "PDF" || m.type === "Resumo").length}
          </span>
        </div>

        <div className="px-4 py-3 space-y-0.5">
          <span className="text-xs text-muted-foreground block">
            Links e vídeos
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums block">
            {materials.filter((m) => m.type === "Link" || m.type === "Vídeo").length}
          </span>
        </div>

        <div className="px-4 py-3 space-y-0.5">
          <span className="text-xs text-muted-foreground block">
            Disciplinas
          </span>
          <span className="text-lg font-semibold text-foreground tabular-nums block">
            {new Set(materials.map((m) => m.disciplineName.trim()).filter(Boolean)).size}
          </span>
        </div>
      </div>
      )}

      {/* Materials Cards Grid */}
      {renderContent()}

      {/* Modal Adicionar/Editar Material (mesmos campos nos dois casos) */}
      <Dialog
        open={isModalOpen}
        onOpenChange={(open) => {
          if (!open) closeMaterialModal()
        }}
      >
        {" "}
        <DialogContent className="sm:max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingItem ? "Editar material de estudo" : "Adicionar material de estudo"}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmitMaterial} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-muted-foreground" htmlFor="biblioteca-titulo">
                Título do Material *
              </label>
              <Input
                id="biblioteca-titulo"
                placeholder="Ex: Apostila Resumida de Direito Tributário..."
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                required
                autoFocus
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-muted-foreground" htmlFor="biblioteca-disciplina">Disciplina</label>
              <Input
                id="biblioteca-disciplina"
                placeholder="Ex: Direito Tributário, RLM..."
                value={disciplineInput}
                onChange={(e) => setDisciplineInput(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-muted-foreground" htmlFor="biblioteca-tipo">Tipo</label>
              <select
                id="biblioteca-tipo"
                value={typeInput}
                onChange={(e) => setTypeInput(e.target.value as LibraryMaterialItem["type"])}
                className="w-full h-9 max-md:min-h-10 rounded-md border border-input bg-card px-3 py-1 text-base sm:text-sm focus:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
              >
                <option value="PDF">PDF / Apostila</option>
                <option value="Resumo">Resumo / Mapa Mental</option>
                <option value="Link">Link de Questões</option>
                <option value="Vídeo">Vídeo / Videoaula</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-muted-foreground" htmlFor="biblioteca-url">
                Link (URL ou Drive)
              </label>
              <Input
                id="biblioteca-url"
                placeholder="https://drive.google.com/file/..."
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
              />
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={closeMaterialModal} disabled={isSubmitting}>
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Salvando...
                  </>
                ) : (
                  submitLabel
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingDeleteItem !== null}
        onOpenChange={(open) => {
          if (!open && !removingId) setPendingDeleteItem(null)
        }}
      >
        <DialogContent className="p-4 sm:p-6 max-w-md">
          <DialogHeader>
            <DialogTitle>Excluir material?</DialogTitle>
            <DialogDescription>
              {pendingDeleteItem ? (
                <>
                  <strong className="text-foreground">{pendingDeleteItem.title}</strong> será apagado da
                  sua biblioteca. Não pode ser desfeito.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={Boolean(removingId)} onClick={() => setPendingDeleteItem(null)}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" disabled={Boolean(removingId)} onClick={() => void confirmDeleteMaterial()}>
              {removingId ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                  Excluindo...
                </>
              ) : (
                "Excluir material"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ImportHistoryModal open={isImportOpen} onOpenChange={setIsImportOpen} />
    </div>
  )
}
