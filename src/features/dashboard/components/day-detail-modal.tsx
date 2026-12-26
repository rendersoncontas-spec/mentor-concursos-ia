"use client"

import { useEffect, useState, type ReactNode } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { getDayDetailAction, type DayDetail } from "@/application/study-history/study-history.actions"
import { formatDurationMinutes } from "@/lib/format-duration"
import { pluralWord } from "@/lib/plural"
import { formatPercentPtBr } from "@/features/dashboard/lib/widget-display"

function formatDateBR(dateStr: string): string {
  const [y, m, d] = dateStr.split("-")
  const date = new Date(Number(y), Number(m) - 1, Number(d))
  return date.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  date: string
}

// Fase 4C: remount por abertura+data (key) em vez de resetar estado em
// efeito — reabrir (mesmo dia) nasce carregando e sem detalhe anterior,
// e trocar o dia com o modal aberto também. O conteúdo interno só busca:
// setState apenas no callback assíncrono.
export function DayDetailModal(props: Props) {
  return (
    <DayDetailModalContent
      key={props.open ? `aberto-${props.date}` : "fechado"}
      {...props}
    />
  )
}

function DayDetailModalContent({ open, onOpenChange, date }: Props) {
  const [detail, setDetail] = useState<DayDetail | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!open || !date) return
    let cancelled = false
    getDayDetailAction(date)
      .then((res) => {
        if (cancelled) return
        setDetail(res.data)
        setLoading(false)
      })
      .catch(() => {
        // Falha na leitura cai no estado vazio, sem spinner eterno.
        if (cancelled) return
        setDetail(null)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, date])

  // Fase 4C: corpo sem ternário aninhado (no-nested-ternary).
  let body: ReactNode
  if (loading) {
    body = (
      <div className="p-6 text-center text-sm text-muted-foreground">
        Carregando detalhes...
      </div>
    )
  } else if (!detail || detail.totalMinutes === 0) {
    body = (
      <div className="p-6 text-center text-sm text-muted-foreground">
        Nenhum estudo registrado neste dia.
      </div>
    )
  } else {
    body = (
      <div className="p-4 space-y-4">
        {/* Resumo geral */}
        <div className="grid grid-cols-2 gap-3">
          <StatCard label="Tempo total" value={formatDurationMinutes(detail.totalMinutes)} />
          <StatCard label={pluralWord(detail.sessionCount, "Sessão", "Sessões")} value={String(detail.sessionCount)} />
          <StatCard label={pluralWord(detail.questionsAnswered, "Questão", "Questões")} value={String(detail.questionsAnswered)} />
          <StatCard
            label="Acerto"
            value={detail.accuracy !== null ? formatPercentPtBr(detail.accuracy) : "—"}
          />
        </div>

        {detail.questionsAnswered > 0 && (
          <div className="flex gap-4 text-xs text-muted-foreground px-1">
            <span>
              Acertou: <strong className="text-foreground">{detail.questionsCorrect}</strong>
            </span>
            <span>
              Errou:{" "}
              <strong className="text-foreground">
                {detail.questionsAnswered - detail.questionsCorrect}
              </strong>
            </span>
          </div>
        )}

        {/* Disciplinas */}
        {detail.disciplines.length > 0 && (
          <div>
            <h4 className="text-[13px] font-semibold text-foreground mb-2">
              Matérias Estudadas
            </h4>
            <div className="space-y-1.5">
              {detail.disciplines.map((d) => (
                <div
                  key={d.disciplineId}
                  className="flex items-center justify-between bg-muted/50 rounded-lg px-3 py-2"
                >
                  <span className="text-sm font-medium text-foreground truncate mr-2" title={d.disciplineName}>
                    {d.disciplineName}
                  </span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    {formatDurationMinutes(d.minutes)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px] p-0">
        <DialogHeader className="p-4 pb-0">
          <DialogTitle className="text-base font-semibold text-foreground first-letter:uppercase">
            {formatDateBR(date)}
          </DialogTitle>
        </DialogHeader>

        {body}
      </DialogContent>
    </Dialog>
  )
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-muted/50 rounded-lg p-3 text-center">
      <div className="text-lg font-semibold text-foreground">{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  )
}
