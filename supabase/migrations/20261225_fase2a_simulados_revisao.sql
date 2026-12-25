-- ============================================================================
-- Fase 2A (integridade transacional) — itens 1 (simulados) e 9 (revisão).
--
-- NÃO APLICAR automaticamente: revisar e aplicar pelo pipeline usual
-- (SQL Editor / migration). Idempotente: pode rodar de novo sem erro.
-- Enquanto não aplicada, o código detecta as RPCs ausentes (PGRST202/42883)
-- e usa os caminhos legados com CAS/validação (ver simulado-autosave.ts,
-- simulado-finalize.ts, simulado-record-persistence.ts, review.service.ts).
-- Ao aplicar, os caminhos atômicos passam a valer sozinhos, sem deploy novo.
-- Ideal: aplicar junto/antes do deploy do código da Fase 2A.
--
-- O que faz:
--   1. Autosave: RPC save_simulado_answers_atomic trava a linha do simulado
--      (FOR UPDATE, mesma trava da finalização), exige IN_PROGRESS e exige
--      que cada (order_index, question_id) já exista — nunca grava depois de
--      finalizado nem troca a questão de uma posição.
--   2. Finalização: RPC finalize_simulado_atomic grava cabeçalho FINISHED +
--      agregação por disciplina + tentativas numa transação só.
--      question_attempts ganha simulado_id + índice único parcial
--      (simulado_id, question_id); simulados ganha attempts_recorded_at.
--      FINISHED antigo sem tentativas (marcador nulo) é REPARÁVEL no retry:
--      insere só o que falta, sem duplicar e sem mexer no finished_at.
--   3. Registro manual: RPC save_simulado_record_atomic cria cabeçalho +
--      matérias numa transação; editar trava a linha, confere o updated_at
--      esperado (CAS) e substitui as matérias na mesma transação — edição
--      concorrente não duplica nem mistura matérias.
--   4. Revisão (item 9): índice único parcial em
--      study_history(user_id, metadata->>'review_session_id') para
--      study_source='REVIEW' (guardado: se já houver duplicatas, avisa e não
--      cria — nada é apagado aqui) + garantia do índice único de
--      client_operation_id (o código grava client_operation_id = session.id).
--      Recuperação concorrente não duplica mais o estudo.
--
-- Segurança: RPCs SECURITY INVOKER (a RLS existente continua valendo),
-- search_path fixo, EXECUTE só para authenticated/service_role, e
-- p_user_id conferido contra auth.uid() quando há sessão.
-- ============================================================================

-- ── 1. Colunas e índices ────────────────────────────────────────────────────

-- Tentativas vinculadas ao simulado que as gerou. ON DELETE SET NULL: excluir
-- o simulado não apaga o histórico de desempenho (comportamento atual).
ALTER TABLE public.question_attempts
  ADD COLUMN IF NOT EXISTS simulado_id uuid
    REFERENCES public.simulados(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_question_attempts_simulado_question
  ON public.question_attempts (simulado_id, question_id)
  WHERE simulado_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_question_attempts_simulado
  ON public.question_attempts (simulado_id)
  WHERE simulado_id IS NOT NULL;

-- Marcador "tentativas deste simulado já registradas". Nulo num FINISHED do
-- simulador interno = finalização interrompida (reparável no retry).
ALTER TABLE public.simulados
  ADD COLUMN IF NOT EXISTS attempts_recorded_at timestamptz;

-- Colunas que a RPC do registro manual referencia (já criadas pela migration
-- 20261222_simulado_weighted_cutoff; aqui só cobre banco sem ela).
ALTER TABLE public.simulados
  ADD COLUMN IF NOT EXISTS max_score numeric,
  ADD COLUMN IF NOT EXISTS cutoff_score numeric;
ALTER TABLE public.simulado_disciplines
  ADD COLUMN IF NOT EXISTS weight numeric DEFAULT 1;

-- Backfill do marcador para FINISHED antigos do simulador interno:
-- marca como registrado quem (a) não respondeu nenhuma questão (nada a
-- registrar) ou (b) tem tentativa SIMULADO plausível no período do simulado
-- (as tentativas antigas não têm simulado_id). Quem respondeu e não tem
-- nenhuma tentativa plausível fica com o marcador NULO de propósito: é o
-- FINISHED sem tentativas que o retry da finalização repara. Na dúvida o
-- backfill marca (não reparar é seguro; duplicar tentativas, não).
UPDATE public.simulados s
SET attempts_recorded_at = COALESCE(s.finished_at, now())
WHERE s.status = 'FINISHED'
  AND s.mode IS NOT NULL
  AND s.attempts_recorded_at IS NULL
  AND (
    NOT EXISTS (
      SELECT 1 FROM public.simulado_questions sq
      WHERE sq.simulado_id = s.id AND sq.answered
    )
    OR EXISTS (
      SELECT 1
      FROM public.question_attempts qa
      JOIN public.simulado_questions sq
        ON sq.simulado_id = s.id
       AND sq.question_id = qa.question_id
       AND sq.answered
      WHERE qa.user_id = s.user_id
        AND qa.attempt_source = 'SIMULADO'
        AND (s.started_at IS NULL OR qa.answered_at >= s.started_at)
        AND (s.finished_at IS NULL OR qa.answered_at <= s.finished_at + interval '1 day')
    )
  );

-- Revisão: trava única do estudo por sessão. Guardado no padrão das
-- migrations de integridade: duplicata existente => NOTICE + skip, sem
-- apagar nem corrigir dado aqui (a trava client_operation_id continua).
ALTER TABLE public.study_history
  ADD COLUMN IF NOT EXISTS client_operation_id uuid;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.study_history
    WHERE client_operation_id IS NOT NULL
    GROUP BY client_operation_id
    HAVING count(*) > 1
  ) THEN
    RAISE NOTICE 'study_history.client_operation_id com duplicatas — índice único NÃO criado.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS study_history_client_operation_id_idx
      ON public.study_history (client_operation_id)
      WHERE client_operation_id IS NOT NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.study_history
    WHERE study_source = 'REVIEW'
      AND metadata ? 'review_session_id'
    GROUP BY user_id, (metadata ->> 'review_session_id')
    HAVING count(*) > 1
  ) THEN
    RAISE NOTICE 'study_history de revisão com duplicatas por sessão — índice único NÃO criado; corrigir manualmente e rodar de novo.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_study_history_review_session
      ON public.study_history (user_id, ((metadata ->> 'review_session_id')))
      WHERE study_source = 'REVIEW' AND metadata ? 'review_session_id';
  END IF;
END $$;

-- ── 2. Autosave atômico ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.save_simulado_answers_atomic(
  p_user_id uuid,
  p_simulado_id uuid,
  p_batch jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_updated integer;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'p_user_id não confere com a sessão.' USING ERRCODE = '42501';
  END IF;
  IF p_batch IS NULL OR jsonb_typeof(p_batch) <> 'array' THEN
    RAISE EXCEPTION 'Lote de respostas inválido.' USING ERRCODE = '22023';
  END IF;

  -- Mesma trava da finalização: autosave e finalizar serializam nesta linha.
  SELECT status INTO v_status
  FROM public.simulados
  WHERE id = p_simulado_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_status <> 'IN_PROGRESS' THEN
    RETURN 'closed';
  END IF;

  -- Nunca trocar a questão de uma posição: cada item do lote precisa casar
  -- com a questão já gravada naquele order_index.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_batch) AS e
    WHERE NOT EXISTS (
      SELECT 1 FROM public.simulado_questions sq
      WHERE sq.simulado_id = p_simulado_id
        AND sq.user_id = p_user_id
        AND sq.order_index = (e ->> 'order_index')::integer
        AND sq.question_id = (e ->> 'question_id')::uuid
    )
  ) THEN
    RETURN 'mismatch';
  END IF;

  UPDATE public.simulado_questions sq
  SET selected_answer = e ->> 'selected_answer',
      is_marked = COALESCE((e ->> 'is_marked')::boolean, false),
      answered = COALESCE((e ->> 'answered')::boolean, false),
      response_time_seconds = (e ->> 'response_time_seconds')::integer,
      updated_at = now()
  FROM jsonb_array_elements(p_batch) AS e
  WHERE sq.simulado_id = p_simulado_id
    AND sq.user_id = p_user_id
    AND sq.order_index = (e ->> 'order_index')::integer
    AND sq.question_id = (e ->> 'question_id')::uuid;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> jsonb_array_length(p_batch) THEN
    RAISE EXCEPTION 'Autosave não gravou todas as respostas.' USING ERRCODE = '40001';
  END IF;

  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.save_simulado_answers_atomic(uuid, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_simulado_answers_atomic(uuid, uuid, jsonb)
  TO authenticated, service_role;
COMMENT ON FUNCTION public.save_simulado_answers_atomic(uuid, uuid, jsonb) IS
  'Fase 2A item 1: autosave com trava na linha do simulado, exige IN_PROGRESS e (order_index, question_id) existentes. Retorna saved/closed/mismatch.';

-- ── 3. Finalização atômica / reparável ──────────────────────────────────────

CREATE OR REPLACE FUNCTION public.finalize_simulado_atomic(
  p_user_id uuid,
  p_simulado_id uuid,
  p_finished jsonb,
  p_disciplines jsonb,
  p_attempts jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_mode text;
  v_marker timestamptz;
  v_repair boolean;
  v_row public.simulados%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'p_user_id não confere com a sessão.' USING ERRCODE = '42501';
  END IF;

  SELECT status, mode, attempts_recorded_at
    INTO v_status, v_mode, v_marker
  FROM public.simulados
  WHERE id = p_simulado_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  -- Registro manual (mode nulo) nunca é finalizado/reparado por aqui: as
  -- matérias dele são as do formulário, não agregação do simulador.
  IF v_mode IS NULL OR v_status NOT IN ('IN_PROGRESS', 'FINISHED') THEN
    RETURN 'closed';
  END IF;
  IF v_status = 'FINISHED' AND v_marker IS NOT NULL THEN
    RETURN 'already';
  END IF;
  v_repair := (v_status = 'FINISHED');

  v_row := jsonb_populate_record(NULL::public.simulados, p_finished);
  UPDATE public.simulados
  SET status = 'FINISHED',
      -- Reparo preserva o horário real do término original.
      finished_at = CASE WHEN v_repair THEN finished_at
                         ELSE COALESCE(v_row.finished_at, now()) END,
      total_questions = v_row.total_questions,
      total_correct = v_row.total_correct,
      total_wrong = v_row.total_wrong,
      total_blank = v_row.total_blank,
      score_percentage = v_row.score_percentage,
      score = v_row.score,
      avg_time_per_question_seconds = v_row.avg_time_per_question_seconds,
      time_spent_seconds = COALESCE(v_row.time_spent_seconds, time_spent_seconds),
      attempts_recorded_at = now(),
      updated_at = now()
  WHERE id = p_simulado_id AND user_id = p_user_id;

  DELETE FROM public.simulado_disciplines
  WHERE simulado_id = p_simulado_id AND user_id = p_user_id;
  INSERT INTO public.simulado_disciplines (
    simulado_id, user_id, discipline_name, discipline_id, weight,
    questions_count, correct_count, wrong_count, blank_count
  )
  SELECT p_simulado_id, p_user_id, d.discipline_name, d.discipline_id,
         COALESCE(d.weight, 1), d.questions_count, d.correct_count,
         d.wrong_count, d.blank_count
  FROM jsonb_to_recordset(COALESCE(p_disciplines, '[]'::jsonb)) AS d(
    discipline_name text, discipline_id uuid, weight numeric,
    questions_count integer, correct_count integer,
    wrong_count integer, blank_count integer
  );

  INSERT INTO public.question_attempts (
    user_id, simulado_id, question_id, selected_answer, correct,
    response_time_seconds, confidence_level, review_required, attempt_source
  )
  SELECT p_user_id, p_simulado_id, a.question_id, a.selected_answer, a.correct,
         a.response_time_seconds, a.confidence_level, a.review_required,
         a.attempt_source
  FROM jsonb_to_recordset(COALESCE(p_attempts, '[]'::jsonb)) AS a(
    question_id uuid, selected_answer text, correct boolean,
    response_time_seconds integer, confidence_level integer,
    review_required boolean, attempt_source text
  )
  ON CONFLICT (simulado_id, question_id) WHERE simulado_id IS NOT NULL
  DO NOTHING;

  RETURN CASE WHEN v_repair THEN 'repaired' ELSE 'finalized' END;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_simulado_atomic(uuid, uuid, jsonb, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_simulado_atomic(uuid, uuid, jsonb, jsonb, jsonb)
  TO authenticated, service_role;
COMMENT ON FUNCTION public.finalize_simulado_atomic(uuid, uuid, jsonb, jsonb, jsonb) IS
  'Fase 2A item 1: finaliza (cabeçalho + agregação + tentativas) numa transação, com trava na linha; FINISHED sem marcador é reparado sem duplicar. Retorna finalized/repaired/already/closed/not_found.';

-- ── 4. Registro manual atômico (criar/editar) ───────────────────────────────

CREATE OR REPLACE FUNCTION public.save_simulado_record_atomic(
  p_user_id uuid,
  p_id uuid,
  p_create boolean,
  p_expected_updated_at timestamptz,
  p_header jsonb,
  p_subjects jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_row public.simulados%ROWTYPE;
  v_mode text;
  v_updated_at timestamptz;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'p_user_id não confere com a sessão.' USING ERRCODE = '42501';
  END IF;

  v_row := jsonb_populate_record(NULL::public.simulados, p_header);

  IF p_create THEN
    -- Conflito de PK (corrida do mesmo requestId) sobe como 23505: quem
    -- chamou só confirma com o registro existindo e completo.
    INSERT INTO public.simulados (
      id, user_id, name, exam_name, role_name, simulado_date, source,
      source_custom, exam_board, total_questions, total_correct, total_wrong,
      total_blank, score_percentage, time_spent_seconds, notes, scoring_rule,
      penalty_per_wrong, net_score, net_percentage, penalty_score, max_score,
      cutoff_score, style, status, created_at, updated_at
    ) VALUES (
      p_id, p_user_id, v_row.name, v_row.exam_name, v_row.role_name,
      v_row.simulado_date, v_row.source, v_row.source_custom, v_row.exam_board,
      v_row.total_questions, v_row.total_correct, v_row.total_wrong,
      v_row.total_blank, v_row.score_percentage, v_row.time_spent_seconds,
      v_row.notes, v_row.scoring_rule, v_row.penalty_per_wrong,
      v_row.net_score, v_row.net_percentage, v_row.penalty_score,
      v_row.max_score, v_row.cutoff_score, v_row.style, 'FINISHED',
      COALESCE(v_row.created_at, now()), COALESCE(v_row.updated_at, now())
    );
  ELSE
    SELECT mode, updated_at INTO v_mode, v_updated_at
    FROM public.simulados
    WHERE id = p_id AND user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND OR v_mode IS NOT NULL THEN
      RETURN 'not_found';
    END IF;
    -- CAS: edição concorrente que gravou primeiro muda o updated_at.
    IF v_updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RETURN 'conflict';
    END IF;

    UPDATE public.simulados
    SET name = v_row.name,
        exam_name = v_row.exam_name,
        role_name = v_row.role_name,
        simulado_date = v_row.simulado_date,
        source = v_row.source,
        source_custom = v_row.source_custom,
        exam_board = v_row.exam_board,
        total_questions = v_row.total_questions,
        total_correct = v_row.total_correct,
        total_wrong = v_row.total_wrong,
        total_blank = v_row.total_blank,
        score_percentage = v_row.score_percentage,
        time_spent_seconds = v_row.time_spent_seconds,
        notes = v_row.notes,
        scoring_rule = v_row.scoring_rule,
        penalty_per_wrong = v_row.penalty_per_wrong,
        net_score = v_row.net_score,
        net_percentage = v_row.net_percentage,
        penalty_score = v_row.penalty_score,
        max_score = v_row.max_score,
        cutoff_score = v_row.cutoff_score,
        style = v_row.style,
        status = 'FINISHED',
        updated_at = GREATEST(
          COALESCE(v_row.updated_at, now()),
          COALESCE(v_updated_at + interval '1 millisecond', now())
        )
    WHERE id = p_id AND user_id = p_user_id;

    DELETE FROM public.simulado_disciplines
    WHERE simulado_id = p_id AND user_id = p_user_id;
  END IF;

  INSERT INTO public.simulado_disciplines (
    simulado_id, user_id, discipline_id, discipline_name, questions_count,
    correct_count, wrong_count, blank_count, weight
  )
  SELECT p_id, p_user_id, d.discipline_id, d.discipline_name,
         d.questions_count, d.correct_count, d.wrong_count, d.blank_count,
         COALESCE(d.weight, 1)
  FROM jsonb_to_recordset(COALESCE(p_subjects, '[]'::jsonb)) AS d(
    discipline_id uuid, discipline_name text, questions_count integer,
    correct_count integer, wrong_count integer, blank_count integer,
    weight numeric
  );

  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.save_simulado_record_atomic(uuid, uuid, boolean, timestamptz, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_simulado_record_atomic(uuid, uuid, boolean, timestamptz, jsonb, jsonb)
  TO authenticated, service_role;
COMMENT ON FUNCTION public.save_simulado_record_atomic(uuid, uuid, boolean, timestamptz, jsonb, jsonb) IS
  'Fase 2A item 1: cria/edita registro manual (cabeçalho + matérias) numa transação, com trava na linha e CAS por updated_at. Retorna saved/conflict/not_found; corrida de criação sobe 23505.';
