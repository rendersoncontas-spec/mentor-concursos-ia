-- ============================================================================
-- Estatísticas: índices para leitura por janela de datas (28/12/2026).
--
-- PENDENTE DE APROVAÇÃO — NÃO APLICADA. O código atual não depende desta
-- migration: a janela inicial das Estatísticas (90 dias + semana atual) é
-- recortada no servidor em Node, a partir das linhas já lidas
-- (src/application/study-analytics/statistics-window.ts).
--
-- Para que serve: o próximo passo de performance é o servidor pedir ao
-- banco só as linhas da janela (study_history.started_at e
-- question_attempts.answered_at dentro do período), em vez de ler o
-- histórico inteiro e recortar em memória. Sem índice por
-- (user_id, data), essa leitura filtrada varre as linhas do aluno; com
-- ele, o Postgres vai direto ao trecho do período.
--
-- Idempotente e sem apagar dados: só cria índices se não existirem.
-- Como aplicar (quando aprovado): Supabase Dashboard → SQL Editor → colar
-- este arquivo e executar, ou `supabase db push` com a CLI linkada.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_study_history_user_started_at
  ON public.study_history (user_id, started_at);

CREATE INDEX IF NOT EXISTS idx_question_attempts_user_answered_at
  ON public.question_attempts (user_id, answered_at);
