"use client"

import { useState } from "react"
import {
  Check,
  X,
  Minus,
  Flag,
  BookOpenCheck,
  Lightbulb,
  ListChecks,
  TrendingUp,
  TrendingDown,
  Clock,
  Target,
  Trophy,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { toast } from "sonner"
import { pluralize } from "@/lib/plural"
import { cn } from "@/lib/utils"
import type { SimuladoResultPayload, ScoreBand, TrendSummary } from "@/domain/simulados/types"
import {
  addQuestionToStudyListAction,
} from "@/application/simulados/simulados.actions"
import { formatTimer } from "@/application/simulados/simulado-engine"

// G2.22: tons de texto para positivo/atenção/negativo com contraste AA (≥ 4,5:1)
// nos dois temas, inclusive sobre os fundos tingidos (bg-*-500/10). Antes:
// emerald-600/amber-600/rose-600 sem variante escura (3,1–4,2:1).
const TONE = {
  positive: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-700 dark:text-amber-400",
  negative: "text-rose-700 dark:text-rose-400",
} as const

const SCORE_META: Record<ScoreBand, { label: string; color: string; bg: string }> = {
  EXCELENTE: { label: "Excelente", color: TONE.positive, bg: "bg-emerald-500/10 border-emerald-500/40" },
  BOM: { label: "Bom", color: "text-primary", bg: "bg-primary/10 border-primary/30" },
  REGULAR: { label: "Regular", color: TONE.warning, bg: "bg-amber-500/10 border-amber-500/40" },
  BAIXO: { label: "Baixo", color: TONE.negative, bg: "bg-rose-500/10 border-rose-500/40" },
}

interface Props {
  payload: SimuladoResultPayload
  onNewSimulado: () => void
  onSeeHistory: () => void
}

export function SimuladoResultView({ payload, onNewSimulado, onSeeHistory }: Props) {
  const [openIndex, setOpenIndex] = useState<number | null>(0)
  const [busyQuestion, setBusyQuestion] = useState<string | null>(null)
  // A4 frente 3: tópicos e gabarito com janela (total visível no
  // cabeçalho/rodapé), sem renderizar a prova inteira de uma vez.
  const [visibleTopicCount, setVisibleTopicCount] = useState(10)
  const [visibleQuestionCount, setVisibleQuestionCount] = useState(10)

  const { header, byDiscipline, byTopic, questions, timeStats, insights, trend } = payload
  const scoreMeta = header.score ? SCORE_META[header.score] : null

  const runIntegration = async (fn: (simuladoId: string, questionId: string) => Promise<{ error: string | null }>, simuladoId: string, questionId: string, successMsg: string) => {
    setBusyQuestion(questionId)
    const res = await fn(simuladoId, questionId)
    setBusyQuestion(null)
    if (res.error) toast.error(res.error)
    else toast.success(successMsg)
  }

  const answered = header.totalCorrect + header.totalWrong

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      {/* Hero — A4 frente 3: token das demais telas (seção space-y-5,
          cartão p-4 rounded-lg), sem respiro duplicado no fim. */}
      <div className="rounded-lg border bg-card p-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <p className="text-[13px] text-foreground font-semibold">Resultado</p>
            <h2 className="text-xl font-semibold tracking-tight">{header.name}</h2>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline" className="text-[11px] font-semibold">{header.simuladoDate ?? ""}</Badge>
              {header.examName && <Badge variant="outline" className="text-[11px] font-semibold text-muted-foreground">{header.examName}</Badge>}
              {scoreMeta && (
                <span className={cn("text-[11px] font-semibold px-2 py-0.5 rounded-full border", scoreMeta.bg, scoreMeta.color)}>
                  {scoreMeta.label}
                </span>
              )}
            </div>
          </div>
          <div className="text-right">
            <span className={cn("text-4xl font-semibold tabular-nums", accuracyColor(header.accuracy))}>
              {header.accuracy === null ? "—" : `${Math.round(header.accuracy)}%`}
            </span>
            <p className="type-label">de acertos</p>
          </div>
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
          <StatCard icon={<Check className={`h-4 w-4 ${TONE.positive}`} />} label="Acertos" value={header.totalCorrect} />
          <StatCard icon={<X className={`h-4 w-4 ${TONE.negative}`} />} label="Erros" value={header.totalWrong} />
          <StatCard icon={<Minus className="h-4 w-4 text-muted-foreground" />} label="Brancos" value={header.totalBlank} />
          <StatCard icon={<Clock className="h-4 w-4 text-muted-foreground" />} label="Tempo" value={header.timeSpentSeconds === null ? "—" : formatTimer(header.timeSpentSeconds)} />
        </div>

        {/* Progress + insights + trends */}
        <div className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <div className="type-label flex justify-between">
              <span>Desempenho</span>
              <span>{answered > 0 ? `${Math.round((header.totalCorrect / Math.max(1, answered)) * 100)}% de respostas corretas` : "Nenhuma resposta"}</span>
            </div>
            <Progress aria-label="Respostas corretas" value={answered > 0 ? (header.totalCorrect / Math.max(1, answered)) * 100 : 0} className="h-2" />
          </div>

          <div className="flex flex-wrap gap-2">
            <TrendBadge value={trend.accuracy} label="acertos" />
            <TrendBadge value={trend.correct} label="questões" />
            <TrendBadge value={timeTrendValue(trend.time)} label="tempo" />
          </div>

          {insights.length > 0 && (
            <div className="space-y-1.5">
              {insights.map((insight, i) => (
                <div
                  key={i}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-xs font-semibold flex items-center gap-2",
                    insight.severity === "positive" && `bg-emerald-500/5 border-emerald-500/30 ${TONE.positive}`,
                    insight.severity === "warning" && `bg-amber-500/5 border-amber-500/30 ${TONE.warning}`,
                    insight.severity === "info" && "bg-muted/40 border-border text-muted-foreground"
                  )}
                >
                  <Lightbulb className="h-4 w-4 shrink-0" />
                  {insight.message}
                </div>
              ))}
            </div>
          )}

          {payload.previousAvgAccuracy !== null && (
            <p className="text-xs text-muted-foreground font-semibold flex items-center gap-1.5">
              <Target className="h-3.5 w-3.5" />
              Média dos seus últimos simulados: {Math.round(payload.previousAvgAccuracy)}%
            </p>
          )}

          {payload.bests.bestAccuracy && (
            <p className={`text-xs ${TONE.warning} font-semibold flex items-center gap-1.5`}>
              <Trophy className="h-3.5 w-3.5" />
              Melhor resultado: {Math.round(payload.bests.bestAccuracy.value)}% — {payload.bests.bestAccuracy.name}
            </p>
          )}
        </div>
      </div>

      {/* Por disciplina */}
      {byDiscipline.length > 0 && (
        <section className="rounded-lg border bg-card p-4 space-y-3">
          <h3 className="text-[13px] font-semibold text-foreground flex items-center gap-2">
            <ListChecks className="h-4 w-4" /> Por disciplina
          </h3>
          <div className={cn("grid grid-cols-1 gap-2.5", byDiscipline.length > 1 && "sm:grid-cols-2")}>
            {byDiscipline.map((d) => (
              <div key={d.disciplineId ?? d.disciplineName} className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate" title={d.disciplineName}>{d.disciplineName}</span>
                  <Badge variant="outline" className="text-[11px] tabular-nums shrink-0">
                    {d.correct}/{d.questions} {d.accuracy !== null ? `· ${Math.round(d.accuracy)}%` : ""}
                  </Badge>
                </div>
                {/* Barra decorativa: os números estão no selo acima. */}
                <div aria-hidden className="flex gap-1 h-2 rounded-full overflow-hidden">
                  <span className="bg-emerald-500" style={{ width: `${(d.correct / Math.max(1, d.questions)) * 100}%` }} />
                  <span className="bg-rose-500" style={{ width: `${(d.wrong / Math.max(1, d.questions)) * 100}%` }} />
                  <span className="bg-muted-foreground/40" style={{ width: `${(d.blank / Math.max(1, d.questions)) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Por tópico */}
      {byTopic.length > 0 && (
        <section className="rounded-lg border bg-card p-4 space-y-3">
          <h3 className="text-[13px] font-semibold text-foreground flex items-center gap-2">
            <BookOpenCheck className="h-4 w-4" /> Por tópico
          </h3>
          <div className="space-y-1.5">
            {byTopic.slice(0, visibleTopicCount).map((t, i) => (
              <div key={`${t.topicId ?? "null"}-${i}`} className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 bg-muted/30">
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate" title={t.topicName ?? "Sem tópico"}>{t.topicName ?? "Sem tópico"}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold">{t.disciplineName} · {pluralize(t.questions, "questão", "questões")}</p>
                </div>
                <Badge variant={t.accuracy !== null && t.accuracy >= 70 ? "secondary" : "outline"} className="text-[11px] tabular-nums shrink-0">
                  {t.accuracy !== null ? `${Math.round(t.accuracy)}%` : "—"}
                </Badge>
              </div>
            ))}
          </div>
          {byTopic.length > visibleTopicCount && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground tabular-nums">
                Mostrando {Math.min(visibleTopicCount, byTopic.length)} de{" "}
                {pluralize(byTopic.length, "tópico", "tópicos")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setVisibleTopicCount((count) => count + 10)}
              >
                Mostrar mais tópicos
              </Button>
            </div>
          )}
        </section>
      )}

      {/* Revisão de questões */}
      <section className="rounded-lg border bg-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-foreground flex items-center gap-2">
            <BookOpenCheck className="h-4 w-4" /> Gabarito comentado
          </h3>
          <Badge variant="outline" className="text-[11px] tabular-nums">{pluralize(questions.length, "questão", "questões")}</Badge>
        </div>

        <div className="space-y-2">
          {questions.slice(0, visibleQuestionCount).map((q, index) => {
            const open = openIndex === index
            const correct = q.isCorrect === true
            const wrong = q.isCorrect === false
            return (
              <div key={q.questionId} className="rounded-lg border overflow-hidden">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`questao-${q.questionId}`}
                  onClick={() => setOpenIndex(open ? null : index)}
                  className="w-full p-3 max-md:min-h-10 flex items-center gap-3 text-left hover:bg-muted/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span
                    className={cn(
                      "shrink-0 h-7 w-7 rounded-lg flex items-center justify-center font-semibold text-xs",
                      correct && `bg-emerald-500/15 ${TONE.positive}`,
                      wrong && `bg-rose-500/15 ${TONE.negative}`,
                      !q.answered && "bg-muted text-muted-foreground"
                    )}
                  >
                    {correct && <Check aria-hidden className="h-4 w-4" />}
                    {wrong && <X aria-hidden className="h-4 w-4" />}
                    {!q.answered && <Minus aria-hidden className="h-4 w-4" />}
                    {/* G2.22: o estado não depende só da cor/ícone. */}
                    <span className="sr-only">{questionStatusLabel(correct, wrong)}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold truncate" title={q.statement}>{q.statement}</span>
                    <span className="block text-[11px] text-muted-foreground font-semibold">
                      {q.disciplineName}{q.topicName ? ` · ${q.topicName}` : ""} · {q.orderIndex + 1}ª
                    </span>
                  </span>
                  {q.isMarked && (
                    <>
                      <Flag aria-hidden className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                      <span className="sr-only">(marcada para revisão)</span>
                    </>
                  )}
                  <span className="text-xs font-semibold text-muted-foreground shrink-0">ver detalhes</span>
                </button>

                {open && (
                  <div id={`questao-${q.questionId}`} className="border-t p-4 space-y-4 bg-muted/10">
                    <p className="text-sm font-medium leading-relaxed whitespace-pre-wrap">{q.statement}</p>

                    {!q.isCertoErrado && (
                      <div className="space-y-1.5">
                        {(q.alternatives ?? []).map((alt, i) => {
                          const isCorrectAlt = alt.label === q.correctAnswer
                          const isSelected = alt.label === q.selectedAnswer
                          return (
                            <div
                              key={alt.label}
                              className={cn(
                                "rounded-lg border px-3 py-2 text-xs font-medium flex items-start gap-2.5",
                                isCorrectAlt && "border-emerald-500/50 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300",
                                isSelected && !isCorrectAlt && "border-rose-500/50 bg-rose-500/5 text-rose-700 dark:text-rose-300"
                              )}
                            >
                              <span className="shrink-0 font-semibold">{String.fromCharCode(65 + i)}.</span>
                              <span>{alt.text}</span>
                              {isCorrectAlt && <Check aria-hidden className="h-3.5 w-3.5 ml-auto shrink-0 mt-0.5" />}
                              {isSelected && !isCorrectAlt && <X aria-hidden className="h-3.5 w-3.5 ml-auto shrink-0 mt-0.5" />}
                              {isCorrectAlt && <span className="sr-only">(gabarito)</span>}
                              {isSelected && !isCorrectAlt && <span className="sr-only">(sua resposta, errada)</span>}
                            </div>
                          )
                        })}
                      </div>
                    )}

                    <div className="text-xs space-y-1 font-semibold">
                      <p>
                        Gabarito: <span className={`font-semibold ${TONE.positive}`}>{q.correctAnswer}</span>
                        {q.selectedAnswer && (
                          <>
                            {" · "}Sua resposta:{" "}
                            <span className={cn("font-semibold", correct ? TONE.positive : TONE.negative)}>{q.selectedAnswer}</span>
                          </>
                        )}
                      </p>
                      {q.responseTimeSeconds !== null && (
                        <p className="text-muted-foreground text-xs">Tempo de resposta: {q.responseTimeSeconds}s</p>
                      )}
                    </div>

                    {q.explanation && (
                      <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs leading-relaxed">
                        <span className="type-label block mb-1">Explicação</span>
                        {q.explanation}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-lg text-xs font-semibold"
                        disabled={busyQuestion === q.questionId}
                        onClick={() =>
                          runIntegration(addQuestionToStudyListAction, header.id, q.questionId, "Adicionada à lista de estudos!")
                        }
                      >
                        <ListChecks className="h-3.5 w-3.5" /> Adicionar aos estudos
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {questions.length > visibleQuestionCount && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              Mostrando {Math.min(visibleQuestionCount, questions.length)} de{" "}
              {pluralize(questions.length, "questão", "questões")}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setVisibleQuestionCount((count) => count + 10)}
            >
              Mostrar mais questões
            </Button>
          </div>
        )}
      </section>

      {/* Time stats */}
      <section className="rounded-lg border bg-card p-4 space-y-3">
        <h3 className="text-[13px] font-semibold text-foreground flex items-center gap-2">
          <Clock className="h-4 w-4" /> Tempo
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
          <div className="rounded-lg bg-muted/40 p-3">
            <p className="text-lg font-semibold tabular-nums">{timeStats.totalSeconds > 0 ? formatTimer(timeStats.totalSeconds) : "—"}</p>
            <p className="type-label mt-0.5">Total</p>
          </div>
          <div className="rounded-lg bg-muted/40 p-3">
            <p className="text-lg font-semibold tabular-nums">{timeStats.avgPerQuestionSeconds ?? "—"}s</p>
            <p className="type-label mt-0.5">Por questão</p>
          </div>
          <div className="rounded-lg bg-muted/40 p-3">
            <p className={`text-lg font-semibold tabular-nums ${TONE.positive}`}>{timeStats.avgPerCorrectSeconds ?? "—"}s</p>
            <p className="type-label mt-0.5">Por acerto</p>
          </div>
          <div className="rounded-lg bg-muted/40 p-3">
            <p className={`text-lg font-semibold tabular-nums ${TONE.negative}`}>{timeStats.avgPerWrongSeconds ?? "—"}s</p>
            <p className="type-label mt-0.5">Por erro</p>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap justify-center gap-3">
        <Button onClick={onNewSimulado} className="rounded-lg font-semibold h-10 px-6 bg-primary hover:bg-primary/90">
          Novo Simulado
        </Button>
        <Button variant="outline" onClick={onSeeHistory} className="rounded-lg font-semibold h-10 px-4">
          Ver histórico
        </Button>
      </div>
    </div>
  )
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/40 p-3 flex items-center gap-3">
      <span className="shrink-0">{icon}</span>
      <div>
        <p className="text-lg font-semibold tabular-nums leading-tight">{value}</p>
        <p className="type-label">{label}</p>
      </div>
    </div>
  )
}

function TrendBadge({ value, label }: { value: "UP" | "STABLE" | "DOWN" | null; label: string }) {
  if (!value) return null
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border",
        value === "UP" && `bg-emerald-500/10 border-emerald-500/40 ${TONE.positive}`,
        value === "DOWN" && `bg-rose-500/10 border-rose-500/40 ${TONE.negative}`,
        value === "STABLE" && "bg-muted border-border text-muted-foreground"
      )}
    >
      {value === "UP" && <TrendingUp className="h-3 w-3" />}
      {value === "DOWN" && <TrendingDown className="h-3 w-3" />}
      {trendLabel(value)} · {label}
    </span>
  )
}

function questionStatusLabel(correct: boolean, wrong: boolean): string {
  if (correct) return "Correta: "
  if (wrong) return "Errada: "
  return "Em branco: "
}

function trendLabel(value: "UP" | "STABLE" | "DOWN"): string {
  if (value === "UP") return "melhorando"
  if (value === "DOWN") return "caindo"
  return "estável"
}

function timeTrendValue(time: TrendSummary["time"]): "UP" | "STABLE" | "DOWN" | null {
  if (time === "FASTER") return "UP"
  if (time === "SLOWER") return "DOWN"
  if (time === "STABLE") return "STABLE"
  return null
}

function accuracyColor(accuracy: number | null): string {
  if (accuracy === null) return "text-muted-foreground"
  if (accuracy >= 70) return TONE.positive
  if (accuracy >= 50) return TONE.warning
  return TONE.negative
}