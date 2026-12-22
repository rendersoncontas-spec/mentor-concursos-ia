/**
 * P0-1 — escopo de cada número exibido (fonte única de verdade).
 *
 * Regras aplicadas em Dashboard, Histórico, Estatísticas, Ranking,
 * Disciplinas, Edital, Planejamento, Planos e Conquistas:
 *
 * - Tempo, sessões, questões, acertos, erros e acurácia TOTAIS: escopo do
 *   USUÁRIO (todas as sessões em `study_history` com `duration_minutes > 0`,
 *   concluídas ou não, de qualquer disciplina — inclusive sem disciplina ou
 *   de outro concurso — mais `question_attempts` e o metadata
 *   `questions_answered`/`questions_correct` das sessões, com acertos
 *   limitados às questões respondidas em cada sessão). Hoje/semana/mês usam
 *   o fuso America/Sao_Paulo e o primeiro dia da semana preferido do aluno,
 *   EXCETO o Ranking global, cuja semana é fixa de segunda a domingo
 *   (decisão de produto para o placar entre usuários).
 * - Disciplinas, tópicos e progresso do edital: escopo do CONCURSO ATIVO
 *   (`user_disciplines.target_id` = concurso ativo; tópicos em
 *   `main_study_source.customEdital` ou no edital importado; conclusão em
 *   `edital_topic_progress` do mesmo concurso). Linhas legadas sem concurso
 *   (`target_id` nulo) NÃO entram quando há concurso ativo — era a causa de
 *   Estatísticas contar 33–34 disciplinas contra 7 nas outras telas. Sem
 *   concurso ativo, vale o conjunto do usuário.
 * - Plano/ciclo exibido no Planejamento e nos itens de hoje: o plano ativo
 *   DO CONCURSO ATIVO. Plano ativo vinculado a outro concurso não é exibido
 *   como se fosse do concurso atual; plano legado sem `target_id` continua
 *   valendo (não dá para saber a qual concurso pertencia).
 * - Ranking: escopo GLOBAL entre usuários, por período.
 */

export function isUserDisciplineInScope(
  rowTargetId: string | null | undefined,
  activeTargetId: string | null | undefined,
): boolean {
  if (!activeTargetId) return true
  return rowTargetId === activeTargetId
}

export function isPlanInActiveTargetScope(
  planTargetId: string | null | undefined,
  activeTargetId: string | null | undefined,
): boolean {
  if (!activeTargetId) return true
  if (!planTargetId) return true
  return planTargetId === activeTargetId
}

/** Questões de uma sessão com acertos limitados ao total respondido. */
export function sessionQuestionTotals(metadata: Record<string, unknown> | null | undefined): {
  answered: number
  correct: number
  wrong: number
} {
  const answeredRaw = Number(metadata?.["questions_answered"] ?? 0)
  const correctRaw = Number(metadata?.["questions_correct"] ?? 0)
  const answered = Number.isFinite(answeredRaw) ? Math.max(0, answeredRaw) : 0
  const correct = Number.isFinite(correctRaw)
    ? Math.min(answered, Math.max(0, correctRaw))
    : 0
  return { answered, correct, wrong: answered - correct }
}
