"use client"

import { useState, useTransition, useCallback } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"
import {
  Plus,
  Trophy,
  Calendar,
  BookOpen,
  MoreVertical,
  Pencil,
  Copy,
  Star,
  Archive,
  Trash2,
  CheckCircle2,
  Loader2,
  GraduationCap,
  Building2,
  MapPin,
  Link2,
  Target,
  Shield,
  Briefcase,
  Scale,
  Award,
  Flame,
  Sparkles,
  Landmark,
  Upload,
  ListChecks,
  Image as ImageIcon,
} from "lucide-react"
import { toast } from "sonner"
import { validateExamDateInput } from "@/application/concursos/exam-date-validation"
import {
  CONCURSO_CATALOG,
  FOREIGN_LANGUAGE_OPTIONS,
  countTemplateTopics,
  getConcursoTemplate,
  templateHasTopics,
  type ForeignLanguageChoice,
} from "@/domain/concursos/concurso-catalog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { todayKeyInSaoPaulo } from "@/lib/sao-paulo"
import { pluralize, pluralWord } from "@/lib/plural"
import { cn } from "@/lib/utils"
import {
  getConcursosAction,
  createConcursoAction,
  updateConcursoAction,
  duplicateConcursoAction,
  setActiveConcursoAction,
  archiveConcursoAction,
  deleteConcursoAction,
  applyConcursoTemplateTopicsAction,
  type ConcursoData,
  type CreateConcursoInput,
} from "@/application/concursos/concurso.action"

// ─── Preset Icons ──────────────────────────────────────────────

export const PRESET_ICONS = [
  { id: "trophy", label: "Troféu", icon: Trophy },
  { id: "graduation-cap", label: "Formatura", icon: GraduationCap },
  { id: "target", label: "Alvo", icon: Target },
  { id: "shield", label: "Polícia / Escudo", icon: Shield },
  { id: "building", label: "Tribunal / Edifício", icon: Building2 },
  { id: "book", label: "Estudos", icon: BookOpen },
  { id: "briefcase", label: "Carreira", icon: Briefcase },
  { id: "scale", label: "Direito / Justiça", icon: Scale },
  { id: "award", label: "Medalha", icon: Award },
  { id: "flame", label: "Fogo / Foco", icon: Flame },
  { id: "sparkles", label: "Destaque", icon: Sparkles },
  { id: "star", label: "Estrela", icon: Star },
  { id: "landmark", label: "Fiscal / Governo", icon: Landmark },
]

export function RenderConcursoIcon({ iconKey, className = "h-5 w-5" }: { iconKey?: string | null | undefined; className?: string }) {
  if (!iconKey) return <Trophy className={className} />

  if (iconKey.startsWith("data:image/") || iconKey.startsWith("http://") || iconKey.startsWith("https://")) {
    // Wrapper com tamanho próprio: o `fill` do Next/Image preenche o ancestral
    // posicionado mais próximo — sem isso, dentro de popovers a imagem estoura
    // para o tamanho do container (bug da imagem gigante no seletor).
    // O tamanho acompanha o className pedido pelo chamador (h-4/h-5/h-7).
    const sizeClass = className.match(/h-\S+/)?.[0] ?? "h-5"
    const widthClass = className.match(/w-\S+/)?.[0] ?? "w-5"
    return (
      <span className={`relative block ${sizeClass} ${widthClass} shrink-0 overflow-hidden rounded`}>
        <Image src={iconKey} alt="Ícone do concurso" fill unoptimized className="object-cover" sizes="32px" />
      </span>
    )
  }

  const found = PRESET_ICONS.find(p => p.id === iconKey)
  if (found) {
    const IconComponent = found.icon
    return <IconComponent className={className} />
  }

  return <Trophy className={className} />
}

// ─── Types ───────────────────────────────────────────────────

interface ConcursosManagerViewProps {
  initialConcursos: ConcursoData[]
}

const PRE_REGISTERED_EXAMS = [
  "Polícia Federal - Agente",
  "Polícia Federal - Escrivão",
  "Polícia Rodoviária Federal (PRF)",
  "Receita Federal - Auditor Fiscal",
  "Receita Federal - Analista Tributário",
  "INSS - Técnico do Seguro Social",
  "Banco do Brasil - Escriturário",
  "Caixa Econômica Federal - Técnico Bancário",
  "Tribunal de Justiça (TJ-SP) - Escrevente",
  "Polícia Civil - Investigador",
  "Polícia Militar (PM-SP) - Soldado",
]

// ─── Concurso Form Modal ──────────────────────────────────────

interface ConcursoFormModalProps {
  open: boolean
  onClose: () => void
  onSave: (data: CreateConcursoInput) => Promise<void>
  initial?: Partial<ConcursoData>
  isSaving: boolean
}

function ConcursoFormModal({ open, onClose, onSave, initial, isSaving }: ConcursoFormModalProps) {
  const [name, setName] = useState(initial?.name || "")
  const [role, setRole] = useState(initial?.role || "")
  const [banca, setBanca] = useState(initial?.banca || "")
  const [examDate, setExamDate] = useState(initial?.exam_date || "")
  const [examTime, setExamTime] = useState(initial?.exam_time || "")
  const [examLocation, setExamLocation] = useState(initial?.exam_location || "")
  const [examPdfUrl, setExamPdfUrl] = useState(initial?.exam_pdf_url || "")
  const [icon, setIcon] = useState(initial?.icon || "trophy")
  const [foreignLanguage, setForeignLanguage] = useState<ForeignLanguageChoice>(
    initial?.foreign_language || "Inglês",
  )
  const template = getConcursoTemplate(initial?.template_id)

  // Reset form when modal opens
  const [prevOpen, setPrevOpen] = useState(open)
  const [prevInitialId, setPrevInitialId] = useState(initial?.id)
  if (open !== prevOpen || initial?.id !== prevInitialId) {
    setPrevOpen(open)
    setPrevInitialId(initial?.id)
    if (open) {
      setName(initial?.name || "")
      setRole(initial?.role || "")
      setBanca(initial?.banca || "")
      setExamDate(initial?.exam_date || "")
      setExamTime(initial?.exam_time || "")
      setExamLocation(initial?.exam_location || "")
      setExamPdfUrl(initial?.exam_pdf_url || "")
      setIcon(initial?.icon || "trophy")
      setForeignLanguage(initial?.foreign_language || "Inglês")
    }
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 3 * 1024 * 1024) {
      toast.error("A imagem deve ser menor que 3MB.")
      return
    }
    const reader = new FileReader()
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string
      if (dataUrl) {
        setIcon(dataUrl)
        toast.success("Imagem do curso importada com sucesso!")
      }
    }
    reader.readAsDataURL(file)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      if (!name.trim()) {
        toast.error("O nome do concurso é obrigatório.")
        return
      }
      // P2-9: mesma validação do servidor, antes de enviar. Data passada
      // nova/trocada é recusada aqui (modal continua aberto); manter a
      // data que já passou na edição não trava os outros campos.
      const examDateCheck = validateExamDateInput({
        examDate,
        existingExamDate: initial?.exam_date ?? null,
      })
      if (!examDateCheck.ok) {
        toast.error(examDateCheck.error)
        return
      }
      // Campos enviados explicitamente (inclusive vazios) para limpar
      // data/local/etc. na edição funcionar — omitir mantinha o valor antigo.
      await onSave({
        name: name.trim(),
        icon,
        role: role.trim(),
        banca: banca.trim(),
        exam_date: examDateCheck.examDate ?? "",
        exam_time: examTime,
        exam_location: examLocation.trim(),
        exam_pdf_url: examPdfUrl.trim(),
        ...(template
          ? { template_id: template.id, foreign_language: foreignLanguage }
          : {}),
      })
    } catch (err) {
      toast.error("Erro fatal no modal: " + String(err))
    }
  }

  // A4: sem `if (!open) return null` — quem monta/desmonta é o Radix, para
  // Escape, foco preso e devolução de foco ao fechar funcionarem.
  let submitLabel = "Criar Concurso"
  if (isSaving) {
    submitLabel = "Salvando..."
  } else if (initial?.id) {
    submitLabel = "Salvar Alterações"
  }

  return (
    // A4: Dialog Radix (mesmo padrão dos outros modais) — foco preso,
    // Escape fecha e o foco volta ao botão que abriu. A base já traz
    // w-[calc(100vw-2rem)] e teto em dvh; aqui só alargamos para max-w-xl
    // e trocamos a rolagem do painel inteiro por rolagem só do miolo do
    // formulário, para o rodapé de ações ficar sempre visível no celular.
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose() }}>
      <DialogContent
        className="w-[calc(100vw-2rem)] max-w-xl max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          // Foco inicial no Nome (o primeiro focável seria o seletor de ícone).
          event.preventDefault()
          document.getElementById("concurso-name-input")?.focus()
        }}
      >
        <DialogHeader className="shrink-0 space-y-0 border-b border-border px-4 py-3 pr-12 text-left">
          <DialogTitle>{initial?.id ? "Editar concurso" : "Novo concurso"}</DialogTitle>
          <DialogDescription className="sr-only">
            Preencha os dados do concurso e salve para confirmar.
          </DialogDescription>
        </DialogHeader>

        {/* Form: miolo rola, rodapé (DialogFooter) fica fixo e visível */}
        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {/* Seção 1: Ícone / Logo do Curso ou Concurso */}
          <div className="space-y-3 p-4 rounded-lg border border-border bg-muted/10">
            <div className="flex items-center justify-between">
              <label className="type-label font-semibold tracking-wider flex items-center gap-1.5">
                <ImageIcon className="h-3.5 w-3.5 text-primary" />
                Ícone ou Imagem do Curso / Concurso
              </label>
              {icon && icon !== "trophy" && (
                <button
                  type="button"
                  onClick={() => setIcon("trophy")}
                  className="text-xs text-rose-500 hover:underline font-semibold"
                >
                  Restaurar padrão
                </button>
              )}
            </div>

            {/* Visualização Atual do Ícone */}
            <div className="flex items-center gap-4">
              <div className="relative w-14 h-14 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center overflow-hidden shrink-0 shadow-sm group">
                <RenderConcursoIcon iconKey={icon} className="h-7 w-7 text-primary" />
              </div>
              <div className="flex-1 space-y-2">
                <p className="text-xs text-muted-foreground font-medium">
                  Escolha um ícone predefinido ou importe a logo do curso/concurso do seu dispositivo.
                </p>

                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="file"
                    accept="image/*"
                    id="concurso-icon-file-input"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                  <label
                    htmlFor="concurso-icon-file-input"
                    className="cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-within:ring-2 focus-within:ring-ring"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Importar Imagem
                  </label>

                  <span className="text-xs text-muted-foreground">ou</span>

                  <input
                    type="url"
                    placeholder="URL da imagem (http...)"
                    value={icon?.startsWith("http") ? icon : ""}
                    onChange={(e) => setIcon(e.target.value)}
                    className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>
            </div>

            {/* Presets de Ícones */}
            <div className="pt-2 border-t border-border/60">
              <p className="type-label font-semibold tracking-wider mb-2">
                Ícones Pré-definidos
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                {PRESET_ICONS.map((p) => {
                  const IconComp = p.icon
                  const isSelected = icon === p.id
                  return (
                    <button
                      key={p.id}
                      type="button"
                      title={p.label}
                      onClick={() => setIcon(p.id)}
                      className={cn(
                        "w-9 h-9 rounded-lg border flex items-center justify-center transition-all cursor-pointer",
                        isSelected
                          ? "border-primary bg-primary/15 text-primary ring-2 ring-primary/30 shadow-xs"
                          : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                    >
                      <IconComp className="h-4 w-4" />
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Nome */}
            <div className="sm:col-span-2 space-y-1.5">
              <label className="type-label font-semibold tracking-wider">
                Nome do Concurso / Curso *
              </label>
              <div className="relative">
                <GraduationCap className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  id="concurso-name-input"
                  list="pre-registered-exams"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Ex: Receita Federal"
                  className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground/50 transition-all"
                />
                <datalist id="pre-registered-exams">
                  {PRE_REGISTERED_EXAMS.map(exam => (
                    <option key={exam} value={exam} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Cargo */}
            <div className="space-y-1.5">
              <label className="type-label font-semibold tracking-wider">Cargo</label>
              <input
                value={role}
                onChange={e => setRole(e.target.value)}
                placeholder="Ex: Analista Tributário"
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground/50 transition-all"
              />
            </div>

            {/* Banca */}
            <div className="space-y-1.5">
              <label className="type-label font-semibold tracking-wider">Banca</label>
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  value={banca}
                  onChange={e => setBanca(e.target.value)}
                  placeholder="Ex: ESAF, CEBRASPE, FCC"
                  className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground/50 transition-all"
                />
              </div>
            </div>

            {/* Data da Prova */}
            <div className="space-y-1.5">
              <label className="type-label font-semibold tracking-wider">Data da Prova</label>
              <input
                type="date"
                value={examDate}
                min={todayKeyInSaoPaulo()}
                onChange={e => setExamDate(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
              />
              {examDate && examDate < todayKeyInSaoPaulo() && examDate === initial?.exam_date && (
                <p className="text-xs text-muted-foreground">
                  Esta prova já passou. Você pode editar os outros campos mantendo a data, ou informar uma nova data futura.
                </p>
              )}
            </div>

            {/* Horário */}
            <div className="space-y-1.5">
              <label className="type-label font-semibold tracking-wider">Horário</label>
              <input
                type="time"
                value={examTime}
                onChange={e => setExamTime(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
              />
            </div>

            {/* Local */}
            <div className="sm:col-span-2 space-y-1.5">
              <label className="type-label font-semibold tracking-wider">Local da Prova</label>
              <div className="relative">
                <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  value={examLocation}
                  onChange={e => setExamLocation(e.target.value)}
                  placeholder="Ex: São Paulo - SP"
                  className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground/50 transition-all"
                />
              </div>
            </div>

            {/* Edital PDF */}
            <div className="sm:col-span-2 space-y-1.5">
              <label className="type-label font-semibold tracking-wider">Link do Edital (PDF)</label>
              <div className="relative">
                <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  value={examPdfUrl}
                  onChange={e => setExamPdfUrl(e.target.value)}
                  placeholder="https://www.edital.gov.br/..."
                  type="url"
                  className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary placeholder:text-muted-foreground/50 transition-all"
                />
              </div>
            </div>
          </div>

          {/* P4: modelo do catálogo — disciplinas e língua estrangeira */}
          {template && (
            <div className="space-y-3 p-4 rounded-lg border border-border bg-muted/10">
              <p className="type-label font-semibold tracking-wider">
                Modelo do catálogo · {template.sourceLabel}
              </p>
              <p className="text-xs text-muted-foreground">
                {initial?.id
                  ? "Este concurso veio do catálogo. Trocar o idioma muda só o nome exibido da Língua Estrangeira neste concurso e troca os tópicos do modelo para os do idioma novo."
                  : `Ao criar, ${pluralWord(template.disciplines.length, "a", "as")} ${pluralize(template.disciplines.length, "disciplina", "disciplinas")} do modelo ${pluralWord(template.disciplines.length, "nasce vinculada", "nascem vinculadas")} a este concurso, ${pluralWord(template.disciplines.length, "zerada", "zeradas")} e sem misturar com os outros concursos.${templateHasTopics(template) ? ` Os ${countTemplateTopics(template, foreignLanguage)} tópicos do edital do modelo já nascem no Edital deste concurso.` : " Os tópicos do edital você cadastra depois em Disciplinas/Edital."}`}
              </p>
              <p className="text-xs text-foreground leading-relaxed">
                {template.disciplines.join(" · ")}
              </p>
              {template.foreignLanguageDiscipline && (
                <div className="space-y-1.5">
                  <span className="type-label font-semibold tracking-wider">
                    Língua Estrangeira (uma disciplina só)
                  </span>
                  <div className="flex gap-2">
                    {FOREIGN_LANGUAGE_OPTIONS.map((option) => (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={foreignLanguage === option}
                        onClick={() => setForeignLanguage(option)}
                        className={cn(
                          "flex-1 py-2 text-sm font-semibold rounded-lg border transition-colors",
                          foreignLanguage === option
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          </div>

          {/* A4: rodapé fora da área que rola — Cancelar/Salvar sempre
              visíveis no celular, lado a lado para não gastar altura. */}
          <DialogFooter className="shrink-0 flex-row gap-3 border-t border-border px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 text-sm font-semibold rounded-lg border border-border text-muted-foreground hover:bg-muted transition-colors"
            >
              Cancelar
            </button>
            <Button
              type="submit"
              disabled={isSaving}
              className="flex-1 gap-2"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── Delete Confirm Modal ─────────────────────────────────────

interface DeleteConfirmModalProps {
  open: boolean
  name: string
  onConfirm: () => Promise<void>
  onCancel: () => void
  isLoading: boolean
}

function DeleteConfirmModal({ open, name, onConfirm, onCancel, isLoading }: DeleteConfirmModalProps) {
  return (
    // A4: mesmo Dialog Radix do formulário (foco preso, Escape fecha).
    // Enquanto exclui, Escape/clique fora não fecham — igual ao Cancelar
    // desabilitado de antes.
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => { if (!nextOpen && !isLoading) onCancel() }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-sm max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto p-4">
        <DialogHeader className="space-y-1 pr-8 text-left">
          <DialogTitle>Excluir Concurso</DialogTitle>
          <DialogDescription>Esta ação não pode ser desfeita.</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Tem certeza que deseja excluir o concurso{" "}
          <strong className="text-foreground">{name}</strong>?
          Os planos de estudo relacionados também serão removidos.
        </p>
        <DialogFooter className="flex-row gap-3">
          <button
            onClick={onCancel}
            disabled={isLoading}
            className="flex-1 py-2.5 text-sm font-semibold rounded-lg border border-border text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            Cancelar
          </button>
          <Button
            onClick={onConfirm}
            disabled={isLoading}
            className="flex-1 bg-destructive hover:bg-destructive/90 text-white font-semibold rounded-lg h-auto py-2.5 gap-2"
          >
            {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {isLoading ? "Excluindo..." : "Excluir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Aplicar tópicos de um modelo a concurso existente ────────

interface ApplyTemplateTopicsDialogProps {
  concurso: ConcursoData | null
  onClose: () => void
  onApply: (
    concurso: ConcursoData,
    templateId: string,
    foreignLanguage: ForeignLanguageChoice,
  ) => Promise<void>
  isApplying: boolean
}

/**
 * Genérico: lista os modelos do catálogo que têm tópicos cadastrados
 * (com fonte) e aplica o escolhido a ESTE concurso, completando só o
 * que falta — sem duplicar tópico nem apagar progresso. Serve para
 * concurso criado pelo modelo antes dos tópicos e para concurso
 * cadastrado manualmente.
 */
function ApplyTemplateTopicsDialog({
  concurso,
  onClose,
  onApply,
  isApplying,
}: ApplyTemplateTopicsDialogProps) {
  const templatesWithTopics = CONCURSO_CATALOG.filter(templateHasTopics)
  const [templateId, setTemplateId] = useState<string>("")
  const [foreignLanguage, setForeignLanguage] =
    useState<ForeignLanguageChoice>("Inglês")

  const [prevConcursoId, setPrevConcursoId] = useState<string | null>(null)
  if ((concurso?.id ?? null) !== prevConcursoId) {
    setPrevConcursoId(concurso?.id ?? null)
    if (concurso) {
      const current = getConcursoTemplate(concurso.template_id)
      const initial =
        current && templateHasTopics(current)
          ? current
          : templatesWithTopics[0]
      setTemplateId(initial?.id ?? "")
      setForeignLanguage(
        concurso.foreign_language ??
          initial?.defaultForeignLanguage ??
          "Inglês",
      )
    }
  }

  const template = getConcursoTemplate(templateId)
  const topicCount = template
    ? countTemplateTopics(template, foreignLanguage)
    : 0

  return (
    <Dialog
      open={Boolean(concurso)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isApplying) onClose()
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto p-4">
        <DialogHeader className="space-y-1 pr-8 text-left">
          <DialogTitle>Aplicar tópicos de um modelo</DialogTitle>
          <DialogDescription>
            Completa as disciplinas e os tópicos do modelo em{" "}
            <strong className="text-foreground">{concurso?.name}</strong>,
            só com o que falta. Tópicos que você já tem, estatísticas e
            marcações de progresso não são apagados nem duplicados.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <label
            htmlFor="apply-template-select"
            className="type-label font-semibold tracking-wider"
          >
            Modelo do catálogo
          </label>
          <select
            id="apply-template-select"
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            className="w-full px-3 py-2.5 text-sm rounded-lg border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all"
          >
            {templatesWithTopics.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name} · {option.sourceLabel}
              </option>
            ))}
          </select>
          {template?.topicsSource && (
            <p className="text-xs text-muted-foreground">
              Fonte dos tópicos: {template.topicsSource.label}.{" "}
              {pluralize(topicCount, "tópico", "tópicos")} em{" "}
              {pluralize(template.disciplines.length, "disciplina", "disciplinas")}.
            </p>
          )}
        </div>

        {template?.foreignLanguageDiscipline && (
          <div className="space-y-1.5">
            <span className="type-label font-semibold tracking-wider">
              Língua Estrangeira (uma disciplina só)
            </span>
            <div className="flex gap-2">
              {FOREIGN_LANGUAGE_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={foreignLanguage === option}
                  onClick={() => setForeignLanguage(option)}
                  className={cn(
                    "flex-1 py-2 text-sm font-semibold rounded-lg border transition-colors",
                    foreignLanguage === option
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted",
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>
        )}

        <DialogFooter className="flex-row gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isApplying}
            className="flex-1 py-2.5 text-sm font-semibold rounded-lg border border-border text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            Cancelar
          </button>
          <Button
            type="button"
            disabled={isApplying || !concurso || !template}
            onClick={() => {
              if (concurso && template) {
                void onApply(concurso, template.id, foreignLanguage)
              }
            }}
            className="flex-1 gap-2"
          >
            {isApplying ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ListChecks className="h-4 w-4" />
            )}
            {isApplying ? "Aplicando..." : "Aplicar tópicos"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Concurso Card ────────────────────────────────────────────

interface ConcursoCardProps {
  concurso: ConcursoData
  onEdit: (c: ConcursoData) => void
  onDuplicate: (id: string, name: string) => void
  onActivate: (id: string, name: string) => void
  onArchive: (id: string, name: string) => void
  onDelete: (id: string, name: string) => void
  onViewEdital: () => void
  onApplyTemplateTopics: (c: ConcursoData) => void
}

function ConcursoCard({ concurso, onEdit, onDuplicate, onActivate, onArchive, onDelete, onViewEdital, onApplyTemplateTopics }: ConcursoCardProps) {
  const [menuOpen, setMenuOpen] = useState(false)

  let statusBadge: { label: string; className: string }
  if (concurso.is_active) {
    statusBadge = { label: "Ativo", className: "bg-primary" }
  } else if (concurso.is_archived) {
    statusBadge = { label: "Arquivado", className: "bg-muted-foreground/40" }
  } else {
    statusBadge = { label: "Inativo", className: "bg-muted-foreground/40" }
  }

  let daysStr = "Data não definida"
  if (concurso.days_remaining !== null) {
    if (concurso.days_remaining > 0) {
      daysStr =
        concurso.days_remaining === 1
          ? "Falta 1 dia"
          : `Faltam ${pluralize(concurso.days_remaining, "dia", "dias")}`
    } else if (concurso.days_remaining === 0) {
      daysStr = "Prova hoje"
    } else {
      daysStr = "Prova realizada"
    }
  }

  // Redesign 2.0 — cada concurso é uma LINHA de uma lista de projetos
  // (nome, status, prova, banca, ações), não um card isolado.
  return (
    <div className={cn(
      // Fase 3 estética: borda esquerda de 2px sempre presente (transparente
      // nas inativas) para a linha ativa não deslocar o conteúdo em 2px.
      "relative group grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.6fr)_110px_170px_auto] lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_110px_170px_150px] items-center gap-x-4 gap-y-1 border-l-2 border-l-transparent px-4 py-3 transition-colors hover:bg-muted/30",
      concurso.is_active && "border-l-primary",
      concurso.is_archived && "opacity-70"
    )}>
      {/* Nome + cargo/banca */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="relative w-8 h-8 rounded-md flex items-center justify-center shrink-0 overflow-hidden border border-border bg-muted text-muted-foreground">
          <RenderConcursoIcon iconKey={concurso.icon} className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="min-w-0">
          <h3 className="font-medium text-sm text-foreground truncate" title={concurso.name}>{concurso.name}</h3>
          <p
            className="text-xs text-muted-foreground truncate lg:hidden"
            title={[concurso.role, concurso.banca, concurso.foreign_language ? `Língua Estrangeira (${concurso.foreign_language})` : null].filter(Boolean).join(" · ") || "Cargo e banca não informados"}
          >
            {[concurso.role, concurso.banca, concurso.foreign_language ? `Língua Estrangeira (${concurso.foreign_language})` : null].filter(Boolean).join(" · ") || "Cargo e banca não informados"}
          </p>
        </div>
      </div>

      {/* Cargo / banca em coluna própria no desktop largo */}
      <span
        className="hidden lg:block truncate text-xs text-muted-foreground"
        title={[concurso.role, concurso.banca, concurso.foreign_language ? `Língua Estrangeira (${concurso.foreign_language})` : null].filter(Boolean).join(" · ") || "Não informados"}
      >
        {[concurso.role, concurso.banca, concurso.foreign_language ? `Língua Estrangeira (${concurso.foreign_language})` : null].filter(Boolean).join(" · ") || "Não informados"}
      </span>

      {/* Status */}
      <span className="hidden md:flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", statusBadge.className)} />
        <span className={concurso.is_active ? "text-foreground font-medium" : undefined}>{statusBadge.label}</span>
      </span>

      {/* Data e local da prova (P2-9: o local era salvo, mas não aparecia) */}
      <span className="hidden md:flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground tabular-nums">
        <span className="flex items-center gap-1.5">
          <Calendar aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate" title={daysStr}>{daysStr}</span>
        </span>
        {concurso.exam_location && (
          <span className="flex items-center gap-1.5" title={concurso.exam_location}>
            <MapPin aria-hidden className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{concurso.exam_location}</span>
          </span>
        )}
      </span>

      {/* Ações */}
      <div className="flex items-center justify-end gap-1">
        {concurso.is_active && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onViewEdital}
            className="hidden sm:inline-flex text-primary hover:text-primary hover:bg-primary/10"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Ver edital
          </Button>
        )}
        <div className="relative shrink-0">
          <button
            onClick={() => setMenuOpen(v => !v)}
            className="w-8 h-8 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            aria-label={`Ações de ${concurso.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <MoreVertical className="h-4 w-4" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
              <div role="menu" className="absolute right-0 top-9 z-50 w-60 bg-popover border border-border rounded-lg shadow-lg p-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); onEdit(concurso) }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-foreground rounded-md hover:bg-muted transition-colors"
                >
                  <Pencil className="h-3.5 w-3.5 text-muted-foreground" /> Editar
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); onDuplicate(concurso.id, concurso.name) }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-foreground rounded-md hover:bg-muted transition-colors"
                >
                  <Copy className="h-3.5 w-3.5 text-muted-foreground" /> Duplicar
                </button>
                {CONCURSO_CATALOG.some(templateHasTopics) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); onApplyTemplateTopics(concurso) }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-foreground rounded-md hover:bg-muted transition-colors"
                  >
                    <ListChecks className="h-3.5 w-3.5 text-muted-foreground" /> Aplicar tópicos de um modelo
                  </button>
                )}
                {!concurso.is_active && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); onActivate(concurso.id, concurso.name) }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-foreground rounded-md hover:bg-muted transition-colors"
                  >
                    <Star className="h-3.5 w-3.5 text-muted-foreground" /> Definir como ativo
                  </button>
                )}
                {concurso.is_active && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenuOpen(false); onViewEdital() }}
                    className="sm:hidden w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-foreground rounded-md hover:bg-muted transition-colors"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-muted-foreground" /> Ver edital
                  </button>
                )}
                <div className="border-t border-border my-1" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); onArchive(concurso.id, concurso.name) }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-foreground rounded-md hover:bg-muted transition-colors"
                >
                  <Archive className="h-3.5 w-3.5 text-muted-foreground" /> {concurso.is_archived ? "Desarquivar" : "Arquivar"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); onDelete(concurso.id, concurso.name) }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-destructive rounded-md hover:bg-destructive/10 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Excluir
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Mobile: status + data + local em linha secundária */}
      <p className="md:hidden col-span-2 pl-11 text-xs text-muted-foreground tabular-nums">
        {statusBadge.label} · {daysStr}
        {concurso.exam_location ? ` · ${concurso.exam_location}` : ""}
      </p>
    </div>
  )
}

// ─── Empty State ──────────────────────────────────────────────

function EmptyState({ onNew }: { onNew: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-8 text-center space-y-2 rounded-lg border border-border bg-card">
      <GraduationCap aria-hidden className="h-5 w-5 text-muted-foreground/70" />
      <h2 className="text-sm font-medium text-foreground">Nenhum concurso cadastrado</h2>
      <p className="text-[13px] text-muted-foreground max-w-sm">
        Cadastre o concurso que você está preparando para organizar edital, datas e ciclo.
      </p>
      <Button onClick={onNew} size="sm" className="mt-2">
        <Plus className="h-4 w-4" />
        Adicionar concurso
      </Button>
    </div>
  )
}

// ─── Main View ────────────────────────────────────────────────

export function ConcursosManagerView({ initialConcursos }: ConcursosManagerViewProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [concursos, setConcursos] = useState<ConcursoData[]>(initialConcursos)

  // Form Modal
  const [formOpen, setFormOpen] = useState(false)
  const [editingConcurso, setEditingConcurso] = useState<Partial<ConcursoData> | undefined>()
  const [isSaving, setIsSaving] = useState(false)

  // Delete Modal
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  // Aplicar tópicos de um modelo a concurso existente
  const [applyTopicsTarget, setApplyTopicsTarget] = useState<ConcursoData | null>(null)
  const [isApplyingTopics, setIsApplyingTopics] = useState(false)

  // Recarregar lista do servidor
  const refreshList = useCallback(() => {
    startTransition(async () => {
      const res = await getConcursosAction()
      if (res.success && res.concursos) {
        setConcursos(res.concursos)
      }
    })
  }, [])

  // Criar/Editar
  const handleSave = async (data: CreateConcursoInput) => {
    setIsSaving(true)
    try {
      let res
      
      // Criar um helper de timeout para evitar travamentos infinitos
      const withTimeout = <T,>(promise: Promise<T>, ms: number = 10000) => {
        let timeoutId: NodeJS.Timeout
        const timeoutPromise = new Promise<T>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error(`Timeout de ${ms}ms excedido.`)), ms)
        })
        return Promise.race([
          promise.finally(() => clearTimeout(timeoutId)),
          timeoutPromise
        ])
      }

      if (editingConcurso?.id) {
        res = await withTimeout(updateConcursoAction(editingConcurso.id, data))
        if (res.success && res.warning) toast.warning(res.warning)
        else if (res.success) toast.success("Concurso atualizado com sucesso!")
      } else {
        res = await withTimeout(createConcursoAction(data))
        if (res.success && res.warning) toast.warning(res.warning)
        else if (res.success) toast.success("Concurso criado! Ele já está ativo.")
      }
      
      if (res.success) {
        setFormOpen(false)
        setEditingConcurso(undefined)
        refreshList()
        router.refresh()
      } else {
        toast.error(res.error || "Erro ao salvar concurso (Servidor).")
      }
    } catch (err) {
      toast.error("Erro inesperado (Client): " + String(err))
    } finally {
      setIsSaving(false)
    }
  }

  const handleEdit = (c: ConcursoData) => {
    setEditingConcurso(c)
    setFormOpen(true)
  }

  const handleDuplicate = async (id: string, name: string) => {
    const res = await duplicateConcursoAction(id)
    if (res.success) {
      if (res.warning) toast.warning(res.warning)
      else toast.success(`"${name}" duplicado com sucesso!`)
      refreshList()
    } else {
      toast.error(res.error || "Erro ao duplicar.")
    }
  }

  const handleActivate = async (id: string, name: string) => {
    const res = await setActiveConcursoAction(id)
    if (res.success) {
      toast.success(`"${name}" definido como concurso ativo!`)
      refreshList()
      router.refresh()
    } else {
      toast.error(res.error || "Erro ao ativar concurso.")
    }
  }

const handleApplyTemplateTopics = async (
    concurso: ConcursoData,
    templateId: string,
    foreignLanguage: ForeignLanguageChoice,
  ) => {
    setIsApplyingTopics(true)
    try {
      const res = await applyConcursoTemplateTopicsAction(concurso.id, {
        template_id: templateId,
        foreign_language: foreignLanguage,
      })
      if (res.success) {
        const added = res.added ?? 0
        toast.success(
          added > 0
            ? `${pluralize(added, "tópico aplicado", "tópicos aplicados")} em "${concurso.name}". Seu progresso foi mantido.`
            : `"${concurso.name}" já tinha todos os tópicos do modelo. Nada foi duplicado.`,
        )
        if (res.warning) toast.warning(res.warning)
        setApplyTopicsTarget(null)
        refreshList()
        router.refresh()
      } else {
        toast.error(res.error || "Erro ao aplicar os tópicos do modelo.")
      }
    } finally {
      setIsApplyingTopics(false)
    }
  }

  const handleArchive = async (id: string, name: string) => {
    const res = await archiveConcursoAction(id)
    if (res.success) {
      toast.success(`"${name}" arquivado.`)
      refreshList()
    } else {
      toast.error(res.error || "Erro ao arquivar.")
    }
  }

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return
    setIsDeleting(true)
    try {
      const res = await deleteConcursoAction(deleteTarget.id)
      if (res.success) {
        toast.success(`"${deleteTarget.name}" excluído.`)
        setDeleteTarget(null)
        refreshList()
        router.refresh()
      } else {
        toast.error(res.error || "Erro ao excluir.")
      }
    } finally {
      setIsDeleting(false)
    }
  }

  const activeConcursos = concursos.filter(c => !c.is_archived)
  const archivedConcursos = concursos.filter(c => c.is_archived)
  const activeCount = concursos.filter(c => c.is_active).length

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="type-h3 text-foreground">Meus concursos</h2>
          <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
            {concursos.length === 0
              ? "Nenhum concurso cadastrado ainda."
              : `${pluralize(activeConcursos.length, "concurso", "concursos")} • ${pluralize(activeCount, "ativo", "ativos")}`
            }
          </p>
        </div>
        <Button
          onClick={() => { setEditingConcurso(undefined); setFormOpen(true) }}
          className="w-full sm:w-auto"
          disabled={isPending}
        >
          <Plus className="h-4 w-4" />
          Novo concurso
        </Button>
      </div>

      {/* Lista Vazia */}
      {activeConcursos.length === 0 && archivedConcursos.length === 0 && (
        <EmptyState onNew={() => { setEditingConcurso(undefined); setFormOpen(true) }} />
      )}

      {/* Grid de Concursos Ativos */}
      {activeConcursos.length > 0 && (
        <div>
          <div className="rounded-lg border border-border bg-card divide-y divide-border">
            <div className="type-label hidden lg:grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_110px_170px_150px] gap-x-4 border-l-2 border-l-transparent bg-muted/40 px-4 py-2">
              <span>Concurso</span>
              <span>Cargo · banca</span>
              <span>Status</span>
              <span>Prova</span>
              <span className="text-right">Ações</span>
            </div>
            {activeConcursos.map(c => (
              <ConcursoCard
                key={c.id}
                concurso={c}
                onEdit={handleEdit}
                onDuplicate={handleDuplicate}
                onActivate={handleActivate}
                onArchive={handleArchive}
                onDelete={(id, name) => setDeleteTarget({ id, name })}
                onViewEdital={() => router.push("/edital")}
                onApplyTemplateTopics={setApplyTopicsTarget}
              />
            ))}
          </div>
        </div>
      )}

      {/* Arquivados */}
      {archivedConcursos.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Archive className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-[13px] font-semibold text-foreground">
              Arquivados <span className="font-normal text-muted-foreground tabular-nums">· {archivedConcursos.length}</span>
            </h2>
          </div>
          <div className="rounded-lg border border-border bg-card divide-y divide-border">
            {archivedConcursos.map(c => (
              <ConcursoCard
                key={c.id}
                concurso={c}
                onEdit={handleEdit}
                onDuplicate={handleDuplicate}
                onActivate={handleActivate}
                onArchive={handleArchive}
                onDelete={(id, name) => setDeleteTarget({ id, name })}
                onViewEdital={() => router.push("/edital")}
                onApplyTemplateTopics={setApplyTopicsTarget}
              />
            ))}
          </div>
        </div>
      )}

      {/* P4: catálogo de modelos de concurso — Fase 2 estética: DEPOIS da lista do usuário (antes abria a tela e empurrava os concursos dele para baixo) */}
      <section aria-label="Catálogo de concursos" className="space-y-3">
        <div>
          <h3 className="text-[13px] font-semibold text-foreground">Catálogo de concursos</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Comece de um modelo com as disciplinas (e os tópicos, quando o modelo traz) do edital já vinculados, sem misturar com os seus outros concursos.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {CONCURSO_CATALOG.map((template) => (
            <div
              key={template.id}
              className={`flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-4 ${
                // Fase 3 estética (frente E): modelo único ocupava 1/3 da grade e
                // deixava o resto vazio; sozinho, ele atravessa a linha e distribui
                // cabeçalho, disciplinas e ação na horizontal (desktop).
                CONCURSO_CATALOG.length === 1
                  ? "sm:col-span-2 xl:col-span-3 lg:flex-row lg:items-center lg:gap-5"
                  : ""
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="relative w-8 h-8 rounded-md flex items-center justify-center shrink-0 overflow-hidden border border-border bg-muted text-muted-foreground">
                  <RenderConcursoIcon iconKey={template.icon} className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="min-w-0">
                  <h4 className="font-medium text-sm text-foreground">{template.name}</h4>
                  <p className="text-xs text-muted-foreground">
                    {template.role} · {template.banca} · {template.sourceLabel}
                  </p>
                </div>
              </div>
              <div className="lg:flex-1">
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {pluralize(template.disciplines.length, "disciplina", "disciplinas")}: {template.disciplines.join(" · ")}
                </p>
                {templateHasTopics(template) && (
                  <p className="text-xs text-muted-foreground leading-relaxed mt-1">
                    {pluralize(countTemplateTopics(template, template.defaultForeignLanguage ?? null), "tópico do edital", "tópicos do edital")} já vêm no modelo
                    {template.topicsSource ? ` (${template.topicsSource.label})` : ""}.
                  </p>
                )}
              </div>
              <Button
                size="sm"
                className={`mt-auto w-full shrink-0 sm:w-auto sm:self-start ${
                  CONCURSO_CATALOG.length === 1 ? "lg:mt-0 lg:self-center" : ""
                }`}
                disabled={isPending}
                onClick={() => {
                  setEditingConcurso({
                    name: template.name,
                    role: template.role,
                    banca: template.banca,
                    icon: template.icon,
                    template_id: template.id,
                    foreign_language: template.defaultForeignLanguage ?? "Inglês",
                  })
                  setFormOpen(true)
                }}
              >
                <Plus className="h-4 w-4" />
                Usar modelo
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Badge de loading */}
      {isPending && (
        <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Atualizando...
        </div>
      )}

      {/* Modais */}
      <ConcursoFormModal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditingConcurso(undefined) }}
        onSave={handleSave}
        initial={editingConcurso ?? {}}
        isSaving={isSaving}
      />

      <ApplyTemplateTopicsDialog
        concurso={applyTopicsTarget}
        onClose={() => setApplyTopicsTarget(null)}
        onApply={handleApplyTemplateTopics}
        isApplying={isApplyingTopics}
      />

      <DeleteConfirmModal
        open={Boolean(deleteTarget)}
        name={deleteTarget?.name || ""}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
        isLoading={isDeleting}
      />
    </div>
  )
}
