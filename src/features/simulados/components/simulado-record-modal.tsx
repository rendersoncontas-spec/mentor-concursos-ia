"use client"

import { useCallback, useEffect, useMemo, useState } from "react"

import {
  Calculator,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Timer,
  Trash2,
  X,
} from "lucide-react"
import { toast } from "sonner"

import {
  accuracyOf,
  aggregateSubjects,
  computeNetScore,
  computeWeightedResult,
  hasWeightedSubjects,
  netAccuracyOf,
  SIMULADO_SOURCES,
  wrongsOf,
} from "@/application/simulados/simulado-stats.service"
import type { SimuladoQuickTemplate } from "@/application/simulados/simulado-quick-template"
import type { SimuladoRecord, SimuladoRecordInput, SimuladoRecordSource } from "@/domain/simulados/types"
import { DisciplineSelector } from "@/components/shared/discipline-selector"
import { useSimuladosActions } from "@/features/simulados/simulados-actions"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { pluralize, pluralWord } from "@/lib/plural"
import { todayKeyInSaoPaulo } from "@/lib/sao-paulo"
import { cn } from "@/lib/utils"

type EntryMode = "GERAL" | "DETALHADO"

interface SubjectRow {
  key: string
  disciplineId: string | null
  disciplineName: string
  questionsCount: number
  correctCount: number
  blankCount: number
  /** Peso digitado como texto ("1", "1,5") — preserva a vírgula enquanto digita. */
  weightText: string
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing?: SimuladoRecord | null
  /** Lançamento rápido: estrutura do último simulado do aluno (sem resultado). */
  template?: SimuladoQuickTemplate | null
  onSaved: () => void
}

const EXAM_BOARD_OPTIONS = [
  { value: "CEBRASPE", label: "CEBRASPE" },
  { value: "FCC", label: "FCC" },
  { value: "FGV", label: "FGV" },
  { value: "VUNESP", label: "VUNESP" },
  { value: "FUMARC", label: "FUMARC" },
  { value: "FUNDEP", label: "FUNDEP" },
  { value: "IBFC", label: "IBFC" },
  { value: "Instituto AOCP", label: "Instituto AOCP" },
  { value: "CETAP", label: "CETAP" },
  { value: "Consulplan", label: "Consulplan" },
  { value: "OUTRO", label: "Outra banca..." },
]

function parseDurationToSeconds(text: string): number | null {
  const t = text.trim()
  if (!t) return null
  const parts = t.split(":").map((p) => p.trim())
  if (parts.some((p) => p !== "" && !/^\d+$/.test(p))) return null
  if (parts.length === 3) {
    const h = Number(parts[0] ?? 0)
    const m = Number(parts[1] ?? 0)
    const s = Number(parts[2] ?? 0)
    return h * 3600 + m * 60 + s
  }
  if (parts.length === 2) {
    const m = Number(parts[0] ?? 0)
    const s = Number(parts[1] ?? 0)
    return m * 60 + s
  }
  const only = Number(parts[0] ?? 0)
  return only * 60
}

function secondsToDuration(total: number | null): string {
  if (total === null || !Number.isFinite(total)) return ""
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = Math.floor(total % 60)
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

/**
 * Decimal pt-BR digitado ("1,5", "72,5", "10.000,5") → número.
 * Vazio = null (não informado); texto inválido = NaN (a validação avisa).
 */
function parsePtBrDecimal(text: string): number | null {
  const t = text.trim().replace(/\s+/g, "")
  if (!t) return null
  // Milhar pt-BR primeiro: "10.000" é dez mil, não 10; "1.5" continua 1,5.
  if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."))
  if (!/^-?\d+(?:[.,]\d+)?$/.test(t)) return Number.NaN
  const normalized = t.replace(",", ".")
  return Number(normalized)
}

/** Número → texto pt-BR para exibição (72.5 → "72,5"; 100 → "100"). */
function formatPtBrDecimal(value: number, minimumFractionDigits = 0, maximumFractionDigits = 2): string {
  return value.toLocaleString("pt-BR", { minimumFractionDigits, maximumFractionDigits })
}

/** Número gravado → texto do campo, já com vírgula (1.5 → "1,5"). */
function formatInputDecimal(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 4 })
}

/**
 * G2.10: id do registro gerado ao abrir o formulário de um NOVO simulado. Se o
 * envio falhar por rede depois de o servidor já ter salvo, o reenvio usa o
 * mesmo id e atualiza o mesmo registro em vez de criar um segundo.
 */
function newRequestId(): string | undefined {
  try {
    return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : undefined
  } catch {
    return undefined
  }
}

// Fase 4C: remount por abertura+registro (key) em vez de preencher o
// formulário com setState em efeito — reabrir nasce limpo (ou com os
// dados do registro em edição) e trocar o registro com o modal aberto
// também reconstrói. O efeito interno só busca as disciplinas.
export function SimuladoRecordModal(props: Props) {
  return (
    <SimuladoRecordModalContent
      key={props.open ? `aberto-${props.editing?.id ?? (props.template ? "rapido" : "novo")}` : "fechado"}
      {...props}
    />
  )
}

function SimuladoRecordModalContent({ open, onOpenChange, editing, template, onSaved }: Props) {
  const actions = useSimuladosActions()
  // Rápido só vale para registro novo; edição sempre manda nos dados.
  const quick = editing ? null : (template ?? null)
  // Banca gravada fora da lista (personalizada) volta como "Outra banca".
  const rawExamBoard = editing?.exam_board || quick?.examBoard || ""
  const rawExamBoardCustom = editing?.exam_board_custom || quick?.examBoardCustom || ""
  const knownExamBoard = EXAM_BOARD_OPTIONS.some((opt) => opt.value === rawExamBoard)
  const [name, setName] = useState(editing?.name ?? quick?.name ?? "")
  const [examName, setExamName] = useState(editing?.examName || quick?.examName || "")
  const [roleName, setRoleName] = useState(editing?.roleName || quick?.roleName || "")
  // G2.10: "hoje" em São Paulo — toISOString() é UTC e, depois das 21h, sugeria a data de amanhã.
  // No rápido a data também nasce hoje (editável), nunca a do anterior.
  const [simuladoDate, setSimuladoDate] = useState(
    () => editing?.simuladoDate || quick?.simuladoDate || todayKeyInSaoPaulo(),
  )
  // Idempotência (fase 2/G2.10): um requestId por abertura do formulário
  // novo — duplo clique/reenvio atualiza o mesmo registro, não duplica.
  const [requestId] = useState<string | undefined>(() =>
    editing ? undefined : newRequestId(),
  )
  // Sem fonte/banca assumidas: formulário em branco pede a escolha do aluno
  // (o site é para qualquer concurso); no rápido vem a do último dele.
  const [source, setSource] = useState<SimuladoRecordSource | "">(editing?.source ?? quick?.source ?? "")
  const [sourceCustom, setSourceCustom] = useState(editing?.sourceCustom || quick?.sourceCustom || "")
  const [timeText, setTimeText] = useState(() =>
    editing ? secondsToDuration(editing.timeSpentSeconds) : "",
  )
  const [notes, setNotes] = useState(editing?.notes || "")
  const [scoringRule, setScoringRule] = useState<"PERCENTUAL" | "CEBRASPE" | "PENALIZACAO" | "PERSONALIZADO">(
    editing?.scoringRule ?? quick?.scoringRule ?? "PERCENTUAL",
  )
  const [penaltyScore, setPenaltyScore] = useState(() => {
    const value = editing ? editing.penaltyScore : (quick?.penaltyScore ?? null)
    return value !== null && value !== undefined ? formatInputDecimal(value) : ""
  })
  const [penaltyPerWrong, setPenaltyPerWrong] = useState(() => {
    const value = editing ? editing.penaltyPerWrong : quick?.penaltyPerWrong
    return value !== null && value !== undefined ? String(value) : "1"
  })
  // Nota máxima / de corte opcionais, como texto pt-BR (vazio = não informado).
  const [maxScoreText, setMaxScoreText] = useState(() => {
    const value = editing?.maxScore ?? quick?.maxScore ?? ""
    return value === "" || value === null ? "" : formatInputDecimal(value)
  })
  const [cutoffScoreText, setCutoffScoreText] = useState(() => {
    const value = editing?.cutoffScore ?? quick?.cutoffScore ?? ""
    return value === "" || value === null ? "" : formatInputDecimal(value)
  })
  const [examBoard, setExamBoard] = useState<string>(
    rawExamBoard && !knownExamBoard ? "OUTRO" : rawExamBoard,
  )
  const [examBoardCustom, setExamBoardCustom] = useState(
    rawExamBoard && !knownExamBoard ? rawExamBoardCustom || rawExamBoard : rawExamBoardCustom,
  )

  // MODO DE ENTRADA DO RESULTADO
  const [entryMode, setEntryMode] = useState<EntryMode>(() =>
    editing && editing.subjects.length > 0 ? "DETALHADO" : (quick?.entryMode ?? "GERAL"),
  )

  // MODO GERAL: lançamento direto dos totais. No rápido só o total de
  // questões vem do anterior; acertos/brancos nascem zerados.
  const [totalQuestions, setTotalQuestions] = useState(editing?.totalQuestions ?? quick?.totalQuestions ?? 0)
  const [totalCorrect, setTotalCorrect] = useState(editing?.totalCorrect ?? 0)
  const [totalBlank, setTotalBlank] = useState(editing?.totalBlank ?? 0)

  // MODO DETALHADO: resultados por matéria (fonte principal). No rápido as
  // matérias/questões/pesos vêm do anterior, acertos/brancos zerados.
  const [subjects, setSubjects] = useState<SubjectRow[]>(() =>
    editing
      ? editing.subjects.map((subject, i) => ({
          key: `s-${i}-${subject.disciplineName}`,
          disciplineId: subject.disciplineId,
          disciplineName: subject.disciplineName,
          questionsCount: subject.questionsCount,
          correctCount: subject.correctCount,
          blankCount: subject.blankCount,
          weightText: formatInputDecimal(subject.weight ?? 1),
        }))
      : (quick?.subjects.map((subject, i) => ({
          key: `s-${i}-${subject.disciplineName}`,
          disciplineId: subject.disciplineId,
          disciplineName: subject.disciplineName,
          questionsCount: subject.questionsCount,
          correctCount: 0,
          blankCount: 0,
          weightText: formatInputDecimal(subject.weight),
        })) ?? []),
  )
  const [disciplines, setDisciplines] = useState<{ id: string; name: string; area: string | null }[]>([])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    actions
      .getFormDisciplines()
      .then((res) => {
        if (!cancelled && res.data) setDisciplines(res.data)
      })
      .catch(() => {
        // G2.21: sem a lista de matérias o formulário continua utilizável
        // (resultado geral ou matéria personalizada) — sem promessa rejeitada solta.
      })
    return () => {
      cancelled = true
    }
  }, [open, actions])

  // ▸ RESULTADO CALCULADO DINAMICAMENTE (fonte única de verdade na UI) ------
  // No modo DETALHADO: derivado das matérias.
  // No modo GERAL: lançado diretamente (erros derivados).
  // Inclui pontuação líquida quando a regra CEBRASPE está ativa.
  const computed = useMemo(() => {
    let base
    if (entryMode === "DETALHADO") {
      base = aggregateSubjects(
        subjects.map((s) => ({
          questionsCount: s.questionsCount,
          correctCount: s.correctCount,
          wrongCount: 0, // erros por matéria derivados abaixo
          blankCount: s.blankCount,
        }))
      )
    } else {
      const wrong = wrongsOf(totalQuestions, totalCorrect, totalBlank)
      base = {
        totalQuestions,
        totalCorrect,
        totalWrong: wrong,
        totalBlank,
        accuracy: accuracyOf(totalCorrect, totalQuestions),
      }
    }
    // Corrige erros no modo detalhado (agregados de cada matéria)
    if (entryMode === "DETALHADO") {
      base = {
        ...base,
        totalWrong: subjects.reduce(
          (acc, s) => acc + Math.max(0, s.questionsCount - s.correctCount - s.blankCount),
          0
        ),
      }
    }
    // Pontuação líquida (CEBRASPE)
    const isCebraspe = scoringRule === "CEBRASPE"
    const netScore = isCebraspe
      ? computeNetScore({
          totalCorrect: base.totalCorrect,
          totalWrong: base.totalWrong,
          scoringRule,
          penaltyPerWrong: Number(penaltyPerWrong) || 1,
        })
      : null
    const netAccuracy = netScore !== null ? netAccuracyOf(netScore, base.totalQuestions) : null
    return { ...base, netScore, netAccuracy }
  }, [entryMode, subjects, totalQuestions, totalCorrect, totalBlank, scoringRule, penaltyPerWrong])

  // ▸ NOTA PONDERADA / MÁXIMA / CORTE (ao vivo, mesma conta do servidor) ---
  const maxScore = parsePtBrDecimal(maxScoreText)
  const cutoffScore = parsePtBrDecimal(cutoffScoreText)
  const validMaxScore =
    maxScore !== null && Number.isFinite(maxScore) && maxScore > 0 && maxScore <= 10000 ? maxScore : null
  const validCutoffScore =
    cutoffScore !== null &&
    Number.isFinite(cutoffScore) &&
    cutoffScore >= 0 &&
    validMaxScore !== null &&
    cutoffScore <= validMaxScore
      ? cutoffScore
      : null

  const weightedSubjects = useMemo(
    () =>
      entryMode === "DETALHADO"
        ? subjects.map((s) => ({
            disciplineId: s.disciplineId,
            disciplineName: s.disciplineName,
            questionsCount: s.questionsCount,
            correctCount: s.correctCount,
            wrongCount: Math.max(0, s.questionsCount - s.correctCount - s.blankCount),
            blankCount: s.blankCount,
            accuracy: accuracyOf(s.correctCount, s.questionsCount),
            weight: parsePtBrDecimal(s.weightText) ?? Number.NaN,
          }))
        : [],
    [entryMode, subjects]
  )
  const hasWeightDifferentFromOne = hasWeightedSubjects(weightedSubjects)
  const weightedResult = computeWeightedResult({
    subjects: weightedSubjects,
    scoringRule,
    penaltyPerWrong: Number(penaltyPerWrong) || 1,
    accuracy: computed.accuracy,
    totalCorrect: computed.totalCorrect,
    totalQuestions: computed.totalQuestions,
    maxScore: validMaxScore,
    cutoffScore: validCutoffScore,
  })
  const showWeighted =
    computed.totalQuestions > 0 &&
    (hasWeightDifferentFromOne || validMaxScore !== null) &&
    weightedResult.weightedAccuracy !== null
  const cutoffDifference =
    validCutoffScore !== null && weightedResult.weightedScore !== null
      ? Math.round((weightedResult.weightedScore - validCutoffScore) * 100) / 100
      : null
  let cutoffDifferenceText: string | null = null
  if (cutoffDifference !== null && validCutoffScore !== null) {
    if (cutoffDifference > 0) {
      cutoffDifferenceText = `acima do corte por ${formatPtBrDecimal(cutoffDifference, 1)} (corte ${formatPtBrDecimal(validCutoffScore)})`
    } else if (cutoffDifference < 0) {
      cutoffDifferenceText = `${pluralWord(Math.abs(cutoffDifference), "falta", "faltam")} ${formatPtBrDecimal(Math.abs(cutoffDifference), 1)} para o corte (corte ${formatPtBrDecimal(validCutoffScore)})`
    } else {
      cutoffDifferenceText = `exatamente no corte (corte ${formatPtBrDecimal(validCutoffScore)})`
    }
  }

  // Validação espelhando o servidor: peso > 0 e ≤ 10; máxima > 0 e ≤ 10.000;
  // corte exige máxima e não passa dela.
  let maxCutoffError: string | null = null
  if (maxScore !== null && (!Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 10000)) {
    maxCutoffError = "Informe uma nota máxima válida, maior que 0 e no máximo 10.000."
  } else if (cutoffScore !== null && maxScore === null) {
    maxCutoffError = "Informe a nota máxima para usar a nota de corte."
  } else if (cutoffScore !== null && !Number.isFinite(cutoffScore)) {
    maxCutoffError = "Informe uma nota de corte válida."
  } else if (cutoffScore !== null && cutoffScore < 0) {
    maxCutoffError = "A nota de corte não pode ser negativa."
  } else if (cutoffScore !== null && validMaxScore !== null && cutoffScore > validMaxScore) {
    maxCutoffError = `A nota de corte não pode ser maior que a nota máxima (${formatPtBrDecimal(validMaxScore)}).`
  }
  const invalidWeightSubject =
    entryMode === "DETALHADO"
      ? subjects.find((s) => {
          const weight = parsePtBrDecimal(s.weightText)
          return weight === null || !Number.isFinite(weight) || weight <= 0 || weight > 10
        })
      : undefined
  const weightedError: string | null = invalidWeightSubject
    ? `O peso de "${invalidWeightSubject.disciplineName}" deve ser maior que 0 e no máximo 10. Use 1 para o peso padrão.`
    : maxCutoffError

  // IDs de disciplinas já adicionadas (evita duplicação no seletor)
  const excludedDisciplineIds = useMemo(
    () => subjects.map((s) => s.disciplineId).filter((id): id is string => id !== null),
    [subjects]
  )

  const addSubject = useCallback(
    (disc: { id: string | null; name: string }) => {
      const disciplineName = disc.name.trim()
      if (!disciplineName) return
      if (subjects.some((s) => s.disciplineName.toLowerCase() === disciplineName.toLowerCase())) {
        toast.error("Esta matéria já foi adicionada.")
        return
      }
      setSubjects((prev) => [
        ...prev,
        {
          key: `s-${Date.now()}-${disciplineName}`,
          disciplineId: disc.id,
          disciplineName,
          questionsCount: 0,
          correctCount: 0,
          blankCount: 0,
          weightText: "1",
        },
      ])
    },
    [subjects]
  )

  const updateSubject = useCallback((key: string, patch: Partial<SubjectRow>) => {
    setSubjects((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)))
  }, [])

  const removeSubject = useCallback((key: string) => {
    setSubjects((prev) => prev.filter((s) => s.key !== key))
  }, [])

  const handleSave = async () => {
    // G1.16: trava de reentrância — duplo Enter criava dois registros.
    if (submitting) return
    if (!name.trim()) {
      toast.error("Informe o nome do simulado.")
      return
    }
    if (!simuladoDate) {
      toast.error("Informe a data do simulado.")
      return
    }
    if (simuladoDate > todayKeyInSaoPaulo()) {
      toast.error("A data do simulado não pode estar no futuro.")
      return
    }
    if (!source) {
      toast.error("Selecione a fonte do simulado.")
      return
    }
    if (source === "OUTRO" && !sourceCustom.trim()) {
      toast.error("Informe qual é a fonte do simulado.")
      return
    }
    if (!examBoard) {
      toast.error("Selecione a banca do simulado.")
      return
    }
    if (examBoard === "OUTRO" && !examBoardCustom.trim()) {
      toast.error("Informe qual é a banca do simulado.")
      return
    }

    if (weightedError) {
      toast.error(weightedError)
      return
    }

    const useMode = entryMode
    const finalTotals = computed

    if (useMode === "DETALHADO") {
      if (subjects.length === 0) {
        toast.error("Adicione pelo menos uma matéria ou use o modo resultado geral.")
        return
      }
      if (finalTotals.totalQuestions <= 0) {
        toast.error("Informe as questões das matérias.")
        return
      }
      const badSubject = subjects.find(
        (s) =>
          s.questionsCount > 0 &&
          (s.correctCount + s.blankCount > s.questionsCount || s.correctCount < 0 || s.blankCount < 0)
      )
      if (badSubject) {
        toast.error(
          `A matéria "${badSubject.disciplineName}" tem acertos + brancos maior que o total de questões.`
        )
        return
      }
      const zeroSubject = subjects.find((s) => s.questionsCount === 0)
      if (zeroSubject) {
        toast.error(`A matéria "${zeroSubject.disciplineName}" está com 0 questões.`)
        return
      }
    } else {
      if (finalTotals.totalQuestions <= 0) {
        toast.error("O simulado precisa ter pelo menos 1 questão.")
        return
      }
      if (finalTotals.totalCorrect + finalTotals.totalWrong + finalTotals.totalBlank !== finalTotals.totalQuestions) {
        toast.error("Acertos + erros + brancos deve ser igual ao total de questões.")
        return
      }
    }

    const timeSpentSeconds = parseDurationToSeconds(timeText)
    if (timeText.trim() && timeSpentSeconds === null) {
      toast.error("Tempo gasto inválido. Use o formato HH:MM:SS.")
      return
    }

    setSubmitting(true)
    try {
      const input: SimuladoRecordInput = {
        id: editing ? editing.id : undefined,
        requestId: editing ? undefined : requestId,
        name: name.trim(),
        examName: examName.trim(),
        roleName: roleName.trim(),
        simuladoDate,
        source,
        sourceCustom: source === "OUTRO" ? sourceCustom : undefined,
        exam_board: examBoard === "OUTRO" ? examBoardCustom : examBoard,
        exam_board_custom: examBoard === "OUTRO" ? examBoardCustom : null,
        totalQuestions: finalTotals.totalQuestions,
        totalCorrect: finalTotals.totalCorrect,
        totalWrong: finalTotals.totalWrong,
        totalBlank: finalTotals.totalBlank,
        timeSpentSeconds,
        notes: notes.trim() || null,
        scoringRule,
        penaltyPerWrong: scoringRule === "CEBRASPE" ? Number(penaltyPerWrong) || 1 : null,
        penaltyScore:
          scoringRule === "PENALIZACAO" || scoringRule === "PERSONALIZADO"
            ? parsePtBrDecimal(penaltyScore)
            : null,
        maxScore,
        cutoffScore,
        subjects:
          useMode === "DETALHADO"
            ? subjects.map((s) => ({
                disciplineId: s.disciplineId,
                disciplineName: s.disciplineName,
                questionsCount: s.questionsCount,
                correctCount: s.correctCount,
                wrongCount: Math.max(0, s.questionsCount - s.correctCount - s.blankCount),
                blankCount: s.blankCount,
                weight: parsePtBrDecimal(s.weightText) ?? 1,
              }))
            : [],
      }
      const res = await actions.saveRecord(input)
      if (res.error || !res.data) {
        toast.error(res.error ?? "Erro ao salvar simulado.")
        return
      }
      if (res.warning) {
        toast.warning(res.warning)
      } else {
        toast.success(editing ? "Simulado atualizado!" : "Simulado registrado com sucesso!")
      }
      onOpenChange(false)
      onSaved()
    } catch {
      toast.error("Erro inesperado ao salvar simulado.")
    } finally {
      setSubmitting(false)
    }
  }

  // Fase 4C: rodapé sem ternários aninhados.
  let footerSummary = "Nenhum resultado informado"
  if (entryMode === "DETALHADO" && subjects.length > 0) {
    footerSummary = `${pluralize(subjects.length, "matéria", "matérias")} • ${pluralize(computed.totalQuestions, "questão", "questões")} • ${pluralize(computed.totalCorrect, "acerto", "acertos")}`
  } else if (computed.totalQuestions > 0) {
    footerSummary = `${pluralize(computed.totalQuestions, "questão", "questões")} • ${pluralize(computed.totalCorrect, "acerto", "acertos")}`
  }
  let saveLabel = "Salvar simulado"
  if (submitting) saveLabel = "Salvando..."
  else if (editing) saveLabel = "Salvar alterações"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90dvh] flex flex-col p-0 gap-0 overflow-hidden">
        {/* CABEÇALHO */}
        <div className="p-4 sm:p-5 border-b bg-muted/20">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-primary" />
              {editing ? "Editar Simulado" : "Registrar Simulado"}
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground mt-1">
            Registre o resultado de um simulado que você fez fora do NomeIA.
          </p>
          {quick && (
            <p className="mt-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground">
              <span className="font-semibold">Lançamento rápido:</span> estrutura do seu último
              simulado já preenchida, com a data de hoje. Só informe acertos e brancos — tudo
              continua editável antes de salvar.
            </p>
          )}
        </div>

        {/* CORPO */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* ── DADOS DO SIMULADO ─────────────────────────────────────── */}
          <div className="space-y-3">
            <span className="text-[13px] font-semibold text-foreground block">
              Dados do Simulado
            </span>
            <div>
              <Label htmlFor="sim-name" className="text-xs font-semibold">
                Nome do Simulado *
              </Label>
              <Input
                id="sim-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: 2º Simulado Receita Federal"
                className="mt-1"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="sim-exam" className="text-xs font-semibold">
                  Concurso
                </Label>
                <Input
                  id="sim-exam"
                  value={examName}
                  onChange={(e) => setExamName(e.target.value)}
                  placeholder="Ex: Receita Federal"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="sim-role" className="text-xs font-semibold">
                  Cargo
                </Label>
                <Input
                  id="sim-role"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Ex: Auditor Fiscal"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="sim-date" className="text-xs font-semibold">
                  Data *
                </Label>
                <Input
                  id="sim-date"
                  type="date"
                  value={simuladoDate}
                  max={todayKeyInSaoPaulo()}
                  onChange={(e) => setSimuladoDate(e.target.value)}
                  className="mt-1"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="sim-source" className="text-xs font-semibold">Fonte</Label>
                <Select value={source} onValueChange={(v) => setSource(v as SimuladoRecordSource)}>
                  <SelectTrigger id="sim-source" className="mt-1">
                    <SelectValue placeholder="Selecione a fonte" />
                  </SelectTrigger>
                  <SelectContent>
                    {SIMULADO_SOURCES.map((s) => (
                      <SelectItem key={s.value} value={s.value}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
{source === "OUTRO" && (
                <div>
                  <Label htmlFor="sim-source-custom" className="text-xs font-semibold">
                    Qual fonte?
                  </Label>
                  <Input
                    id="sim-source-custom"
                    value={sourceCustom}
                    onChange={(e) => setSourceCustom(e.target.value)}
                    placeholder="Ex: Curso Preparatório X"
                    className="mt-1"
                  />
                </div>
              )}
              <div>
                <Label htmlFor="sim-banca" className="text-xs font-semibold">Banca</Label>
                <Select value={examBoard} onValueChange={(v) => setExamBoard(v as string)}>
                  <SelectTrigger id="sim-banca" className="mt-1">
                    <SelectValue placeholder="Selecione a banca" />
                  </SelectTrigger>
                  <SelectContent>
                    {EXAM_BOARD_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {examBoard === "OUTRO" && (
                <div>
                  <Label htmlFor="sim-banca-custom" className="text-xs font-semibold">
                    Qual banca?
                  </Label>
                  <Input
                    id="sim-banca-custom"
                    value={examBoardCustom}
                    onChange={(e) => setExamBoardCustom(e.target.value)}
                    placeholder="Ex: Outra banca"
                    className="mt-1"
                  />
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="sim-time" className="text-xs font-semibold">
                  Tempo gasto (opcional)
                </Label>
                <div className="relative mt-1">
                  <Timer className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    id="sim-time"
                    value={timeText}
                    onChange={(e) => setTimeText(e.target.value)}
                    placeholder="HH:MM:SS — ex: 02:15:30"
                    className="pl-9 tabular-nums"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ── RESULTADO ─────────────────────────────────────────────── */}
          <div className="space-y-4 pt-3 border-t">
            <span className="text-[13px] font-semibold text-foreground block">
              Resultado
            </span>

            {/* ESCOLHA DO MODO */}
            <div role="group" aria-label="Como lançar o resultado" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={entryMode === "GERAL"}
                onClick={() => setEntryMode("GERAL")}
                className={cn(
                  "text-left p-3 rounded-xl border transition-all",
                  entryMode === "GERAL"
                    ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                    : "border-input hover:border-primary/40"
                )}
              >
                <span className="text-xs font-semibold flex items-center gap-1.5">
                  <Calculator className="h-3.5 w-3.5" /> Resultado geral
                </span>
                <span className="text-xs text-muted-foreground block mt-0.5">
                  Lance apenas os números finais da prova.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={entryMode === "DETALHADO"}
                onClick={() => setEntryMode("DETALHADO")}
                className={cn(
                  "text-left p-3 rounded-xl border transition-all",
                  entryMode === "DETALHADO"
                    ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                    : "border-input hover:border-primary/40"
                )}
              >
                <span className="text-xs font-semibold flex items-center gap-1.5">
                  <ClipboardList className="h-3.5 w-3.5" /> Detalhar por matéria
                </span>
                <span className="text-xs text-muted-foreground block mt-0.5">
                  Estatísticas mais completas por matéria.
                </span>
              </button>
            </div>

            {/* MODO GERAL: lançamento direto */}
            {entryMode === "GERAL" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <Label htmlFor="sim-questions" className="text-xs font-semibold">
                      Questões *
                    </Label>
                    <Input
                      id="sim-questions"
                      type="number"
                      min={1}
                      value={totalQuestions || ""}
                      onChange={(e) => setTotalQuestions(Number(e.target.value) || 0)}
                      className="mt-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <Label htmlFor="sim-correct" className="text-xs font-semibold">
                      Acertos
                    </Label>
                    <Input
                      id="sim-correct"
                      type="number"
                      min={0}
                      value={totalCorrect || ""}
                      onChange={(e) => {
                        const correct = Number(e.target.value) || 0
                        setTotalCorrect(correct)
                      }}
                      className="mt-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <Label htmlFor="sim-blank" className="text-xs font-semibold">
                      Em branco
                    </Label>
                    <Input
                      id="sim-blank"
                      type="number"
                      min={0}
                      value={totalBlank || ""}
                      onChange={(e) => setTotalBlank(Number(e.target.value) || 0)}
                      className="mt-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <Label htmlFor="sim-wrong" className="text-xs font-semibold text-muted-foreground">Erros (auto)</Label>
                    {/* G2.21: <output> (valor calculado) associado ao rótulo — antes era um div sem nome. */}
                    <output id="sim-wrong" className="mt-1 h-9 flex items-center px-3 rounded-lg border bg-muted/40 tabular-nums text-sm font-semibold">
                      {computed.totalWrong}
                    </output>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Erros são calculados automaticamente: questões − acertos − em branco.
                </p>
              </div>
            )}

            {/* MODO DETALHADO: matérias como fonte principal */}
            {entryMode === "DETALHADO" && (
              <div className="space-y-3">
                <DisciplineSelector
                  disciplines={disciplines}
                  excludedIds={excludedDisciplineIds}
                  buttonLabel="+ Adicionar matéria"
                  placeholder="Buscar matéria..."
                  onSelect={(disc) => addSubject({ id: disc.id, name: disc.name })}
                  onAddCustom={(name) => addSubject({ id: null, name })}
                />

                {subjects.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic">
                    Adicione os resultados das matérias para calcular seu desempenho.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="type-label hidden sm:grid sm:grid-cols-[minmax(0,1fr)_repeat(3,72px)_64px_40px] lg:grid-cols-[minmax(0,1fr)_repeat(3,90px)_70px_40px] gap-2 px-2">
                      <span>Matéria</span>
                      <span className="text-center">Questões</span>
                      <span className="text-center">Acertos</span>
                      <span className="text-center">Brancos</span>
                      <span className="text-center">Peso</span>
                      <span />
                    </div>
                    <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                      {subjects.map((s) => {
                        const subAcc = accuracyOf(s.correctCount, s.questionsCount)
                        const subWrong = Math.max(0, s.questionsCount - s.correctCount - s.blankCount)
                        return (
                          <div
                            key={s.key}
                            className="grid grid-cols-4 sm:grid-cols-[minmax(0,1fr)_repeat(3,72px)_64px_40px] lg:grid-cols-[minmax(0,1fr)_repeat(3,90px)_70px_40px] gap-2 items-center p-2 rounded-lg border bg-card/60"
                          >
                            <div className="order-1 sm:order-none col-span-3 sm:col-span-1 min-w-0 flex items-center gap-2">
                              <span className="text-xs font-semibold truncate" title={s.disciplineName}>{s.disciplineName}</span>
                              {!s.disciplineId && (
                                <span className="text-[11px] font-semibold text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full shrink-0">
                                  Personalizada
                                </span>
                              )}
                              <span className="text-[11px] font-semibold text-muted-foreground ml-auto shrink-0 hidden sm:block">
                                {subAcc === null ? "—" : `${subAcc.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% · ${pluralize(subWrong, "erro", "erros")}`}
                              </span>
                            </div>
                            <Input
                              type="number"
                              min={0}
                              value={s.questionsCount || ""}
                              onChange={(e) =>
                                updateSubject(s.key, { questionsCount: Number(e.target.value) || 0 })
                              }
                              className="order-3 sm:order-none h-10 sm:h-8 text-base sm:text-xs tabular-nums text-center"
                              placeholder="Qtd"
                              aria-label={`Questões — ${s.disciplineName}`}
                            />
                            <Input
                              type="number"
                              min={0}
                              value={s.correctCount || ""}
                              onChange={(e) =>
                                updateSubject(s.key, { correctCount: Number(e.target.value) || 0 })
                              }
                              className="order-3 sm:order-none h-10 sm:h-8 text-base sm:text-xs tabular-nums text-center"
                              placeholder="Acert"
                              aria-label={`Acertos — ${s.disciplineName}`}
                            />
                            <Input
                              type="number"
                              min={0}
                              value={s.blankCount || ""}
                              onChange={(e) =>
                                updateSubject(s.key, { blankCount: Number(e.target.value) || 0 })
                              }
                              className="order-3 sm:order-none h-10 sm:h-8 text-base sm:text-xs tabular-nums text-center"
                              placeholder="Bran"
                              aria-label={`Em branco — ${s.disciplineName}`}
                            />
                            <Input
                              type="text"
                              inputMode="decimal"
                              autoComplete="off"
                              value={s.weightText}
                              onChange={(e) =>
                                updateSubject(s.key, {
                                  weightText: e.target.value.replace(/[^0-9.,]/g, ""),
                                })
                              }
                              className="order-4 sm:order-none h-10 sm:h-8 text-base sm:text-xs tabular-nums text-center"
                              placeholder="Peso"
                              aria-label={`Peso — ${s.disciplineName}`}
                              aria-invalid={invalidWeightSubject?.key === s.key}
                              title="Peso da matéria na nota ponderada (1 é o padrão; ex.: 1,5 ou 2)"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="order-2 sm:order-none justify-self-end h-10 w-10 sm:h-8 sm:w-8 text-rose-500 hover:text-rose-600"
                              onClick={() => removeSubject(s.key)}
                              title="Remover matéria"
                              aria-label="Remover matéria"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* CARD RESULTADO ATUAL — atualiza em tempo real */}
            <div className="rounded-xl border-2 border-primary/30 bg-card p-4">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <span className="text-[11px] font-semibold text-primary block">
                    Resultado Atual
                  </span>
                  {computed.totalQuestions > 0 ? (
                    <span className="text-3xl font-semibold tabular-nums text-foreground">
                      {computed.accuracy === null ? "—" : `${Math.round(computed.accuracy)}%`}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground italic font-medium block mt-1 max-w-xs">
                      Adicione os resultados das matérias para calcular seu desempenho.
                    </span>
                  )}
                  {showWeighted && weightedResult.weightedAccuracy !== null && (
                    <span className="block mt-1 space-y-0.5">
                      <span className="block text-sm font-semibold tabular-nums text-foreground">
                        {validMaxScore !== null && weightedResult.weightedScore !== null
                          ? `Nota ponderada: ${formatPtBrDecimal(weightedResult.weightedScore)} de ${formatPtBrDecimal(validMaxScore)}`
                          : `Aproveitamento ponderado: ${formatPtBrDecimal(weightedResult.weightedAccuracy, 1, 1)}%`}
                      </span>
                      {cutoffDifference !== null && validCutoffScore !== null && (
                        <span
                          className={cn(
                            "block text-xs font-semibold tabular-nums",
                            cutoffDifference >= 0
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          )}
                        >
                          {cutoffDifferenceText}
                        </span>
                      )}
                    </span>
                  )}
                </div>
                {computed.totalQuestions > 0 && (
                  <div className="flex gap-4 text-xs tabular-nums font-semibold text-right">
                    <div>
                      <span className="type-label block">Questões</span>
                      <span className="text-foreground text-sm font-semibold">{computed.totalQuestions}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-emerald-700 dark:text-emerald-400">Acertos</span>
                      <span className="text-emerald-700 dark:text-emerald-400 text-sm font-semibold">{computed.totalCorrect}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-rose-600">Erros</span>
                      <span className="text-rose-600 text-sm font-semibold">{computed.totalWrong}</span>
                    </div>
                    <div>
                      <span className="type-label block">Brancos</span>
                      <span className="text-muted-foreground text-sm font-semibold">{computed.totalBlank}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* REGRA DE PONTUAÇÃO */}
            <div className="space-y-2">
              <Label id="sim-scoring-label" className="text-xs font-semibold">Regra de pontuação</Label>
              <div role="group" aria-labelledby="sim-scoring-label" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  { value: "PERCENTUAL", label: "Apenas percentual de acertos", hint: "Bruto: acertos ÷ questões" },
                  { value: "CEBRASPE", label: "CEBRASPE / CESPE", hint: "Erros descontam pontos" },
                  { value: "PENALIZACAO", label: "Com penalização", hint: "Informe o percentual final" },
                  { value: "PERSONALIZADO", label: "Personalizada", hint: "Regra própria" },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={scoringRule === opt.value}
                    onClick={() => setScoringRule(opt.value as typeof scoringRule)}
                    className={cn(
                      "text-left px-3 py-2 rounded-lg border transition-colors",
                      scoringRule === opt.value
                        ? "bg-primary text-primary-foreground border-primary"
                        : "border-input text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <span className="text-xs font-semibold block">{opt.label}</span>
                    <span className={cn(
                      "text-[11px] block",
                      scoringRule === opt.value ? "text-primary-foreground/80" : "text-muted-foreground"
                    )}>
                      {opt.hint}
                    </span>
                  </button>
                ))}
              </div>

              {/* Configuração CEBRASPE: penalização por erro */}
              {scoringRule === "CEBRASPE" && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Questões erradas descontam pontos das questões certas. Em branco não alteram a pontuação.
                  </p>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="sim-penalty-wrong" className="text-xs font-semibold shrink-0">
                      Cada erro desconta:
                    </Label>
                    <Select value={penaltyPerWrong} onValueChange={setPenaltyPerWrong}>
                      <SelectTrigger id="sim-penalty-wrong" className="w-[140px] h-8 text-xs tabular-nums">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0.5">0,5 ponto</SelectItem>
                        <SelectItem value="1">1 ponto</SelectItem>
                        <SelectItem value="2">2 pontos</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {computed.totalQuestions > 0 && (
                    <div className="text-xs tabular-nums font-semibold pt-1 flex flex-wrap gap-x-6 gap-y-1">
                      <span className="text-muted-foreground">
                        Acerto bruto:{" "}
                        <span className="text-foreground">
                          {computed.accuracy === null ? "—" : `${Math.round(computed.accuracy)}%`}
                        </span>
                      </span>
                      <span className="text-muted-foreground">
                        Pontuação líquida:{" "}
                        <span className="text-primary">{computed.netScore === null ? "—" : `${computed.netScore.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${pluralWord(Math.abs(computed.netScore), "ponto", "pontos")}`}</span>
                      </span>
                      <span className="text-muted-foreground">
                        Aproveitamento líquido:{" "}
                        <span className="text-primary">
                          {computed.netAccuracy === null ? "—" : `${Math.round(computed.netAccuracy)}%`}
                        </span>
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* PENALIZACAO/PERSONALIZADO: percentual manual */}
              {(scoringRule === "PENALIZACAO" || scoringRule === "PERSONALIZADO") && (
                <div>
                  <Label htmlFor="sim-penalty" className="text-xs font-semibold">
                    Percentual final considerando a regra (%)
                  </Label>
                  <Input
                    id="sim-penalty"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={penaltyScore}
                    onChange={(e) => setPenaltyScore(e.target.value.replace(/[^0-9.,]/g, ""))}
                    placeholder="Ex: 72,5"
                    className="mt-1 h-10 sm:h-9 tabular-nums max-w-[200px]"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    O percentual bruto de acertos ({computed.accuracy === null ? "—" : `${Math.round(computed.accuracy)}%`}) continua salvo.
                  </p>
                </div>
              )}

              {/* Nota máxima / de corte (opcionais, mesma escala da prova) */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="sim-max-score" className="text-xs font-semibold">
                    Nota máxima (opcional)
                  </Label>
                  <Input
                    id="sim-max-score"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={maxScoreText}
                    onChange={(e) => setMaxScoreText(e.target.value.replace(/[^0-9.,]/g, ""))}
                    placeholder="Ex: 100"
                    className="mt-1 h-10 sm:h-9 tabular-nums"
                    aria-invalid={maxCutoffError !== null && maxScore !== null}
                    aria-describedby={maxCutoffError ? "sim-max-cutoff-error" : "sim-max-cutoff-hint"}
                  />
                </div>
                <div>
                  <Label htmlFor="sim-cutoff-score" className="text-xs font-semibold">
                    Nota de corte (opcional)
                  </Label>
                  <Input
                    id="sim-cutoff-score"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={cutoffScoreText}
                    onChange={(e) => setCutoffScoreText(e.target.value.replace(/[^0-9.,]/g, ""))}
                    placeholder="Ex: 70"
                    className="mt-1 h-10 sm:h-9 tabular-nums"
                    aria-invalid={maxCutoffError !== null && cutoffScore !== null}
                    aria-describedby={maxCutoffError ? "sim-max-cutoff-error" : "sim-max-cutoff-hint"}
                  />
                </div>
              </div>
              {maxCutoffError ? (
                <p id="sim-max-cutoff-error" role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {maxCutoffError}
                </p>
              ) : (
                <p id="sim-max-cutoff-hint" className="text-xs text-muted-foreground">
                  Deixe vazio se não souber. Com a máxima, a nota ponderada aparece na escala da prova; o corte usa a mesma escala.
                </p>
              )}
            </div>
          </div>

          {/* ── OBSERVAÇÕES ────────────────────────────────────────────── */}
          <div className="pt-3 border-t">
            <Label htmlFor="sim-notes" className="text-xs font-semibold">
              Observações (opcional)
            </Label>
            <Textarea
              id="sim-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Prova estava mais difícil que o normal. Errei bastante Direito Tributário."
              className="mt-1 text-base sm:text-xs min-h-[70px]"
            />
          </div>
        </div>

        {/* RODAPÉ */}
        <div className="p-4 border-t bg-muted/20 flex items-center justify-between gap-3">
          <div className="text-[11px] text-muted-foreground font-semibold">
            {footerSummary}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)} className="font-semibold text-xs">
              <X className="h-3.5 w-3.5" /> Cancelar
            </Button>
            <Button
              size="sm"
              onClick={handleSave}
              disabled={submitting}
              className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-xs gap-1.5"
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              {saveLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
