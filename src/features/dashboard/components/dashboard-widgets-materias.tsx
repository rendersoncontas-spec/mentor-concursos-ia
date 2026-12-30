"use client"

// Fase 4D (qualidade): widgets de matérias/ranking/atividades/conquistas/
// prova/lembretes/mensagem extraídos de dashboard-widget-catalog.tsx sem
// mudar comportamento nem visual. O catálogo re-exporta estes widgets e
// mantém o registro master.

import * as React from "react"

import { useRouter } from "next/navigation"

import { Check, ChevronRight, Clock, MapPin, Pencil, Plus } from "lucide-react"

import { formatDurationMinutes } from "@/lib/format-duration"
import { pluralize } from "@/lib/plural"
import {
  dashboardMilestones,
  formatPercentPtBr,
} from "@/features/dashboard/lib/widget-display"
import { Button } from "@/components/ui/button"
import { RemindersWidget } from "@/features/dashboard/components/reminders-widget"

import { getDailyMessage } from "./daily-message-banner"
import {
  accuracyBarColor,
  type DashboardWidgetProps,
} from "./dashboard-widget-shared"

// ─────────────────────────────────────────────────────────────────────────────
// 9. WIDGET: Desempenho por Matéria (PLANO + CICLO + 30D, sem duplicar)
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetDesempenhoMateria({ snapshot, colSpan }: DashboardWidgetProps) {
  const router = useRouter()
  // Fase 4D (lint exhaustive-deps): `snapshot?.x || []` criava um array novo
  // a cada render quando o snapshot faltava, invalidando os useMemo abaixo.
  // O fallback vazio agora é estável enquanto o snapshot não muda.
  const rows = React.useMemo(
    () => snapshot?.rawDisciplines ?? [],
    [snapshot?.rawDisciplines],
  )
  const contexts = React.useMemo(
    () => snapshot?.subjectContexts ?? [],
    [snapshot?.subjectContexts],
  )
  // Fase I.9: a LISTA de matérias vem de getUserDisciplines (dataIssues.disciplines);
  // os números por matéria (correctCount/wrongCount/tempo) vêm de attempts +
  // rawHistory (dataIssues.history/attempts) — são falhas independentes.
  const disciplinesUnavailable = snapshot?.dataIssues?.disciplines === true
  const statsUnavailable =
    snapshot?.dataIssues?.history === true || snapshot?.dataIssues?.attempts === true

  const contextById = React.useMemo(() => {
    const map = new Map<string, (typeof contexts)[number]>()
    for (const c of contexts) map.set(c.discipline_id, c)
    return map
  }, [contexts])

  const ordered = React.useMemo(() => {
    const score = (id: string | undefined, hasHistory: boolean, lastStudiedAt: string | null) => {
      const ctx = id ? contextById.get(id) : undefined
      const planned = ctx?.planned ? 1 : 0
      const inCycle = ctx?.inCycle ? 1 : 0
      const current = ctx?.isCurrentInCycle ? 1 : 0
      const recent = ctx?.recent30d ? 1 : 0
      const recency = lastStudiedAt ? new Date(lastStudiedAt).getTime() : 0
      // Prioridade: atual do ciclo > ciclo > planejada > 30d > histórico total
      return (
        current * 1e15 +
        inCycle * 1e13 +
        planned * 1e11 +
        recent * 1e9 +
        (hasHistory ? 1e6 : 0) +
        recency / 1e9
      )
    }
    return [...rows]
      .map((disc) => {
        const ctx = disc.discipline_id ? contextById.get(disc.discipline_id) : undefined
        const hasHistory =
          disc.correctCount > 0 || disc.wrongCount > 0 || disc.tempoFormatted !== "-"
        return { disc, ctx, s: score(disc.discipline_id, hasHistory, ctx?.lastStudiedAt ?? null) }
      })
      .sort((a, b) => b.s - a.s)
  }, [rows, contextById])

  const limit = colSpan === 3 ? 8 : 4
  const visible = ordered.slice(0, limit)

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Desempenho por matéria
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push("/estatisticas")}
          className="h-6 px-2 text-xs font-semibold text-primary [&_svg]:size-3 max-md:min-h-10"
        >
          Ver todas <ChevronRight className="w-3 h-3 ml-0.5" />
        </Button>
      </div>

      {/* Lista compacta (sem tabela): cabe em qualquer largura de card, sem
          rolagem horizontal. Linha 1: matéria + tempo. Linha 2: barra de
          acerto + % + acertos/total. O contexto (plano · ciclo · 30d) fica no
          título da linha. */}
      {ordered.length === 0 ? (
        <p className="py-2 text-center text-xs font-medium text-muted-foreground">
          {disciplinesUnavailable
            ? "Não foi possível carregar suas matérias agora."
            : "Nenhuma matéria disponível ainda."}
        </p>
      ) : (
        <ul className="-mx-1 flex-1 divide-y divide-border">
          {visible.map(({ disc, ctx }, idx: number) => {
            const answered = disc.correctCount + disc.wrongCount
            const accuracy = !statsUnavailable && answered > 0 ? disc.accuracyPercentage : null
            const context = [
              ctx?.planned ? "no plano" : null,
              ctx?.inCycle ? "no ciclo" : null,
              ctx?.recent30d ? "estudada nos últimos 30 dias" : null,
            ]
              .filter(Boolean)
              .join(" · ")
            const barColor = accuracyBarColor(accuracy)
            return (
              <li key={disc.id || idx} className="px-1 py-0.5" title={context || undefined}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium text-foreground" title={disc.name}>{disc.name}</span>
                    {ctx?.isCurrentInCycle && (
                      <span className="shrink-0 text-[11px] font-semibold text-primary">
                        Atual
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {disc.tempoFormatted === "-" ? "—" : disc.tempoFormatted}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                  <div
                    className="h-1 flex-1 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={`Acerto em ${disc.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={accuracy ?? 0}
                  >
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${Math.max(0, Math.min(100, accuracy ?? 0))}%` }}
                    />
                  </div>
                  {accuracy === null ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {statsUnavailable ? "Indisponível" : "Sem questões"}
                    </span>
                  ) : (
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      <span className="font-semibold tabular-nums text-foreground">{formatPercentPtBr(accuracy)}</span>
                      {" · "}
                      {disc.correctCount}/{answered}
                    </span>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 10. WIDGET: Ranking
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetRanking({ snapshot, colSpan }: DashboardWidgetProps) {
  // REGRA DE PONTOS DO RANKING DAS MATÉRIAS
  // A única regra de ranking por disciplina existente no sistema é baseada em
  // tempo de estudo (getDisciplineRanking). Para não criar uma segunda regra
  // incompatível, o ranking reutiliza essa métrica: minutos de estudo na
  // disciplina em TODO o histórico (item.value — o Dashboard carrega o
  // histórico inteiro; o comentário antigo dizia "30 dias"). Fase H: exibido
  // como tempo, não como "pts".
  // A ordenação é determinística (minutos -> nº de sessões -> nome alfabético),
  // definida em application/study-analytics/rankings.ts.
  // Fase I.9: este ranking usa só rawHistory (getDisciplineRanking, acima) —
  // é uma métrica diferente do ranking global de usuários (getRankingViaDirectQuery,
  // usado na página /ranking, corrigido na Fase I.8). A dependência real deste
  // widget é dataIssues.history, não o ranking global.
  const rankingUnavailable = snapshot?.dataIssues?.history === true
  const ranking = rankingUnavailable ? [] : snapshot?.analytics?.rankings?.disciplines || []

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Ranking das matérias
        </span>
      </div>

      <div className="my-auto">
        {ranking.length === 0 ? (
          <div className="text-center py-2 text-xs text-muted-foreground font-medium">
            {rankingUnavailable
              ? "Ranking indisponível no momento."
              : "Sem dados suficientes para o ranking."}
          </div>
        ) : (
          ranking.slice(0, colSpan === 3 ? 5 : 3).map((item, idx) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 border-b border-border/70 py-1 text-[13px] last:border-b-0"
            >
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="metric-value text-sm w-5 shrink-0 text-muted-foreground">
                  #{idx + 1}
                </span>
                <span className="truncate font-medium text-foreground" title={item.name}>{item.name}</span>
                {typeof item.secondaryValue === "number" && item.secondaryValue > 0 && (
                  <span className="text-[11px] text-muted-foreground shrink-0">
                    {pluralize(item.secondaryValue, "sessão", "sessões")}
                  </span>
                )}
              </div>
              <span className="tabular-nums font-semibold text-foreground shrink-0">
                {formatDurationMinutes(item.value ?? 0)}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 11. WIDGET: Últimas Atividades
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetUltimasAtividades({ snapshot, colSpan }: DashboardWidgetProps) {
  const router = useRouter()
  // Fase I.8: distinguir "a leitura falhou" de "não há atividades" — antes as
  // duas situações mostravam a mesma mensagem de lista vazia.
  const activitiesUnavailable = snapshot?.dataIssues?.activities === true
  const activities = snapshot?.recentActivities || []

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Últimas atividades
        </span>
        <button
          type="button"
          onClick={() => router.push("/dashboard/history")}
          className="inline-flex items-center text-xs font-semibold text-primary max-md:min-h-10 max-md:px-2"
        >
          Ver histórico
        </button>
      </div>

      <div className="my-auto">
        {activitiesUnavailable && (
          <div className="text-center py-2 text-xs text-muted-foreground font-medium">
            Não foi possível carregar suas atividades recentes agora.
          </div>
        )}
        {!activitiesUnavailable && activities.length === 0 && (
          <div className="text-center py-2 text-xs text-muted-foreground font-medium">
            Nenhuma atividade registrada recentemente.
          </div>
        )}
        {!activitiesUnavailable && activities.length > 0 && (
          activities.slice(0, colSpan === 3 ? 5 : 3).map((act) => (
            <div
              key={act.id}
              className="flex items-baseline justify-between gap-2 border-b border-border/70 py-1 text-[13px] last:border-b-0"
            >
              <div className="min-w-0">
                <div className="font-medium text-foreground truncate" title={act.discipline_name}>{act.discipline_name}</div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {new Date(act.started_at).toLocaleDateString("pt-BR")}
                </div>
              </div>
              <span className="shrink-0 tabular-nums font-semibold text-foreground">{act.duration_minutes} min</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 12. WIDGET: Conquistas & Marcos
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetConquistas({ snapshot }: DashboardWidgetProps) {
  // Fase I.9: totalMinutes/consecutiveStreak vêm de rawHistory; totalQuestions
  // vem de rawHistory + question_attempts combinados (performanceByPeriod.TOTAL
  // em dashboard.service.ts). Se qualquer uma dessas leituras falhou, os marcos
  // calculados a partir delas não são reais — não dá para dizer que uma
  // conquista está "bloqueada" quando na verdade é que não sabemos o valor.
  const conquistasUnavailable =
    snapshot?.dataIssues?.history === true || snapshot?.dataIssues?.attempts === true

  // Fase H: marcos sobre o histórico inteiro (antes: minutos da SEMANA, e
  // "Primeiro Estudo"/"Maratona" trancavam de novo a cada semana).
  const badges = conquistasUnavailable
    ? []
    : dashboardMilestones({
        totalMinutes: snapshot?.stats?.totalMinutes ?? 0,
        currentStreak: snapshot?.stats?.consecutiveStreak ?? 0,
        totalQuestions: snapshot?.stats?.totalQuestions ?? 0,
      })

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Marcos
        </span>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {conquistasUnavailable ? "—" : `${badges.filter((b) => b.unlocked).length} / ${badges.length}`}
        </span>
      </div>

      {conquistasUnavailable ? (
        <p className="py-2 text-center text-xs font-medium text-muted-foreground my-auto">
          Não foi possível carregar suas conquistas agora.
        </p>
      ) : (
        <ul className="my-auto">
          {/* Fase 3 (fechamento): lista TODOS os marcos do contador — antes
              o widget estreito cortava em 2 e o contador dizia "3 / 4". */}
          {badges.map((b, idx) => (
            <li
              key={idx}
              className="flex items-center justify-between gap-2 border-b border-border/70 py-1 text-[13px] last:border-b-0"
              title={b.desc}
            >
              {/* G2.21: o estado não depende só de cor — o texto diz e o leitor
                  de tela ouve se o marco foi alcançado. V2.5: lista em vez de
                  "medalhas" em caixas coloridas. */}
              <span className={`truncate ${b.unlocked ? "font-medium text-foreground" : "text-muted-foreground"}`} title={`${b.title} — ${b.desc}`}>
                {b.title}
                <span className="sr-only">{b.unlocked ? " (conquistada)" : " (ainda bloqueada)"}</span>
              </span>
              <span aria-hidden className={`shrink-0 text-[11px] ${b.unlocked ? "font-semibold text-primary" : "text-muted-foreground"}`}>
                {b.unlocked ? <Check className="h-3 w-3 stroke-[2.5]" /> : "—"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 13. WIDGET: Data da Prova
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetDataProva({ snapshot }: DashboardWidgetProps) {
  // Fase I.8: "meta ativa" vem de `user_targets` — se a leitura falhou, não
  // dá para saber se a pessoa tem uma prova cadastrada ou não.
  const targetUnavailable = snapshot?.dataIssues?.target === true
  const targetDate = snapshot?.activeTarget?.exam_date
  const examName =
    snapshot?.activeTarget?.exam_name || snapshot?.activeTarget?.target_exam || "Prova"
  const local = snapshot?.activeTarget?.exam_location || "Local não informado"
  const time = snapshot?.activeTarget?.exam_time || "Horário não informado"

  const getDaysUntil = (date: string) => {
    const d = new Date(date + "T00:00:00")
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const diff = d.getTime() - today.getTime()
    return Math.round(diff / (1000 * 3600 * 24))
  }

  // Cadastro/edição da prova (30/12/2026, pedido do Renderson com print):
  // o modal já existia montado no DashboardLayout, mas nada abria ele — o
  // cartão vazio era um beco sem saída. Mesmo padrão do botão "Metas":
  // evento global que o DashboardLayout escuta e abre o UserExamModal do
  // concurso ativo (genérico, qualquer concurso).
  const openExamModal = () => {
    window.dispatchEvent(new CustomEvent("open-dashboard-exam-modal"))
  }

  const daysUntil = targetDate ? getDaysUntil(targetDate) : null
  let daysUntilLabel: string | null = null
  if (daysUntil !== null) {
    if (daysUntil === 1) {
      daysUntilLabel = "Falta 1 dia"
    } else if (daysUntil > 0) {
      daysUntilLabel = `Faltam ${daysUntil} dias`
    } else {
      daysUntilLabel = "Prova hoje ou já realizada"
    }
  }

  return (
    <div className="p-2.5 flex flex-col space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Data da prova
        </span>
        {targetDate && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={openExamModal}
            className="h-6 px-2 text-xs font-semibold text-primary [&_svg]:size-3 max-md:min-h-10"
          >
            <Pencil aria-hidden /> Editar prova
          </Button>
        )}
      </div>
      <div className="space-y-0.5">
        {targetDate && (
          <>
            <div className="text-sm font-semibold text-foreground leading-snug">{examName}</div>
            <div className="metric-value text-[15px] text-foreground">
              {new Date(targetDate + "T00:00:00").toLocaleDateString("pt-BR")}
              {daysUntil !== null && (
                <span className="block font-sans text-xs font-medium tracking-normal text-muted-foreground">
                  {daysUntilLabel}
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground grid gap-0.5 leading-snug">
              <div className="flex items-center gap-1">
                <MapPin className="w-3 h-3 shrink-0" /> {local}
              </div>
              <div className="flex items-center gap-1">
                <Clock className="w-3 h-3 shrink-0" /> {time}
              </div>
            </div>
          </>
        )}
        {!targetDate && targetUnavailable && (
          <div className="text-xs text-muted-foreground font-medium text-center py-1.5">
            Não foi possível carregar sua prova agora.
          </div>
        )}
        {!targetDate && !targetUnavailable && (
          <div className="flex flex-col items-center gap-1.5 py-1.5 text-center">
            <p className="text-xs text-muted-foreground font-medium">
              Nenhuma prova cadastrada.
            </p>
            <Button
              type="button"
              size="sm"
              onClick={openExamModal}
              className="h-7 px-2.5 text-xs font-semibold [&_svg]:size-3.5 max-md:min-h-10"
            >
              <Plus aria-hidden /> Cadastrar prova
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 14. WIDGET: Lembretes
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetLembretes({ snapshot: _snapshot, colSpan: _colSpan }: DashboardWidgetProps) {
  return <RemindersWidget embedded={true} className="p-2.5" />
}

// ─────────────────────────────────────────────────────────────────────────────
// 15. WIDGET: Mensagem do Dia
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetMensagemDia(_props: DashboardWidgetProps) {
  const msg = getDailyMessage()

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Mensagem do dia
        </span>
        <span className="text-[11px] text-muted-foreground font-medium">{msg.category}</span>
      </div>
      <div className="my-auto space-y-0.5 text-center py-1">
        <p className="text-sm italic leading-snug text-foreground">
          &ldquo;{msg.text}&rdquo;
        </p>
        <p className="text-xs font-semibold text-muted-foreground">— {msg.author}</p>
      </div>
    </div>
  )
}
