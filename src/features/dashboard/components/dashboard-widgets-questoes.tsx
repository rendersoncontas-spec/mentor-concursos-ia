"use client"

// Fase 4D (qualidade): widgets de estudos de hoje/questões/metas extraídos de
// dashboard-widget-catalog.tsx sem mudar comportamento nem visual. O catálogo
// re-exporta estes widgets e mantém o registro master.

import * as React from "react"

import { useRouter } from "next/navigation"

import { Check, SquarePen, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { pluralWord } from "@/lib/plural"
import { formatPercentPtBr } from "@/features/dashboard/lib/widget-display"
import {
  type RecentHistoryEntry,
  getRecentStudyHistoryAction,
} from "@/application/study-analytics/study-analytics.actions"
import { DailyPlanningView } from "@/features/planejamento/components/daily-planning-view"
import {
  goalBarWidthPercent,
  goalPercentUncapped,
} from "@/features/planejamento/lib/fase3a-numeros-honestos"
import { alignHistoryToBlocks } from "@/application/dashboard/dashboard-identity"
import {
  STUDY_SESSION_SAVED_EVENT,
  shouldWidgetRefreshOnSaved,
} from "@/features/study-session/lib/study-session-events"
import { useCachedServerAction } from "@/hooks/use-cached-server-action"

import {
  questoesDiffLabel,
  targetDisplayText,
  unavailablePctText,
  type DashboardWidgetProps,
} from "./dashboard-widget-shared"

// ─────────────────────────────────────────────────────────────────────────────
// 5. WIDGET: Estudos de Hoje (Visão Diária do Ciclo)
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetEstudosHoje({ snapshot, cycleBlocks }: DashboardWidgetProps) {
  const { data: history, refresh, serverBacked } = useCachedServerAction<RecentHistoryEntry[]>(
    "recentStudyHistory:14",
    () => getRecentStudyHistoryAction(14).then((res) => res.data ?? []),
    5 * 60 * 1000,
  )

  React.useEffect(() => {
    // Fase F.2: com router.refresh() a caminho (estudo salvo online), a lista
    // de 14 dias chega pelo servidor — não busca 2×. Sync offline: busca aqui.
    const load = (event: Event) => {
      if (!shouldWidgetRefreshOnSaved(event, serverBacked)) return
      void refresh()
    }
    window.addEventListener(STUDY_SESSION_SAVED_EVENT, load)
    return () => window.removeEventListener(STUDY_SESSION_SAVED_EVENT, load)
  }, [refresh, serverBacked])

  // G2.14: estudo lançado num alias conta no bloco da mesma identidade
  // canônica (e vice-versa). Hoje, timezone, duração e distribuição continuam
  // sendo os do componente do plano — só o id da disciplina é alinhado.
  const alignedHistory = React.useMemo(
    () => alignHistoryToBlocks(history ?? [], cycleBlocks.map((b) => b.disciplineId), snapshot?.disciplineIdentity),
    [history, cycleBlocks, snapshot?.disciplineIdentity],
  )

  return (
    <div className="w-full">
      <DailyPlanningView
        blocks={cycleBlocks}
        history={alignedHistory}
        embedded={true}
        isLegacyPlan={snapshot?.planScope?.isLegacyPlan === true}
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. WIDGET: Questões
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetQuestoes({ snapshot, colSpan }: DashboardWidgetProps) {
  const router = useRouter()

  // Fase I.9: total/correct/wrong/accuracy (histórico completo) e achieved
  // (semana, via analytics.goals) vêm de rawHistory + question_attempts. Se
  // qualquer uma das duas leituras falhou, esses números não podem aparecer
  // como se fossem reais — inclusive o fallback que soma `rawDisciplines`,
  // já que `rawDisciplines.correctCount/wrongCount` são derivados das MESMAS
  // leituras em dashboard.service.ts (não é uma fonte independente).
  const questoesUnavailable =
    snapshot?.dataIssues?.history === true || snapshot?.dataIssues?.attempts === true
  // Meta (target) vem do perfil — se o perfil falhou, não sabemos se existe
  // meta configurada; "Livre"/target null ficaria indistinguível de "sem meta".
  const metaUnavailable = snapshot?.dataIssues?.profile === true

  const total = questoesUnavailable ? 0 : (snapshot?.stats?.totalQuestions ?? 0)
  const target = metaUnavailable ? null : (snapshot?.analytics?.goals?.questions?.target ?? null)
  // Fase H: sem o dado da semana, 0 — antes caía no TOTAL de todo o histórico,
  // exibido como "resolvidas esta semana".
  const achieved = questoesUnavailable ? 0 : (snapshot?.analytics?.goals?.questions?.achieved ?? 0)

  // Fase 3a item 2: mesma regra de toda a home — percentual da meta sem
  // teto (90 / 50 = 180% aqui, em Metas e em horas); só a barra satura.
  const realPct =
    !questoesUnavailable && !metaUnavailable
      ? goalPercentUncapped(achieved, target)
      : null
  const progressWidth = goalBarWidthPercent(realPct)

  // Diferença em relação à meta
  const diff = !questoesUnavailable && !metaUnavailable && target !== null ? achieved - target : null

  // Acertos, Erros e Aproveitamento
  let correct = questoesUnavailable ? 0 : (snapshot?.stats?.correctQuestions ?? 0)
  let wrong = questoesUnavailable ? 0 : (snapshot?.stats?.wrongQuestions ?? 0)
  let accuracy = questoesUnavailable ? null : (snapshot?.stats?.accuracyPercentage ?? null)

  // Fase I.9: fallback cruzado só é seguro quando a fonte principal NÃO
  // falhou — senão estaríamos "confirmando" um zero fabricado com dados que
  // vêm da mesma leitura quebrada.
  if (
    !questoesUnavailable &&
    correct === 0 &&
    wrong === 0 &&
    snapshot?.rawDisciplines &&
    snapshot.rawDisciplines.length > 0
  ) {
    correct = snapshot.rawDisciplines.reduce((acc, d) => acc + (d.correctCount || 0), 0)
    wrong = snapshot.rawDisciplines.reduce((acc, d) => acc + (d.wrongCount || 0), 0)
  }

  const answeredSum = correct + wrong
  if (!questoesUnavailable && accuracy === null && answeredSum > 0) {
    accuracy = Math.round((correct / answeredSum) * 100)
  }
  // Fase H: sem nenhuma questão respondida não há aproveitamento ("—", não "0%").
  if (!questoesUnavailable && answeredSum === 0 && total === 0) accuracy = null

  // Fase I.9: textos de exibição — "—" quando indisponível, nunca o número
  // (forçado a 0 acima só para as contas de barra/diff, nunca renderizado).
  const achievedDisplay = questoesUnavailable ? "—" : achieved
  const correctDisplay = questoesUnavailable ? "—" : correct
  const wrongDisplay = questoesUnavailable ? "—" : wrong
  const accuracyDisplay = accuracy !== null ? formatPercentPtBr(accuracy) : "—"
  const targetDisplay = targetDisplayText(metaUnavailable, target)

  if (colSpan === 1) {
    return (
      <div
        className="p-2.5 flex flex-col justify-between h-full space-y-1 cursor-pointer hover:bg-muted/10 transition-colors"
        onClick={() => router.push("/estatisticas")}
      >
        {/* Cabeçalho */}
        <div className="flex min-h-6 items-center justify-between border-b pb-1">
          <span className="text-[13px] font-semibold text-foreground">
            Questões
          </span>
          <QuestoesHeaderBadge
            unavailable={questoesUnavailable || metaUnavailable}
            realPct={realPct}
            compact
          />
        </div>

        {/* Destaque das Questões Realizadas + Comparativo */}
        <div className="space-y-0.5 my-auto">
          <div className="flex items-baseline justify-between gap-1.5">
            <div>
              <span className="metric-value text-[17px] leading-none text-foreground">
                {achievedDisplay}
              </span>{" "}
              <span className="text-xs text-muted-foreground font-semibold">
                {pluralWord(typeof achievedDisplay === "number" ? achievedDisplay : 0, "resolvida esta semana", "resolvidas esta semana")}
              </span>
            </div>
            {diff !== null && (
              <span
                className={cn(
                  "text-[11px] font-semibold tabular-nums shrink-0",
                  diff >= 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-amber-700 dark:text-amber-400"
                )}
              >
                {diff >= 0 ? `+${diff} acima` : `${diff} da meta`}
              </span>
            )}
          </div>

          {/* Barra de Progresso com Preenchimento Dinâmico */}
          <div className="space-y-1">
            <div className="w-full bg-muted/60 rounded-full h-1 overflow-hidden">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-500",
                  "bg-primary"
                )}
                style={{ width: `${progressWidth}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground font-medium">
              <span>Meta semanal: {targetDisplay}</span>
              <span>
                {achievedDisplay} de {targetDisplay}
              </span>
            </div>
          </div>
        </div>

        {/* Rodapé: Acertos, Erros e Aproveitamento */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-1 border-t border-border/50 text-[11px] font-semibold">
          <div className="flex items-center gap-2">
            <span className="text-emerald-700 dark:text-emerald-400 flex items-center gap-0.5">
              <Check className="w-3 h-3 stroke-[2.5]" /> {correctDisplay} {pluralWord(typeof correctDisplay === "number" ? correctDisplay : 0, "acerto", "acertos")}
            </span>
            <span className="text-rose-600 dark:text-rose-400 flex items-center gap-0.5">
              <X className="w-3 h-3 stroke-[2.5]" /> {wrongDisplay} {pluralWord(typeof wrongDisplay === "number" ? wrongDisplay : 0, "erro", "erros")}
            </span>
          </div>
          <div className="text-muted-foreground" title="Acertos, erros e aproveitamento de todo o histórico">
            Aprov. total:{" "}
            <span className="tabular-nums text-foreground font-semibold">
              {accuracyDisplay}
            </span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="p-2.5 flex flex-col justify-between h-full space-y-1 cursor-pointer hover:bg-muted/10 transition-colors"
      onClick={() => router.push("/estatisticas")}
    >
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Meta de questões semanal
        </span>
        <QuestoesHeaderBadge
          unavailable={questoesUnavailable || metaUnavailable}
          realPct={realPct}
          achievedDisplay={achievedDisplay}
        />
      </div>

      <div className="grid grid-cols-2 border-y border-border [&>*]:border-border [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t my-auto">
        <div className="px-2.5 py-1.5 space-y-0.5">
          <span className="type-label block">
            Realizadas
          </span>
          <span className="metric-value text-[17px] leading-5 text-foreground">{achievedDisplay}</span>
          <span className="text-[11px] text-muted-foreground font-medium block">
            esta semana
          </span>
        </div>

        <div className="px-2.5 py-1.5 space-y-0.5">
          <span className="type-label block">
            Meta semanal
          </span>
          <span className="metric-value text-[17px] leading-5 text-foreground">
            {targetDisplay}
          </span>
          <span
            className={cn(
              "text-[11px] font-bold block",
              diff !== null && diff >= 0
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            )}
          >
            {questoesDiffLabel(questoesUnavailable, metaUnavailable, diff)}
          </span>
        </div>

        <div className="px-2.5 py-1.5 space-y-0.5">
          <span className="type-label block">
            Acertos / Erros
          </span>
          <div className="flex items-baseline gap-1 text-[17px] leading-5 font-semibold tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400">{correctDisplay}</span>
            <span className="text-xs text-muted-foreground font-normal">/</span>
            <span className="text-rose-600 dark:text-rose-400">{wrongDisplay}</span>
          </div>
          <span className="text-[11px] text-muted-foreground font-medium block">
            respostas (total)
          </span>
        </div>

        <div className="px-2.5 py-1.5 space-y-0.5">
          <span className="type-label block">
            Aproveitamento
          </span>
          <span className="metric-value text-[17px] leading-5 text-foreground">
            {accuracyDisplay}
          </span>
          <span className="text-[11px] text-muted-foreground font-medium block">
            taxa de acertos (total)
          </span>
        </div>
      </div>

      <div className="space-y-1 pt-1 border-t">
        <div className="flex justify-between text-xs font-semibold text-muted-foreground">
          <span>Progresso semanal da meta (sem teto)</span>
          <span className="text-foreground tabular-nums font-semibold">
            {questoesUnavailable || metaUnavailable ? "—" : unavailablePctText(false, realPct)}
          </span>
        </div>
        <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
          <div
            className={cn(
              "h-full rounded-full transition-all duration-500",
              "bg-primary"
            )}
            style={{ width: `${progressWidth}%` }}
          />
        </div>
      </div>
    </div>
  )
}

/**
 * Selo do cabeçalho do WidgetQuestoes (Fase I.9): indisponível não vira
 * "Livre" nem percentual — falha de leitura e ausência de meta são estados
 * distintos. `compact` é a variante colSpan 1; a larga mostra o realizado
 * quando não há meta.
 */
function QuestoesHeaderBadge({
  unavailable,
  realPct,
  compact = false,
  achievedDisplay,
}: {
  unavailable: boolean
  realPct: number | null
  compact?: boolean
  achievedDisplay?: number | string
}) {
  if (unavailable) {
    return (
      <span
        className={
          compact
            ? "text-[11px] font-semibold text-muted-foreground"
            : "text-xs font-semibold text-muted-foreground"
        }
      >
        Indisponível
      </span>
    )
  }
  if (realPct !== null) {
    return (
      <span
        className={cn(
          compact
            ? "text-[11px] font-medium tabular-nums transition-colors"
            : "text-xs font-medium tabular-nums",
          realPct >= 100 ? "text-foreground" : "text-muted-foreground",
        )}
        title="Percentual da meta semanal, sem teto (a barra para em 100%)"
      >
        {formatPercentPtBr(realPct)} da meta (sem teto)
      </span>
    )
  }
  if (compact) {
    return (
      <span className="text-[11px] font-semibold text-muted-foreground">
        Livre
      </span>
    )
  }
  return (
    <span className="text-xs font-medium text-muted-foreground tabular-nums">
      {achievedDisplay} {pluralWord(typeof achievedDisplay === "number" ? achievedDisplay : 0, "resolvida", "resolvidas")}
    </span>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. WIDGET: Metas de Estudo
// ─────────────────────────────────────────────────────────────────────────────
export function WidgetMetasEstudo({ snapshot, onOpenGoalsModal }: DashboardWidgetProps) {
  const goals = snapshot?.analytics?.goals
  // Fase I.9: cada meta cruza a config do perfil (target) com uma leitura de
  // dados (achieved). Se qualquer uma falhou, o percentual é fabricado — não
  // dá para saber se "sem meta" é real ou se é a leitura que quebrou.
  const profileFailed = snapshot?.dataIssues?.profile === true
  const historyFailed = snapshot?.dataIssues?.history === true
  const attemptsFailed = snapshot?.dataIssues?.attempts === true

  const hoursUnavailable = profileFailed || historyFailed
  const questionsUnavailable = profileFailed || historyFailed || attemptsFailed
  const daysUnavailable = profileFailed || historyFailed

  // Fase 3a item 2: percentual recalculado de achieved/target, sem teto
  // — o `percentage` do snapshot vem travado em 100% e fazia 90/50 ser
  // 180% em Questões e 100% aqui. Só as barras saturam em 100%.
  const hoursPct = hoursUnavailable
    ? null
    : goalPercentUncapped(goals?.weekly?.achieved, goals?.weekly?.target)
  const qPct = questionsUnavailable
    ? null
    : goalPercentUncapped(goals?.questions?.achieved, goals?.questions?.target)
  const daysPct = daysUnavailable
    ? null
    : goalPercentUncapped(goals?.studyDays?.achieved, goals?.studyDays?.target)

  const hoursText = unavailablePctText(hoursUnavailable, hoursPct)
  const qText = unavailablePctText(questionsUnavailable, qPct)
  const daysText = unavailablePctText(daysUnavailable, daysPct)

  return (
    <div className="p-2.5 flex flex-col justify-between h-full space-y-1">
      <div className="flex min-h-6 items-center justify-between border-b pb-1">
        <span className="text-[13px] font-semibold text-foreground">
          Metas de estudo semanal (% da meta, sem teto)
        </span>
        {onOpenGoalsModal && (
          <button
            type="button"
            onClick={onOpenGoalsModal}
            aria-label="Editar metas semanais"
            title="Editar metas semanais"
            className="-m-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground max-md:h-10 max-md:w-10"
          >
            <SquarePen className="w-3 h-3" />
          </button>
        )}
      </div>

      <div className="space-y-1 my-auto">
        <div className="space-y-0.5">
          <div className="flex justify-between text-xs font-semibold">
            <span className="text-muted-foreground">Horas</span>
            <span className="text-foreground tabular-nums">
              {hoursText}
            </span>
          </div>
          <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
            <div
              className="bg-primary h-full rounded-full transition-all duration-300"
              style={{ width: `${goalBarWidthPercent(hoursPct)}%` }}
            />
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="flex justify-between text-xs font-semibold">
            <span className="text-muted-foreground">Questões</span>
            <span className="text-foreground tabular-nums">{qText}</span>
          </div>
          <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
            <div
              className="bg-primary h-full rounded-full transition-all duration-300"
              style={{ width: `${goalBarWidthPercent(qPct)}%` }}
            />
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="flex justify-between text-xs font-semibold">
            <span className="text-muted-foreground">Dias ativos</span>
            <span className="text-foreground tabular-nums">
              {daysText}
            </span>
          </div>
          <div className="w-full bg-muted rounded-full h-1 overflow-hidden">
            <div
              className="bg-primary h-full rounded-full transition-all duration-300"
              style={{ width: `${goalBarWidthPercent(daysPct)}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
