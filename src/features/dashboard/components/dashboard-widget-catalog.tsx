"use client"

// Fase 4D (qualidade): o catálogo virou só o registro master + re-exports.
// Os widgets vivem em arquivos irmãos por grupo, sem mudar comportamento nem
// visual; quem importava daqui continua importando daqui:
//  - dashboard-widget-shared.ts   (props + helpers puros)
//  - dashboard-widgets-tempo.tsx  (tempo, desempenho, edital, constância)
//  - dashboard-widgets-questoes.tsx (estudos de hoje, questões, metas)
//  - dashboard-widgets-materias.tsx (matérias, ranking, atividades,
//    conquistas, data da prova, lembretes, mensagem do dia)
//  - dashboard-widget-calendario.tsx (calendário, ciclo de estudo)

import type * as React from "react"

import type { DashboardWidgetProps } from "./dashboard-widget-shared"
import {
  WidgetConstancia,
  WidgetDesempenho,
  WidgetProgressoEdital,
  WidgetTempoEstudo,
} from "./dashboard-widgets-tempo"
import {
  WidgetEstudosHoje,
  WidgetMetasEstudo,
  WidgetQuestoes,
} from "./dashboard-widgets-questoes"
import {
  WidgetConquistas,
  WidgetDataProva,
  WidgetDesempenhoMateria,
  WidgetLembretes,
  WidgetMensagemDia,
  WidgetRanking,
  WidgetUltimasAtividades,
} from "./dashboard-widgets-materias"
import {
  WidgetCalendario,
  WidgetCicloEstudoWrapper,
} from "./dashboard-widget-calendario"

export type { DashboardWidgetProps } from "./dashboard-widget-shared"
export {
  WidgetConstancia,
  WidgetDesempenho,
  WidgetProgressoEdital,
  WidgetTempoEstudo,
} from "./dashboard-widgets-tempo"
export {
  WidgetEstudosHoje,
  WidgetMetasEstudo,
  WidgetQuestoes,
} from "./dashboard-widgets-questoes"
export {
  WidgetConquistas,
  WidgetDataProva,
  WidgetDesempenhoMateria,
  WidgetLembretes,
  WidgetMensagemDia,
  WidgetRanking,
  WidgetUltimasAtividades,
} from "./dashboard-widgets-materias"
export { WidgetCalendario } from "./dashboard-widget-calendario"

// ─────────────────────────────────────────────────────────────────────────────
// REGISTRO MASTER DE WIDGETS
// ─────────────────────────────────────────────────────────────────────────────
export const WIDGET_REGISTRY: Record<
  string,
  {
    name: string
    description: string
    defaultSpan: 1 | 2 | 3
    component: React.ComponentType<DashboardWidgetProps>
  }
> = {
  calendario: {
    name: "Calendário",
    description: "Calendário mensal para visualizar datas e navegar entre os meses.",
    defaultSpan: 2,
    component: WidgetCalendario,
  },
  tempo_estudo: {
    name: "Tempo de Estudo",
    description: "Exibe horas estudadas no dia e semana em relação à sua meta.",
    defaultSpan: 1,
    component: WidgetTempoEstudo,
  },
  desempenho: {
    name: "Desempenho Geral",
    description: "Métricas de acurácia, taxa de acertos e acertos e erros.",
    defaultSpan: 1,
    component: WidgetDesempenho,
  },
  progresso_edital: {
    name: "Progresso no Edital",
    description: "Percentual de cobertura e disciplinas concluídas.",
    defaultSpan: 1,
    component: WidgetProgressoEdital,
  },
  estudos_hoje: {
    name: "Estudos de Hoje (Visão Diária)",
    description: "Cronograma diário com disciplinas agendadas e botão Iniciar Estudo.",
    defaultSpan: 3,
    component: WidgetEstudosHoje,
  },
  constancia: {
    name: "Constância nos Estudos",
    description: "Sequência de dias consecutivos estudando (Streak).",
    defaultSpan: 1,
    component: WidgetConstancia,
  },
  questoes: {
    name: "Questões",
    description: "Acompanhamento da meta semanal de questões resolvidas.",
    defaultSpan: 1,
    component: WidgetQuestoes,
  },
  desempenho_materia: {
    name: "Desempenho por Matéria",
    description: "Tempo estudado e taxa de acerto por matéria.",
    defaultSpan: 2,
    component: WidgetDesempenhoMateria,
  },
  ultimas_atividades: {
    name: "Últimas Atividades",
    description: "Histórico das últimas sessões de estudo realizadas.",
    defaultSpan: 1,
    component: WidgetUltimasAtividades,
  },
  metas_estudo: {
    name: "Metas de Estudo",
    description: "Barras de progresso para horas, questões e dias ativos.",
    defaultSpan: 1,
    component: WidgetMetasEstudo,
  },
  ranking: {
    name: "Ranking",
    description: "Classificação por pontos das suas matérias e áreas.",
    defaultSpan: 1,
    component: WidgetRanking,
  },
  conquistas: {
    name: "Conquistas",
    description: "Medalhas e marcos de evolução desbloqueados.",
    defaultSpan: 1,
    component: WidgetConquistas,
  },
  data_prova: {
    name: "Data da Prova",
    description: "Exibe a contagem ou data da prova cadastrada.",
    defaultSpan: 1,
    component: WidgetDataProva,
  },
  lembretes: {
    name: "Lembretes",
    description: "Lista de lembretes e avisos importantes.",
    defaultSpan: 1,
    component: WidgetLembretes,
  },
  mensagem_dia: {
    name: "Mensagem do Dia",
    description: "Uma mensagem motivacional para começar o dia.",
    defaultSpan: 1,
    component: WidgetMensagemDia,
  },
  ciclo_estudo: {
    name: "Ciclo de Estudo",
    description: "Resumo do ciclo de estudo ativo: volta, matéria em foco e próxima.",
    defaultSpan: 3,
    component: WidgetCicloEstudoWrapper,
  },
}
