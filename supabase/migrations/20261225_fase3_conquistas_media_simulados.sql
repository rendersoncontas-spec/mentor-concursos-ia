-- ============================================================================
-- Fase 3 (fechamento, 25/12/2026) — média de simulados das conquistas no
-- banco alinhada à definição única do app.
--
-- NÃO aplicada automaticamente: revisar e aplicar manualmente no Supabase,
-- DEPOIS de 20261224_conquistas_validacao_fatos.sql (o nome ordena depois
-- dela e das demais de 25/12 num push ordenado: fase3 > fase2/fase1).
-- Idempotente (create or replace), nenhum dado apagado.
--
-- O que muda em relação à versão vigente (20261224_conquistas_validacao_
-- fatos.sql, que nenhuma migração posterior redefine — conferido em
-- 20261225_fase1_seguranca_banco.sql e nas fase2a–d): SÓ a fórmula da
-- média de simulados dentro de record_achievement_unlocks. Todo o resto
-- da função (allowlist, fatos por categoria, filtro silencioso sem fato,
-- já persistido sem revalidar, trilha em audit_logs, grants) é a versão
-- vigente, copiada sem alteração.
--
-- Antes: round(avg(pct)), média simples dos percentuais de cada simulado
-- (score_percentage ou acertos/total) — um simulado de 10 questões pesava
-- igual a um de 100 (90% no banco contra 82% na tela).
-- Agora (fase 3B, simuladoAverageScore em
-- src/domain/achievements/achievements-evaluation.ts, a mesma de
-- Simulados e do Mentor): round(Σ acertos ÷ Σ questões × 100) só dos
-- finalizados com questões válidas, acertos presos a [0, questões] por
-- linha; sem nenhuma linha válida, 0. score_percentage NÃO entra:
-- percentual solto, sem acertos/questões, não tem peso honesto na soma.
--
-- Efeito prático: PERFORMANCE_APPROVAL_RANGE (≥ 3 simulados e média ≥ 90)
-- passa a validar no banco com o mesmo número que a tela mostra; id já
-- persistido continua retornando sem revalidar (permanência da fase 2),
-- então ninguém perde conquista já gravada por causa da troca de fórmula.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.record_achievement_unlocks(p_achievement_ids text[])
RETURNS TABLE (achievement_id text, unlocked_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_allowed_ids text[] := ARRAY[
    'FIRST_ACCOUNT', 'FIRST_ONBOARDING', 'FIRST_PLAN', 'FIRST_SESSION',
    'FIRST_QUESTION', 'FIRST_REVIEW',
    'STREAK_3_DAYS', 'STREAK_7_DAYS', 'STREAK_14_DAYS', 'STREAK_30_DAYS',
    'STREAK_90_DAYS', 'STREAK_180_DAYS', 'STREAK_365_DAYS',
    'HOURS_10', 'HOURS_50', 'HOURS_100', 'HOURS_250', 'HOURS_500',
    'HOURS_750', 'HOURS_1000', 'HOURS_2000', 'HOURS_3000', 'HOURS_5000',
    'QUESTIONS_1', 'QUESTIONS_50', 'QUESTIONS_250', 'QUESTIONS_500',
    'QUESTIONS_1000', 'QUESTIONS_2500', 'QUESTIONS_5000',
    'QUESTIONS_10000', 'QUESTIONS_25000',
    'ACCURACY_70', 'ACCURACY_80', 'ACCURACY_85', 'ACCURACY_90',
    'ACCURACY_95',
    'REVIEWS_1', 'REVIEWS_10', 'REVIEWS_50', 'REVIEWS_100',
    'REVIEWS_250', 'REVIEWS_500', 'REVIEWS_1000',
    'SIMULADOS_1', 'SIMULADOS_5', 'SIMULADOS_10', 'SIMULADOS_25',
    'SIMULADOS_50', 'SIMULADOS_100',
    'PLAN_CREATED', 'PLAN_DAY_DONE', 'PLAN_WEEK_DONE',
    'PLAN_ADHERENCE_80', 'PLAN_ADHERENCE_90', 'PLAN_MASTER_4_WEEKS',
    'REPLAN_FAST_RECOVERY', 'REPLAN_ROUTE_TURN',
    'COVERAGE_FIRST_TOPIC', 'COVERAGE_25_PCT', 'COVERAGE_50_PCT',
    'COVERAGE_75_PCT', 'COVERAGE_90_PCT', 'COVERAGE_100_PCT',
    'TIME_MORNING', 'TIME_AFTERNOON', 'TIME_NIGHT',
    'DISCIPLINE_STRONG_POINT', 'DISCIPLINE_SPECIALIST',
    'PERFORMANCE_APPROVAL_RANGE'
  ];
  v_id text;
  v_persisted_ids text[] := '{}';
  v_pending_ids text[] := '{}';
  v_eligible_ids text[] := '{}';
  v_rejected_ids text[] := '{}';
  v_newly_ids text[] := '{}';
  -- Fatos (defaults = conta nova / fonte vazia, nunca null).
  v_today_sp date;
  v_today_dow integer;
  v_week_start_sp date;
  v_sessions bigint := 0;
  v_total_minutes numeric := 0;
  v_total_hours numeric := 0;
  v_meta_questions numeric := 0;
  v_meta_correct numeric := 0;
  v_attempts_count bigint := 0;
  v_attempts_correct bigint := 0;
  v_total_questions numeric := 0;
  v_total_correct numeric := 0;
  v_accuracy numeric := 0;
  v_reviews bigint := 0;
  v_simulados_finished bigint := 0;
  v_simulado_sessions bigint := 0;
  v_simulados bigint := 0;
  v_simulado_avg numeric := 0;
  v_plans bigint := 0;
  v_onboarding boolean := false;
  v_morning bigint := 0;
  v_afternoon bigint := 0;
  v_night bigint := 0;
  v_distinct_topics bigint := 0;
  v_best_disc_30 numeric := 0;
  v_best_disc_50 numeric := 0;
  v_streak_record bigint := 0;
  v_studied_dow integer[] := '{}';
  v_active_plan_id uuid;
  v_plan_days_total bigint := 0;
  v_plan_days_done bigint := 0;
  v_adherence numeric := 0;
  v_target_id uuid;
  v_exam_id uuid;
  v_main_study_source text;
  v_source_json jsonb;
  v_custom_edital jsonb := '{}'::jsonb;
  v_coverage_total bigint := 0;
  v_coverage_completed bigint := 0;
  v_coverage_pct numeric := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = '28000';
  END IF;

  IF p_achievement_ids IS NULL OR cardinality(p_achievement_ids) = 0 THEN
    RETURN;
  END IF;

  -- Catálogo tem 70 conquistas: lote maior que isso é abuso, não uso.
  IF cardinality(p_achievement_ids) > 70 THEN
    RAISE EXCEPTION 'Lista de conquistas grande demais' USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(DISTINCT x) FROM unnest(p_achievement_ids) AS x)
       <> cardinality(p_achievement_ids) THEN
    RAISE EXCEPTION 'Lista de conquistas com id repetido' USING ERRCODE = '22023';
  END IF;

  FOREACH v_id IN ARRAY p_achievement_ids LOOP
    IF v_id IS NULL OR NOT (v_id = ANY (v_allowed_ids)) THEN
      RAISE EXCEPTION 'Conquista desconhecida: %', coalesce(v_id, '(nula)')
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Serializa chamadas do mesmo usuário: sem corrida entre conferir o já
  -- persistido, gravar o novo e escrever a trilha.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('record_achievement_unlocks:' || v_user_id::text, 0));

  -- Já persistido retorna sem revalidar fato (permanência fase 2).
  SELECT coalesce(array_agg(u.achievement_id), '{}'::text[])
    INTO v_persisted_ids
    FROM public.achievement_unlocks u
   WHERE u.user_id = v_user_id
     AND u.achievement_id = ANY (p_achievement_ids);

  SELECT coalesce(array_agg(req.id ORDER BY req.ordinality), '{}'::text[])
    INTO v_pending_ids
    FROM unnest(p_achievement_ids) WITH ORDINALITY AS req (id, ordinality)
   WHERE NOT (req.id = ANY (v_persisted_ids));

  IF cardinality(v_pending_ids) = 0 THEN
    RETURN QUERY
      SELECT u.achievement_id, u.unlocked_at
        FROM unnest(p_achievement_ids) WITH ORDINALITY AS req (id, ordinality)
        JOIN public.achievement_unlocks u
          ON u.user_id = v_user_id AND u.achievement_id = req.id
       ORDER BY req.ordinality;
    RETURN;
  END IF;

  -- ------------------------------------------------------------------------
  -- Fatos do histórico numa passada (sessões, minutos, metadata, horários,
  -- tópicos, disciplina, recorde de sequência e dias estudados da semana).
  -- Metadata com cast seguro: número ou string numérica simples, >= 0,
  -- teto 1e9/sessão; acertos limitados às respondidas da sessão.
  -- ------------------------------------------------------------------------
  v_today_sp := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_today_dow := extract(dow FROM v_today_sp)::integer;
  v_week_start_sp := v_today_sp - v_today_dow;

  WITH raw_sessions AS (
    SELECT
      sh.study_type,
      sh.discipline_id,
      greatest(round(coalesce(sh.duration_minutes, 0)::numeric), 0) AS minutes,
      CASE
        WHEN jsonb_typeof(sh.metadata -> 'questions_answered') = 'number'
          THEN least(greatest((sh.metadata ->> 'questions_answered')::numeric, 0), 1000000000)
        WHEN jsonb_typeof(sh.metadata -> 'questions_answered') = 'string'
         AND (sh.metadata ->> 'questions_answered')
             ~ '^\+?([0-9]+(\.[0-9]*)?|\.[0-9]+)$'
          THEN least((sh.metadata ->> 'questions_answered')::numeric, 1000000000)
        ELSE 0
      END AS q_answered,
      CASE
        WHEN jsonb_typeof(sh.metadata -> 'questions_correct') = 'number'
          THEN least(greatest((sh.metadata ->> 'questions_correct')::numeric, 0), 1000000000)
        WHEN jsonb_typeof(sh.metadata -> 'questions_correct') = 'string'
         AND (sh.metadata ->> 'questions_correct')
             ~ '^\+?([0-9]+(\.[0-9]*)?|\.[0-9]+)$'
          THEN least((sh.metadata ->> 'questions_correct')::numeric, 1000000000)
        ELSE 0
      END AS q_correct_raw,
      CASE
        WHEN jsonb_typeof(sh.metadata -> 'topic_name') = 'string'
          THEN lower(btrim(sh.metadata ->> 'topic_name', E' \t\n\r\f\v'))
      END AS topic_key,
      (sh.started_at AT TIME ZONE 'America/Sao_Paulo') AS started_sp
    FROM public.study_history sh
    WHERE sh.user_id = v_user_id
  ),
  sessions AS (
    SELECT
      study_type,
      discipline_id,
      minutes,
      q_answered,
      least(q_correct_raw, q_answered) AS q_correct,
      topic_key,
      started_sp
    FROM raw_sessions
  )
  SELECT
    count(*),
    coalesce(sum(minutes), 0),
    coalesce(sum(q_answered), 0),
    coalesce(sum(q_correct), 0),
    count(*) FILTER (WHERE study_type = 'SIMULADO'),
    count(DISTINCT topic_key) FILTER (WHERE topic_key <> ''),
    count(*) FILTER (
      WHERE extract(hour FROM started_sp) >= 6
        AND extract(hour FROM started_sp) < 12),
    count(*) FILTER (
      WHERE extract(hour FROM started_sp) >= 12
        AND extract(hour FROM started_sp) < 18),
    count(*) FILTER (
      WHERE extract(hour FROM started_sp) >= 18
        AND extract(hour FROM started_sp) <= 22),
    coalesce((
      SELECT max(round(d.sum_correct / d.sum_answered * 100))
        FROM (
          SELECT sum(q_answered) AS sum_answered, sum(q_correct) AS sum_correct
            FROM sessions
           WHERE discipline_id IS NOT NULL AND q_answered > 0
           GROUP BY discipline_id
          HAVING sum(q_answered) >= 30
        ) d
    ), 0),
    coalesce((
      SELECT max(round(d.sum_correct / d.sum_answered * 100))
        FROM (
          SELECT sum(q_answered) AS sum_answered, sum(q_correct) AS sum_correct
            FROM sessions
           WHERE discipline_id IS NOT NULL AND q_answered > 0
           GROUP BY discipline_id
          HAVING sum(q_answered) >= 50
        ) d
    ), 0),
    coalesce((
      SELECT max(run_length)
        FROM (
          SELECT count(*) AS run_length
            FROM (
              SELECT day,
                     day - (row_number() OVER (ORDER BY day))::integer AS grp
                FROM (
                  SELECT DISTINCT started_sp::date AS day
                    FROM sessions
                   WHERE minutes > 0
                     AND started_sp::date <= v_today_sp
                ) days
            ) grouped
           GROUP BY grp
        ) runs
    ), 0),
    coalesce((
      SELECT array_agg(DISTINCT extract(dow FROM started_sp)::integer)
        FROM sessions
       WHERE minutes > 0
         AND started_sp::date BETWEEN v_week_start_sp AND v_today_sp
    ), '{}'::integer[])
  INTO
    v_sessions,
    v_total_minutes,
    v_meta_questions,
    v_meta_correct,
    v_simulado_sessions,
    v_distinct_topics,
    v_morning,
    v_afternoon,
    v_night,
    v_best_disc_30,
    v_best_disc_50,
    v_streak_record,
    v_studied_dow
  FROM sessions;

  v_total_hours := floor(v_total_minutes / 60);

  -- Tentativas da plataforma: só entram pela regra condicional do app.
  SELECT count(*), count(*) FILTER (WHERE a.correct IS TRUE)
    INTO v_attempts_count, v_attempts_correct
    FROM public.question_attempts a
   WHERE a.user_id = v_user_id;

  IF v_meta_questions < v_attempts_count THEN
    v_total_questions := greatest(v_meta_questions, v_attempts_count::numeric);
    v_total_correct := greatest(v_meta_correct, v_attempts_correct::numeric);
  ELSE
    v_total_questions := v_meta_questions;
    v_total_correct := v_meta_correct;
  END IF;

  v_accuracy := CASE
    WHEN v_total_questions > 0
      THEN round(v_total_correct / v_total_questions * 100)
    ELSE 0
  END;

  -- Revisões: fonte canônica review_history, sem fallback por sessão.
  SELECT count(*) INTO v_reviews
    FROM public.review_history r
   WHERE r.user_id = v_user_id;

  -- Simulados finalizados + média ÚNICA (fase 3B): acertos totais ÷
  -- questões totais × 100, igual ao app (simuladoAverageScore) e a
  -- Simulados/Mentor — nunca a média simples dos percentuais, em que um
  -- simulado de 10 questões pesava igual a um de 100. score_percentage
  -- NÃO entra: percentual solto, sem acertos/questões, não tem peso
  -- honesto nessa soma. Linha sem questões válidas fica fora da média
  -- (a contagem é fato separado) e acertos inconsistentes são presos ao
  -- total de questões da linha, como no app.
  SELECT count(*),
         CASE
           WHEN coalesce(sum(s.total_questions)
                  FILTER (WHERE coalesce(s.total_questions, 0) > 0), 0) > 0
             THEN round(
               sum(least(greatest(coalesce(s.total_correct, 0), 0),
                         s.total_questions))
                 FILTER (WHERE coalesce(s.total_questions, 0) > 0)::numeric
               / sum(s.total_questions)
                   FILTER (WHERE coalesce(s.total_questions, 0) > 0)::numeric
               * 100)
           ELSE 0
         END
    INTO v_simulados_finished, v_simulado_avg
    FROM public.simulados s
   WHERE s.user_id = v_user_id
     AND s.status = 'FINISHED';

  v_simulados := v_simulados_finished
    + CASE WHEN v_simulados_finished = 0 THEN v_simulado_sessions ELSE 0 END;

  SELECT count(*) INTO v_plans
    FROM public.study_plans p
   WHERE p.user_id = v_user_id;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles pr
     WHERE pr.id = v_user_id
       AND pr.onboarding_completed IS TRUE
  ) INTO v_onboarding;

  -- Aderência do plano ativo na semana (domingo até hoje).
  SELECT p.id INTO v_active_plan_id
    FROM public.study_plans p
   WHERE p.user_id = v_user_id
     AND p.active IS TRUE
   LIMIT 1;

  IF v_active_plan_id IS NOT NULL THEN
    SELECT count(*),
           count(*) FILTER (WHERE planned.dow = ANY (v_studied_dow))
      INTO v_plan_days_total, v_plan_days_done
      FROM (
        SELECT DISTINCT i.day_of_week::integer AS dow
          FROM public.study_plan_items i
         WHERE i.study_plan_id = v_active_plan_id
           AND i.day_of_week BETWEEN 0 AND v_today_dow
      ) planned;

    v_adherence := CASE
      WHEN v_plan_days_total > 0
        THEN round(v_plan_days_done::numeric / v_plan_days_total * 100)
      ELSE 0
    END;
  END IF;

  -- ------------------------------------------------------------------------
  -- Cobertura do edital (só quando algum COVERAGE_*_PCT está pendente):
  -- customEdital do target ativo + progresso checked, fallback
  -- exam_subjects. Sem target ativo, total 0 (igual ao app).
  -- ------------------------------------------------------------------------
  IF EXISTS (
    SELECT 1 FROM unnest(v_pending_ids) AS req (id)
     WHERE req.id IN ('COVERAGE_25_PCT', 'COVERAGE_50_PCT',
                      'COVERAGE_75_PCT', 'COVERAGE_90_PCT',
                      'COVERAGE_100_PCT')
  ) THEN
    SELECT t.id, t.exam_id, t.main_study_source
      INTO v_target_id, v_exam_id, v_main_study_source
      FROM public.user_targets t
     WHERE t.user_id = v_user_id
       AND t.is_active IS TRUE
     ORDER BY t.created_at DESC NULLS LAST, t.id DESC
     LIMIT 1;

    IF v_target_id IS NOT NULL THEN
      IF v_main_study_source IS NOT NULL
         AND btrim(v_main_study_source) <> '' THEN
        BEGIN
          v_source_json := v_main_study_source::jsonb;
        EXCEPTION WHEN OTHERS THEN
          -- JSON corrompido = customEdital vazio, como parseMainStudySource.
          v_source_json := NULL;
        END;
        IF v_source_json IS NOT NULL
           AND jsonb_typeof(v_source_json) = 'object'
           AND jsonb_typeof(v_source_json -> 'customEdital') = 'object' THEN
          v_custom_edital := v_source_json -> 'customEdital';
        END IF;
      END IF;

      WITH links AS (
        SELECT ud.discipline_id,
               -- Chave ausente -> jsonb_typeof NULL; sem coalesce o
               -- NOT has_custom do fallback também viraria NULL.
               coalesce(jsonb_typeof(v_custom_edital -> ud.discipline_id::text)
                 = 'array', false) AS has_custom
          FROM public.user_disciplines ud
         WHERE ud.user_id = v_user_id
           AND ud.target_id = v_target_id
      ),
      topics AS (
        -- Lista customizada normalizada: objeto com id+title não vazios
        -- (string ou número), dedup por id dentro da disciplina.
        SELECT topic.topic_id
          FROM links l
          CROSS JOIN LATERAL (
            SELECT DISTINCT ON (normalized.topic_id) normalized.topic_id
              FROM (
                SELECT
                  btrim(
                    CASE WHEN jsonb_typeof(elem.value -> 'id')
                              IN ('string', 'number')
                         THEN elem.value ->> 'id' ELSE '' END,
                    E' \t\n\r\f\v') AS topic_id,
                  btrim(
                    CASE WHEN jsonb_typeof(elem.value -> 'title')
                              IN ('string', 'number')
                         THEN elem.value ->> 'title' ELSE '' END,
                    E' \t\n\r\f\v') AS title,
                  elem.ordinality
                  FROM jsonb_array_elements(
                         v_custom_edital -> l.discipline_id::text)
                       WITH ORDINALITY AS elem (value, ordinality)
                 WHERE jsonb_typeof(elem.value) = 'object'
              ) normalized
             WHERE normalized.topic_id <> ''
               AND normalized.title <> ''
             ORDER BY normalized.topic_id, normalized.ordinality
          ) topic
         WHERE l.has_custom
        UNION ALL
        -- Sem lista customizada: assuntos do edital importado.
        SELECT 'subject-' || es.subject_id::text
          FROM links l
          JOIN public.exam_subjects es
            ON es.exam_id = v_exam_id
           AND es.discipline_id = l.discipline_id
         WHERE NOT l.has_custom
           AND v_exam_id IS NOT NULL
      )
      SELECT count(*),
             count(*) FILTER (WHERE EXISTS (
               SELECT 1
                 FROM public.edital_topic_progress p
                WHERE p.user_id = v_user_id
                  AND p.target_id = v_target_id
                  AND p.checked IS TRUE
                  AND p.topic_key = topics.topic_id
             ))
        INTO v_coverage_total, v_coverage_completed
        FROM topics;

      v_coverage_pct := CASE
        WHEN v_coverage_total > 0
          THEN least(100::numeric,
                     round(v_coverage_completed::numeric
                           / v_coverage_total * 100))
        ELSE 0
      END;
    END IF;
  END IF;

  -- ------------------------------------------------------------------------
  -- Elegibilidade id a id: espelho de evaluateAchievementUnlock.
  -- REPLAN_* é false sempre (fato 0 no app; nunca grava).
  -- ------------------------------------------------------------------------
  SELECT
    coalesce(array_agg(req.id ORDER BY req.ordinality)
               FILTER (WHERE req.eligible), '{}'::text[]),
    coalesce(array_agg(req.id ORDER BY req.ordinality)
               FILTER (WHERE NOT req.eligible), '{}'::text[])
  INTO v_eligible_ids, v_rejected_ids
  FROM (
    SELECT p.id,
           p.ordinality,
           CASE p.id
             WHEN 'FIRST_ACCOUNT' THEN true
             WHEN 'FIRST_ONBOARDING' THEN v_onboarding
             WHEN 'FIRST_PLAN' THEN v_plans >= 1
             WHEN 'PLAN_CREATED' THEN v_plans >= 1
             WHEN 'FIRST_SESSION' THEN v_sessions >= 1
             WHEN 'FIRST_QUESTION' THEN v_total_questions >= 1
             WHEN 'FIRST_REVIEW' THEN v_reviews >= 1
             WHEN 'STREAK_3_DAYS' THEN v_streak_record >= 3
             WHEN 'STREAK_7_DAYS' THEN v_streak_record >= 7
             WHEN 'STREAK_14_DAYS' THEN v_streak_record >= 14
             WHEN 'STREAK_30_DAYS' THEN v_streak_record >= 30
             WHEN 'STREAK_90_DAYS' THEN v_streak_record >= 90
             WHEN 'STREAK_180_DAYS' THEN v_streak_record >= 180
             WHEN 'STREAK_365_DAYS' THEN v_streak_record >= 365
             WHEN 'HOURS_10' THEN v_total_hours >= 10
             WHEN 'HOURS_50' THEN v_total_hours >= 50
             WHEN 'HOURS_100' THEN v_total_hours >= 100
             WHEN 'HOURS_250' THEN v_total_hours >= 250
             WHEN 'HOURS_500' THEN v_total_hours >= 500
             WHEN 'HOURS_750' THEN v_total_hours >= 750
             WHEN 'HOURS_1000' THEN v_total_hours >= 1000
             WHEN 'HOURS_2000' THEN v_total_hours >= 2000
             WHEN 'HOURS_3000' THEN v_total_hours >= 3000
             WHEN 'HOURS_5000' THEN v_total_hours >= 5000
             WHEN 'QUESTIONS_1' THEN v_total_questions >= 1
             WHEN 'QUESTIONS_50' THEN v_total_questions >= 50
             WHEN 'QUESTIONS_250' THEN v_total_questions >= 250
             WHEN 'QUESTIONS_500' THEN v_total_questions >= 500
             WHEN 'QUESTIONS_1000' THEN v_total_questions >= 1000
             WHEN 'QUESTIONS_2500' THEN v_total_questions >= 2500
             WHEN 'QUESTIONS_5000' THEN v_total_questions >= 5000
             WHEN 'QUESTIONS_10000' THEN v_total_questions >= 10000
             WHEN 'QUESTIONS_25000' THEN v_total_questions >= 25000
             WHEN 'ACCURACY_70' THEN v_total_questions >= 30 AND v_accuracy >= 70
             WHEN 'ACCURACY_80' THEN v_total_questions >= 50 AND v_accuracy >= 80
             WHEN 'ACCURACY_85' THEN v_total_questions >= 100 AND v_accuracy >= 85
             WHEN 'ACCURACY_90' THEN v_total_questions >= 250 AND v_accuracy >= 90
             WHEN 'ACCURACY_95' THEN v_total_questions >= 500 AND v_accuracy >= 95
             WHEN 'REVIEWS_1' THEN v_reviews >= 1
             WHEN 'REVIEWS_10' THEN v_reviews >= 10
             WHEN 'REVIEWS_50' THEN v_reviews >= 50
             WHEN 'REVIEWS_100' THEN v_reviews >= 100
             WHEN 'REVIEWS_250' THEN v_reviews >= 250
             WHEN 'REVIEWS_500' THEN v_reviews >= 500
             WHEN 'REVIEWS_1000' THEN v_reviews >= 1000
             WHEN 'SIMULADOS_1' THEN v_simulados >= 1
             WHEN 'SIMULADOS_5' THEN v_simulados >= 5
             WHEN 'SIMULADOS_10' THEN v_simulados >= 10
             WHEN 'SIMULADOS_25' THEN v_simulados >= 25
             WHEN 'SIMULADOS_50' THEN v_simulados >= 50
             WHEN 'SIMULADOS_100' THEN v_simulados >= 100
             WHEN 'PLAN_DAY_DONE' THEN v_plan_days_done >= 1
             WHEN 'PLAN_WEEK_DONE' THEN v_plan_days_total > 0
               AND v_plan_days_done >= v_plan_days_total
             WHEN 'PLAN_ADHERENCE_80' THEN v_adherence >= 80
             WHEN 'PLAN_ADHERENCE_90' THEN v_adherence >= 90
             WHEN 'PLAN_MASTER_4_WEEKS' THEN v_adherence >= 90
               AND v_streak_record >= 28
             WHEN 'REPLAN_FAST_RECOVERY' THEN false
             WHEN 'REPLAN_ROUTE_TURN' THEN false
             WHEN 'COVERAGE_FIRST_TOPIC' THEN v_distinct_topics >= 1
             WHEN 'COVERAGE_25_PCT' THEN v_coverage_pct >= 25
             WHEN 'COVERAGE_50_PCT' THEN v_coverage_pct >= 50
             WHEN 'COVERAGE_75_PCT' THEN v_coverage_pct >= 75
             WHEN 'COVERAGE_90_PCT' THEN v_coverage_pct >= 90
             WHEN 'COVERAGE_100_PCT' THEN v_coverage_pct >= 100
             WHEN 'TIME_MORNING' THEN v_morning >= 5
             WHEN 'TIME_AFTERNOON' THEN v_afternoon >= 5
             WHEN 'TIME_NIGHT' THEN v_night >= 5
             WHEN 'DISCIPLINE_STRONG_POINT' THEN v_best_disc_30 >= 85
             WHEN 'DISCIPLINE_SPECIALIST' THEN v_best_disc_50 >= 90
             WHEN 'PERFORMANCE_APPROVAL_RANGE' THEN v_simulados >= 3
               AND v_simulado_avg >= 90
             ELSE false
           END AS eligible
      FROM unnest(v_pending_ids) WITH ORDINALITY AS p (id, ordinality)
  ) req;

  -- Grava só o elegível; id sem fato é filtrado (não grava, não retorna).
  WITH inserted AS (
    INSERT INTO public.achievement_unlocks (user_id, achievement_id)
    SELECT v_user_id, req.id
      FROM unnest(v_eligible_ids) AS req (id)
    ON CONFLICT (user_id, achievement_id) DO NOTHING
    RETURNING achievement_id
  )
  SELECT coalesce(
           array_agg(achievement_id
                     ORDER BY array_position(v_eligible_ids, achievement_id)),
           '{}'::text[])
    INTO v_newly_ids
    FROM inserted;

  -- Trilha só do que gravou de novo nesta chamada.
  IF cardinality(v_newly_ids) > 0 THEN
    INSERT INTO public.audit_logs (actor_user_id, target_user_id, action, metadata)
    VALUES (
      v_user_id,
      v_user_id,
      'ACHIEVEMENT_UNLOCK_RECORDED',
      jsonb_build_object('achievementIds', to_jsonb(v_newly_ids))
    );
  END IF;

  -- Trilha do filtrado por falta de fato, sem spam do mesmo conjunto.
  IF cardinality(v_rejected_ids) > 0
     AND NOT EXISTS (
       SELECT 1
         FROM public.audit_logs a
        WHERE a.actor_user_id = v_user_id
          AND a.action = 'ACHIEVEMENT_UNLOCK_REJECTED'
          AND a.metadata -> 'achievementIds' = to_jsonb(v_rejected_ids)
          AND a.created_at >= now() - interval '24 hours'
     ) THEN
    INSERT INTO public.audit_logs (actor_user_id, target_user_id, action, metadata)
    VALUES (
      v_user_id,
      v_user_id,
      'ACHIEVEMENT_UNLOCK_REJECTED',
      jsonb_build_object('achievementIds', to_jsonb(v_rejected_ids))
    );
  END IF;

  -- Retorna, na ordem pedida, só o que está persistido (antes ou agora).
  RETURN QUERY
    SELECT u.achievement_id, u.unlocked_at
      FROM unnest(p_achievement_ids) WITH ORDINALITY AS req (id, ordinality)
      JOIN public.achievement_unlocks u
        ON u.user_id = v_user_id AND u.achievement_id = req.id
     ORDER BY req.ordinality;
END;
$$;

REVOKE ALL ON FUNCTION public.record_achievement_unlocks(text[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_achievement_unlocks(text[])
  TO authenticated;

COMMENT ON FUNCTION public.record_achievement_unlocks(text[]) IS
  'Conquistas 25/12/2026 (fase 3, fechamento; ideia 7 de 24/12): grava desbloqueio do auth.uid() só se o fato recalculado no SQL atinge o limiar (espelho do app); id sem fato é filtrado sem gravar/retornar, já persistido retorna sem revalidar, REPLAN_* nunca grava (fato 0). Trilha em audit_logs do gravado de novo e do rejeitado (dedup 24h). Média de simulados = acertos totais ÷ questões totais (fase 3B), sem score_percentage. Aplicar depois de 20261224_conquistas_validacao_fatos.sql.';
