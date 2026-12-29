"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { CheckCircle2, Eye, Loader2 } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  REVIEW_BUCKET_LABEL,
  REVIEW_SOURCE_LABEL,
  type ReviewGrade,
  type ReviewSessionReport,
  type ReviewSessionState,
  type ReviewSourceType,
} from "@/domain/reviews/models"
import { useReviewActionsRef } from "@/features/reviews/review-actions"
import { pluralWord } from "@/lib/plural"
import { formatStudyDateInSaoPaulo } from "@/lib/sao-paulo"

/** Identificador da resposta: o servidor usa isso para não aplicar duas vezes. */
function operationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  return `op-${Date.now()}-${Math.round(performance.now() * 1000)}`
}

/** Subtítulo do modal: resumo, progresso real da fila ou estado neutro. */
function describeSession(
  report: ReviewSessionReport | null,
  card: ReviewSessionState["card"] | null,
  session: ReviewSessionState | null,
): string {
  if (report) return "Resumo da sessão"
  if (!card) return "Sessão de revisão"
  // Fase I.5 (A2): `remaining` nulo = a contagem não pôde ser lida. Mostra "—",
  // nunca "0 na fila", que faria o aluno pensar que acabou.
  const remaining = session?.remaining ?? null
  const queue = remaining === null ? "—" : String(remaining)
  // Fase I.7: o mesmo princípio vale para o contador de respostas — sessão que
  // não pôde ser lida mostra "—", nunca "0 respondidas".
  const answered = session?.itemsAnswered ?? null
  const done = answered === null ? "—" : String(answered)
  const doneLabel =
    answered === null ? "respondidas" : pluralWord(answered, "respondida", "respondidas")
  return `${done} ${doneLabel} · ${queue} na fila`
}

/** Convite do card: revelar, relembrar erros da disciplina ou o tópico. */
function cardPrompt(revealed: boolean, sourceType: ReviewSourceType): string {
  if (revealed) return "Você lembrou deste conteúdo?"
  if (sourceType === "DISCIPLINE") {
    return "Relembre os erros e pontos fracos desta disciplina antes de responder."
  }
  return "Tente lembrar do conteúdo deste tópico antes de responder."
}

const GRADE_ORDER: ReviewGrade[] = [1, 2, 3, 4]

function gradeVariant(grade: ReviewGrade): "destructive" | "outline" | "default" | "secondary" {
  if (grade === 1) return "destructive"
  if (grade === 2) return "outline"
  if (grade === 4) return "secondary"
  return "default"
}

export function ReviewSessionModal({
  open,
  itemId,
  onOpenChange,
}: {
  open: boolean
  itemId?: string | null
  onOpenChange: (open: boolean) => void
}) {
  const reviewRef = useReviewActionsRef()
  const [session, setSession] = useState<ReviewSessionState | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [answering, setAnswering] = useState(false)
  const [report, setReport] = useState<ReviewSessionReport | null>(null)
  // Instante em que o card atual apareceu (medida real do tempo de resposta).
  // Fica em ref e é preenchido fora do render, nunca durante ele.
  const shownAtRef = useRef<number | null>(null)
  // G1.6 (G-36): identidade da tentativa de resposta do card atual. O retry
  // do MESMO card (ex.: falha de rede + novo clique) reutiliza o ID para o
  // servidor deduplicar; card novo gera ID novo. Antes, cada clique gerava
  // um ID novo e o retry virava evento duplicado.
  const answerOpRef = useRef<{ key: string; id: string } | null>(null)
  // P1 item 6 — o pai passa `onOpenChange` inline (identidade nova a cada
  // render). Com ele nas dependências, `load` mudava a cada render do pai e o
  // efeito de abertura recarregava a sessão no meio da revisão. A ref mantém
  // o callback atual sem recriar `load`.
  const onOpenChangeRef = useRef(onOpenChange)
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])
  const loadingRef = useRef(false)

  const load = useCallback(async () => {
    if (loadingRef.current) return
    loadingRef.current = true
    setLoading(true)
    setReport(null)
    setRevealed(false)
    try {
      const res = itemId
        ? await reviewRef.current.startReviewSessionAction(itemId)
        : await reviewRef.current.startReviewSessionAction()
      if (res.error) {
        toast.error(res.error)
        onOpenChangeRef.current(false)
        return
      }
      setSession(res.data)
      shownAtRef.current = Date.now()
    } catch {
      // P1 item 6: sem este catch/finally, uma falha da action deixava o
      // modal preso em "Carregando…" até recarregar a página (auditoria).
      toast.error("Não foi possível carregar a revisão. Tente novamente.")
      onOpenChangeRef.current(false)
    } finally {
      loadingRef.current = false
      setLoading(false)
    }
  }, [itemId, reviewRef])

  useEffect(() => {
    if (!open) return
    // A sessão existente (ou nova) só é conhecida pelo servidor; carregar ao
    // abrir é o mesmo padrão dos outros modais do app.
    void load()
  }, [open, load])

  const finish = useCallback(async () => {
    if (!session) {
      onOpenChange(false)
      return
    }
    // G1.16 (TRAP 2): trava de reentrância + finally — duplo clique não
    // dispara dois finalizes, e throw nunca deixa loading preso no spinner.
    if (loading) return
    setLoading(true)
    try {
      const res = await reviewRef.current.finalizeReviewSessionAction(session.sessionId)
      if (res.error) {
        toast.error(res.error)
        return
      }
      setReport(res.data)
      if (res.data?.cycleSyncError) toast.error(res.data.cycleSyncError)
    } catch {
      toast.error("Não foi possível encerrar a sessão. Tente novamente.")
    } finally {
      setLoading(false)
    }
  }, [session, loading, onOpenChange, reviewRef])

  const answer = useCallback(
    async (grade: ReviewGrade) => {
      if (!session?.card || answering) return
      setAnswering(true)
      try {
        const opKey = `${session.sessionId}:${session.card.itemId}`
        if (answerOpRef.current?.key !== opKey) {
          answerOpRef.current = { key: opKey, id: operationId() }
        }
        const res = await reviewRef.current.answerReviewCardAction({
          sessionId: session.sessionId,
          itemId: session.card.itemId,
          grade,
          durationSeconds:
            shownAtRef.current === null
              ? 0
              : Math.max(0, Math.round((Date.now() - shownAtRef.current) / 1000)),
          clientOperationId: answerOpRef.current.id,
        })
        if (res.error) {
          toast.error(res.error)
          // G1.15 — item suspenso/arquivado no meio da sessão: a resposta é
          // sempre rejeitada, então o card atual nunca avançaria (sessão
          // "travada" — só "Encerrar sessão" funcionava). Recarrega a fila sem
          // o itemId direcionado para seguir no próximo card válido; os
          // suspensos/arquivados já são excluídos de nextDueItem no servidor.
          if (res.error.includes("suspenso ou arquivado")) {
            await load()
          }
          return
        }
        if (res.data?.conflict) {
          toast.error("Este item já havia sido respondido em outra aba. Atualizando a fila.")
        }
        const next = res.data?.session ?? null
        setSession(next)
        setRevealed(false)
        shownAtRef.current = Date.now()

        // Fila vazia: encerra a sessão e mostra o resumo real.
        //
        // Fase I.5 (A2): `remaining === null` significa que a contagem não pôde ser
        // lida — nesse caso NÃO encerramos nada. Encerrar por falha de leitura era
        // como tratar erro igual a "acabou": o aluno perderia a sessão em curso.
        if (next && !next.card && next.remaining === 0) {
          const finalize = await reviewRef.current.finalizeReviewSessionAction(next.sessionId)
          if (finalize.error) toast.error(finalize.error)
          if (finalize.data) setReport(finalize.data)
          if (finalize.data?.cycleSyncError) toast.error(finalize.data.cycleSyncError)
        }
      } catch {
        // A resposta pode já ter sido gravada (o servidor deduplica pelo
        // clientOperationId): avisa e mantém o card para tentar de novo,
        // sem travar a tela em carregamento.
        toast.error("Não foi possível registrar a resposta. Tente novamente.")
      } finally {
        // G1.16 (TRAP 2): throw nunca deixa os botões de nota desabilitados.
        setAnswering(false)
      }
    },
    [session, answering, load, reviewRef],
  )

  // Ao reabrir depois de fechar no meio, retoma a sessão que ficou aberta.
  useEffect(() => {
    if (!open || session || loading || report) return
    void (async () => {
      try {
        const res = await reviewRef.current.getActiveReviewSessionAction()
        if (res.data) setSession(res.data)
      } catch {
        // Retomada é oportunista: a abertura normal (load) já tratou o erro.
      }
    })()
  }, [open, session, loading, report, reviewRef])

  const card = session?.card ?? null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Revisão</DialogTitle>
          <DialogDescription>{describeSession(report, card, session)}</DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center justify-center py-6 text-muted-foreground" role="status">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            <span className="ml-2 text-sm">Carregando…</span>
          </div>
        )}

        {!loading && report && (
          <div className="space-y-4 py-2">
            <div className="flex items-center gap-2 text-sm text-foreground">
              <CheckCircle2 aria-hidden className="h-4 w-4 text-success" />
              {report.itemsAnswered === 0
                ? "Nenhum item respondido nesta sessão."
                : `${report.itemsAnswered} ${report.itemsAnswered === 1 ? "item revisado" : "itens revisados"}.`}
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Lembrei</dt>
                <dd className="tabular-nums font-medium text-foreground">{report.remembered}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Errei</dt>
                <dd className="tabular-nums font-medium text-foreground">{report.forgot}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Duração</dt>
                <dd className="tabular-nums font-medium text-foreground">{report.durationMinutes} min</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Próxima revisão</dt>
                <dd className="tabular-nums font-medium text-foreground">
                  {report.nextDueAt ? formatStudyDateInSaoPaulo(report.nextDueAt) : "—"}
                </dd>
              </div>
            </dl>
            {report.studyRegistered && (
              <p className="text-xs text-muted-foreground">
                O tempo desta sessão foi registrado no seu histórico de estudos como revisão.
              </p>
            )}
            <Button className="w-full" onClick={() => onOpenChange(false)}>
              Fechar
            </Button>
          </div>
        )}

        {!loading && !report && !card && (
          <div className="space-y-4 py-4 text-center">
            <p className="text-sm text-foreground">Nada para revisar agora.</p>
            {/* G1.16: o vazio mais fraco do app — dizia só "nada", sem dizer
                de onde vêm as revisões. */}
            <p className="text-xs text-muted-foreground">
              Sessões de estudo e erros em simulados geram revisões automaticamente para o dia
              seguinte. Você também pode adicionar tópicos do edital manualmente.
            </p>
            <Button variant="outline" onClick={() => void finish()}>
              Encerrar sessão
            </Button>
          </div>
        )}

        {!loading && !report && card && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/30 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{REVIEW_SOURCE_LABEL[card.sourceType]}</Badge>
                <Badge variant={card.bucket === "OVERDUE" ? "warning" : "secondary"}>
                  {REVIEW_BUCKET_LABEL[card.bucket]}
                </Badge>
                <span className="text-xs text-muted-foreground">{card.disciplineName}</span>
              </div>
              {card.parentTitle && (
                <p className="mt-3 text-xs text-muted-foreground">{card.parentTitle}</p>
              )}
              <p className="mt-1 text-base font-medium leading-snug text-foreground">{card.title}</p>
              <p className="mt-3 text-[13px] text-muted-foreground">
                {cardPrompt(revealed, card.sourceType)}
              </p>
            </div>

            {!revealed ? (
              <Button className="w-full" onClick={() => setRevealed(true)}>
                <Eye aria-hidden className="mr-1.5 h-4 w-4" />
                Já tentei lembrar
              </Button>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {GRADE_ORDER.map((grade) => {
                  const preview = card.previews.find((p) => p.grade === grade)
                  return (
                    <Button
                      key={grade}
                      variant={gradeVariant(grade)}
                      disabled={answering}
                      aria-label={`${preview?.label ?? ""} — volta em ${preview?.preview ?? ""}`}
                      onClick={() => void answer(grade)}
                      className="h-auto flex-col py-2"
                    >
                      <span className="text-[13px] font-medium">{preview?.label}</span>
                      <span className="text-xs font-normal">{preview?.preview}</span>
                    </Button>
                  )
                })}
              </div>
            )}

            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                {card.reps === 0
                  ? "Primeira revisão deste item."
                  : `${card.reps} ${card.reps === 1 ? "revisão" : "revisões"}${card.lapses > 0 ? ` · ${card.lapses} ${card.lapses === 1 ? "esquecimento" : "esquecimentos"}` : ""}`}
              </p>
              <Button variant="ghost" size="sm" onClick={() => void finish()}>
                Encerrar sessão
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
