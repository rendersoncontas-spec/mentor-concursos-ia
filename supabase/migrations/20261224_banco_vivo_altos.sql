-- ============================================================================
-- Banco vivo (24/12/2026) — correção dos altos conferidos no Supabase vivo.
--
-- NÃO aplicada automaticamente: revisar e aplicar manualmente, DEPOIS do
-- deploy do código que usa a RPC record_audit_logs (senão suporte,
-- moderação e cota do catálogo quebram entre aplicar e publicar — na
-- prática, aplicar e publicar na mesma janela). Idempotente, nenhum dado
-- apagado.
--
-- O que fecha:
--  1. EXECUTE de anon/PUBLIC nas funções de escrita e helpers; funções de
--     trigger sem EXECUTE para cliente (trigger não depende disso).
--  2. mentor_ai_take_call com teto duro no banco (10/hora, 30/dia,
--     60/dia global): parâmetro do chamador não infla cota nem queima a
--     global além disso. Env MENTOR_AI_* acima disso não tem efeito;
--     subir o teto é nova migration, de propósito.
--  3. record_achievement_unlocks: lote máximo = catálogo (70), ids sem
--     repetição e trilha em audit_logs de cada gravação. RESÍDUO honesto:
--     a RPC continua sem validar os FATOS (horas/questões/streak) — quem
--     deriva é o servidor; aluno chamando direto ainda desbloqueia para
--     SI (nunca para outro), agora com trilha. Fechar de vez exige
--     validar fatos no SQL ou escrita só via service_role.
--  4. audit_logs sem INSERT direto forjável: escrita só pela RPC
--     record_audit_logs (ator = auth.uid(), allowlist de ações do app,
--     lote e metadata limitados). SELECT do próprio autor/admin fica.
--  5. exams com autoria (created_by): cria quem está logado, edita o
--     autor ou a equipe; questions só equipe escreve; subtopics insert
--     com autoria forçada + cota do trigger A3, update/delete só equipe.
--  6. Bucket avatars com teto de 512 KB e MIME jpeg/png/webp (mesma
--     regra do servidor; leitura pública e pasta do dono já estavam ok).
--  7. profiles: trigger guarda id/email/created_at/onboarding e tetos
--     de avatar_url/preferences contra UPDATE direto na API, sem barrar
--     edição legítima (metas, planejamento, suporte, backfill Google).
--  8. Grants de tabela: anon sem escrita em public; ninguém com
--     TRUNCATE/REFERENCES/TRIGGER via API.
--
-- PASSOS MANUAIS DE PAINEL (não são migration, não alterar por SQL):
--  - Authentication: senha mínima 6 -> 8+; ligar "Require current
--    password when updating"; Site URL e Redirect URLs apontando para o
--    domínio publicado (mentor-concursos-ia-bz11-ashen.vercel.app) sem
--    curinga /** amplo; Google continua desligado até o login dele.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. EXECUTE das funções: app só authenticated; trigger nenhum cliente.
--    Loop com to_regprocedure: assinatura ausente neste ambiente é pulada,
--    não quebra a migration. REVOKE de anon é explícito (revogar só de
--    PUBLIC não tira o grant direto que o Supabase concede a anon).
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_sig text;
  v_app text[] := ARRAY[
    'activate_study_cycle(uuid)',
    'apply_review_answer(uuid, uuid, uuid, integer, text, timestamptz, jsonb, jsonb)',
    'confirm_edital_import(uuid, jsonb)',
    'consume_email_rate_limit(text)',
    'create_study_cycle_atomic(jsonb)',
    'generate_study_plan_atomic(jsonb)',
    'get_global_ranking(text, uuid, integer)',
    'get_public_study_profile(uuid, uuid)',
    'get_ranking_top1_counts(uuid)',
    'get_user_role(uuid)',
    'normalize_text(text)',
    'ranking_safe_metadata_number(jsonb)',
    'reconcile_study_cycle(uuid, jsonb, jsonb)',
    'reorder_study_cycle_items_atomic(uuid, uuid[])',
    'update_study_cycle_atomic(jsonb)'
  ];
  v_trigger text[] := ARRAY[
    'check_profiles_study_days_distinct()',
    'enforce_catalog_quota()',
    'record_catalog_contribution()',
    'handle_new_user()',
    'handle_new_user_role()',
    'handle_study_cycle_updated()'
  ];
BEGIN
  FOREACH v_sig IN ARRAY v_app LOOP
    IF to_regprocedure('public.' || v_sig) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', v_sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', v_sig);
    END IF;
  END LOOP;
  FOREACH v_sig IN ARRAY v_trigger LOOP
    IF to_regprocedure('public.' || v_sig) IS NOT NULL THEN
      EXECUTE format(
        'REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', v_sig);
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 2. mentor_ai_take_call com teto duro (corpo da A3, só os clamps mudam).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_ai_take_call(
  p_max_per_hour integer,
  p_max_per_day integer,
  p_max_per_day_global integer
)
RETURNS TABLE (allowed boolean, retry_after_seconds integer, scope text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_hour_start timestamptz := (date_trunc('hour', timezone('utc', v_now)) AT TIME ZONE 'utc');
  v_day_start timestamptz := (date_trunc('day', timezone('America/Sao_Paulo', v_now)) AT TIME ZONE 'America/Sao_Paulo');
  -- Teto duro do banco vivo: parâmetro maior é cortado aqui.
  v_max_hour integer := least(10, greatest(1, coalesce(p_max_per_hour, 4)));
  v_max_day integer := least(30, greatest(1, coalesce(p_max_per_day, 12)));
  v_max_global integer := least(60, greatest(1, coalesce(p_max_per_day_global, 60)));
  v_hour_count integer;
  v_day_count integer;
  v_global_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'mentor_ai_take_call exige sessao autenticada.' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('mentor_ai_take_call', 0));

  DELETE FROM public.mentor_ai_rate_limit_counters
  WHERE window_start < v_day_start - interval '1 day';

  SELECT coalesce((
    SELECT call_count FROM public.mentor_ai_rate_limit_counters
    WHERE subject_key = v_user_id::text AND window_kind = 'hour' AND window_start = v_hour_start
  ), 0) INTO v_hour_count;
  SELECT coalesce((
    SELECT call_count FROM public.mentor_ai_rate_limit_counters
    WHERE subject_key = v_user_id::text AND window_kind = 'day' AND window_start = v_day_start
  ), 0) INTO v_day_count;
  SELECT coalesce((
    SELECT call_count FROM public.mentor_ai_rate_limit_counters
    WHERE subject_key = 'global' AND window_kind = 'global_day' AND window_start = v_day_start
  ), 0) INTO v_global_count;

  IF v_hour_count >= v_max_hour THEN
    RETURN QUERY SELECT false,
      greatest(1, ceil(extract(epoch FROM (v_hour_start + interval '1 hour' - v_now)))::integer),
      'HOUR'::text;
    RETURN;
  END IF;
  IF v_day_count >= v_max_day THEN
    RETURN QUERY SELECT false,
      greatest(1, ceil(extract(epoch FROM (v_day_start + interval '1 day' - v_now)))::integer),
      'DAY'::text;
    RETURN;
  END IF;
  IF v_global_count >= v_max_global THEN
    RETURN QUERY SELECT false,
      greatest(1, ceil(extract(epoch FROM (v_day_start + interval '1 day' - v_now)))::integer),
      'GLOBAL'::text;
    RETURN;
  END IF;

  INSERT INTO public.mentor_ai_rate_limit_counters
    (subject_key, user_id, window_kind, window_start, call_count, updated_at)
  VALUES
    (v_user_id::text, v_user_id, 'hour', v_hour_start, 1, v_now),
    (v_user_id::text, v_user_id, 'day', v_day_start, 1, v_now),
    ('global', NULL, 'global_day', v_day_start, 1, v_now)
  ON CONFLICT (subject_key, window_kind, window_start) DO UPDATE
    SET call_count = public.mentor_ai_rate_limit_counters.call_count + 1,
        updated_at = excluded.updated_at;

  RETURN QUERY SELECT true, 0, NULL::text;
END;
$$;

REVOKE ALL ON FUNCTION public.mentor_ai_take_call(integer, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mentor_ai_take_call(integer, integer, integer)
  TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. record_achievement_unlocks: lote do tamanho do catálogo, sem id
--    repetido e com trilha em audit_logs (ver resíduo no cabeçalho).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_achievement_unlocks(p_achievement_ids text[])
RETURNS TABLE (achievement_id text, unlocked_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_id text;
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
    IF v_id IS NULL OR v_id NOT IN (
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
    ) THEN
      RAISE EXCEPTION 'Conquista desconhecida: %', coalesce(v_id, '(nula)')
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  INSERT INTO public.achievement_unlocks (user_id, achievement_id)
  SELECT v_user_id, requested.id
    FROM unnest(p_achievement_ids) AS requested (id)
  ON CONFLICT (user_id, achievement_id) DO NOTHING;

  -- Trilha: desbloqueio fora do fluxo do servidor fica visível.
  INSERT INTO public.audit_logs (actor_user_id, target_user_id, action, metadata)
  VALUES (
    v_user_id,
    v_user_id,
    'ACHIEVEMENT_UNLOCK_RECORDED',
    jsonb_build_object('achievementIds', to_jsonb(p_achievement_ids))
  );

  RETURN QUERY
    SELECT u.achievement_id, u.unlocked_at
      FROM public.achievement_unlocks u
     WHERE u.user_id = v_user_id
       AND u.achievement_id = ANY (p_achievement_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.record_achievement_unlocks(text[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_achievement_unlocks(text[])
  TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. audit_logs: escrita só pela RPC com allowlist; INSERT direto fechado.
--    Allowlist = ações que o app emite hoje (suporte, papel, moderação e
--    cota do catálogo). Ação nova no app exige atualizar esta lista.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_audit_logs(p_entries jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_entry jsonb;
  v_action text;
  v_target text;
  v_metadata jsonb;
  v_count integer := 0;
  v_allowed text[] := ARRAY[
    'SUPPORT_SESSION_STARTED', 'SUPPORT_SESSION_ENDED', 'ROLE_CHANGED',
    'CATALOG_MODERATION_DELETE',
    'CATALOG_DISCIPLINE_CREATED', 'CATALOG_TOPIC_CREATED',
    'CATALOG_SUBTOPIC_CREATED',
    'SUPPORT_SAVE_DASHBOARD_LAYOUT', 'SUPPORT_RESET_DASHBOARD_LAYOUT',
    'SUPPORT_SAVE_WEEKLY_GOALS', 'SUPPORT_SWITCH_ACTIVE_TARGET',
    'SUPPORT_SAVE_USER_EXAM', 'SUPPORT_DELETE_USER_EXAM',
    'SUPPORT_ADD_USER_DISCIPLINE', 'SUPPORT_REMOVE_USER_DISCIPLINE',
    'SUPPORT_UPDATE_DISCIPLINE_APPEARANCE',
    'SUPPORT_SET_EDITAL_TOPIC_PROGRESS',
    'SUPPORT_DELETE_EDITAL_TOPIC_PROGRESS',
    'SUPPORT_IMPORT_EDITAL_TOPIC_PROGRESS',
    'SUPPORT_ADD_TOPIC_TO_REVIEW', 'SUPPORT_SET_REVIEW_ITEM_FLAG',
    'SUPPORT_START_REVIEW_SESSION', 'SUPPORT_ANSWER_REVIEW_CARD',
    'SUPPORT_FINALIZE_REVIEW_SESSION', 'SUPPORT_DISCARD_REVIEW_SESSION',
    'SUPPORT_SAVE_SIMULADO_RECORD', 'SUPPORT_DELETE_SIMULADO_RECORD',
    'SUPPORT_CREATE_SIMULADO', 'SUPPORT_SAVE_SIMULADO_ANSWERS',
    'SUPPORT_FINISH_SIMULADO', 'SUPPORT_DELETE_SIMULADO',
    'SUPPORT_CANCEL_SIMULADO', 'SUPPORT_ADD_QUESTION_TO_STUDY_LIST',
    'SUPPORT_ACTIVATE_CYCLE', 'SUPPORT_PAUSE_CYCLE',
    'SUPPORT_DELETE_CYCLE', 'SUPPORT_REORDER_CYCLE_ITEMS',
    'SUPPORT_UPDATE_FULL_CYCLE', 'SUPPORT_SKIP_CYCLE_ITEM',
    'SUPPORT_CONCLUDE_CYCLE_ROUND', 'SUPPORT_START_STUDY_SESSION',
    'SUPPORT_FINISH_STUDY_SESSION', 'SUPPORT_UPDATE_STUDY_SESSION',
    'SUPPORT_DELETE_STUDY_SESSION', 'SUPPORT_CANCEL_STUDY_SESSION',
    'SUPPORT_SAVE_MANUAL_STUDY_TIME', 'SUPPORT_DELETE_MANUAL_STUDY_TIME',
    'SUPPORT_GENERATE_STUDY_PLAN', 'SUPPORT_DEACTIVATE_STUDY_PLAN',
    'SUPPORT_ACTIVATE_PLAN', 'SUPPORT_TOGGLE_PAUSE_PLAN',
    'SUPPORT_DUPLICATE_PLAN', 'SUPPORT_DELETE_PLAN',
    'SUPPORT_SAVE_PLANNING_PREFERENCES', 'SUPPORT_RUN_REPLANNING',
    'SUPPORT_UNDO_REPLANNING', 'SUPPORT_CLOSE_BLOCK_MANUALLY',
    'SUPPORT_SET_AUTO_REPLAN_PREFERENCE', 'SUPPORT_PULL_PENDING_TO_TODAY'
  ];
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'record_audit_logs exige sessao autenticada.'
      USING ERRCODE = '42501';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array'
     OR jsonb_array_length(p_entries) = 0
     OR jsonb_array_length(p_entries) > 500 THEN
    RAISE EXCEPTION 'record_audit_logs: lote invalido.' USING ERRCODE = '22023';
  END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
    IF jsonb_typeof(v_entry) <> 'object' THEN
      RAISE EXCEPTION 'record_audit_logs: entrada invalida.' USING ERRCODE = '22023';
    END IF;
    v_action := v_entry ->> 'action';
    IF v_action IS NULL OR NOT (v_action = ANY (v_allowed)) THEN
      RAISE EXCEPTION 'record_audit_logs: acao nao permitida: %',
        coalesce(v_action, '(nula)') USING ERRCODE = '22023';
    END IF;
    v_target := v_entry ->> 'target_user_id';
    IF v_target IS NOT NULL AND v_target !~
       '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'record_audit_logs: target_user_id invalido.'
        USING ERRCODE = '22023';
    END IF;
    v_metadata := coalesce(v_entry -> 'metadata', '{}'::jsonb);
    IF jsonb_typeof(v_metadata) <> 'object'
       OR pg_column_size(v_metadata) > 8192 THEN
      RAISE EXCEPTION 'record_audit_logs: metadata invalido.'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.audit_logs (actor_user_id, target_user_id, action, metadata)
    VALUES (v_actor, v_target::uuid, v_action, v_metadata);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.record_audit_logs(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_audit_logs(jsonb) TO authenticated;

-- Fecha o INSERT direto: cai qualquer policy de escrita e o grant some.
-- SELECT (próprio autor/admin) continua como está.
DO $$
DECLARE
  v_policy record;
BEGIN
  FOR v_policy IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'audit_logs'
      AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.audit_logs',
                   v_policy.policyname);
  END LOOP;
END $$;

REVOKE INSERT, UPDATE, DELETE ON public.audit_logs
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. exams com autoria; questions só equipe; subtopics autoria+cota.
-- ----------------------------------------------------------------------------
ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS created_by uuid
    REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.exams
  ALTER COLUMN created_by SET DEFAULT auth.uid();
CREATE INDEX IF NOT EXISTS idx_exams_created_by ON public.exams(created_by);

DO $$
DECLARE
  v_policy record;
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['exams', 'questions', 'subtopics'] LOOP
    FOR v_policy IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = v_table
        AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',
                     v_policy.policyname, v_table);
    END LOOP;
  END LOOP;
END $$;

-- exams: criação legítima de usuário comum continua; editar/apagar, só
-- autor ou equipe. Linha legada sem autor: só equipe mexe.
CREATE POLICY "Exams: criar com autoria" ON public.exams
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    OR public.get_user_role(auth.uid()) IN ('admin', 'moderator')
  );
CREATE POLICY "Exams: editar autor ou equipe" ON public.exams
  FOR UPDATE TO authenticated
  USING (
    created_by = auth.uid()
    OR public.get_user_role(auth.uid()) IN ('admin', 'moderator')
  )
  WITH CHECK (
    created_by = auth.uid()
    OR public.get_user_role(auth.uid()) IN ('admin', 'moderator')
  );
CREATE POLICY "Exams: excluir autor ou equipe" ON public.exams
  FOR DELETE TO authenticated
  USING (
    created_by = auth.uid()
    OR public.get_user_role(auth.uid()) IN ('admin', 'moderator')
  );

-- questions: conteúdo de seed/equipe, sem criação legítima de aluno.
CREATE POLICY "Questions: criar so equipe" ON public.questions
  FOR INSERT TO authenticated
  WITH CHECK (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));
CREATE POLICY "Questions: editar so equipe" ON public.questions
  FOR UPDATE TO authenticated
  USING (public.get_user_role(auth.uid()) IN ('admin', 'moderator'))
  WITH CHECK (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));
CREATE POLICY "Questions: excluir so equipe" ON public.questions
  FOR DELETE TO authenticated
  USING (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));

-- subtopics: import de edital cria como aluno, com autoria forçada e
-- cota pelo trigger A3 (recriado aqui para garantir que existe).
CREATE POLICY "Subtopics: criar com autoria" ON public.subtopics
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    OR public.get_user_role(auth.uid()) IN ('admin', 'moderator')
  );
CREATE POLICY "Subtopics: editar so equipe" ON public.subtopics
  FOR UPDATE TO authenticated
  USING (public.get_user_role(auth.uid()) IN ('admin', 'moderator'))
  WITH CHECK (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));
CREATE POLICY "Subtopics: excluir so equipe" ON public.subtopics
  FOR DELETE TO authenticated
  USING (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));

DROP TRIGGER IF EXISTS trg_subtopics_catalog_quota ON public.subtopics;
CREATE TRIGGER trg_subtopics_catalog_quota
  BEFORE INSERT ON public.subtopics
  FOR EACH ROW EXECUTE FUNCTION public.enforce_catalog_quota('subtopic', '2500');
DROP TRIGGER IF EXISTS trg_subtopics_catalog_record ON public.subtopics;
CREATE TRIGGER trg_subtopics_catalog_record
  AFTER INSERT ON public.subtopics
  FOR EACH ROW EXECUTE FUNCTION public.record_catalog_contribution('subtopic');

-- ----------------------------------------------------------------------------
-- 6. Bucket avatars: mesmo teto/MIME que o servidor já valida.
-- ----------------------------------------------------------------------------
UPDATE storage.buckets
SET file_size_limit = 524288,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'avatars';

-- ----------------------------------------------------------------------------
-- 7. profiles: guarda de campos privilegiados contra UPDATE direto.
--    to_jsonb para coluna opcional ausente não quebrar a função.
--    auth.uid() NULL (seed/SQL/service role) passa; suporte continua
--    editando metas/planejamento do aluno (campos não guardados aqui).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_privileged_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb := to_jsonb(NEW);
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'profiles.id nao pode mudar.' USING ERRCODE = '42501';
  END IF;

  -- E-mail do perfil só nasce (trigger/backfill Google com vazio);
  -- trocar e-mail é pelo provedor de auth, nunca por UPDATE direto.
  IF (v_new ->> 'email') IS DISTINCT FROM (v_old ->> 'email')
     AND coalesce(v_old ->> 'email', '') <> '' THEN
    RAISE EXCEPTION 'profiles.email nao pode ser alterado direto.'
      USING ERRCODE = '42501';
  END IF;

  IF (v_new ->> 'created_at') IS DISTINCT FROM (v_old ->> 'created_at') THEN
    RAISE EXCEPTION 'profiles.created_at nao pode mudar.'
      USING ERRCODE = '42501';
  END IF;

  -- Onboarding concluído não volta atrás por UPDATE direto.
  IF (v_old ->> 'onboarding_completed') = 'true'
     AND (v_new ->> 'onboarding_completed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'profiles.onboarding_completed nao pode regredir.'
      USING ERRCODE = '42501';
  END IF;

  -- Tetos do servidor (avatar 512 KB; preferences 32 KB) com margem.
  IF char_length(coalesce(v_new ->> 'avatar_url', '')) > 750000 THEN
    RAISE EXCEPTION 'profiles.avatar_url grande demais.'
      USING ERRCODE = '22023';
  END IF;
  IF pg_column_size(NEW.preferences) > 65536 THEN
    RAISE EXCEPTION 'profiles.preferences grande demais.'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_profile_privileged_fields()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_guard_privileged ON public.profiles;
CREATE TRIGGER trg_profiles_guard_privileged
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_privileged_fields();

-- ----------------------------------------------------------------------------
-- 8. Grants de tabela: anon sem escrita; sem TRUNCATE/REFERENCES/TRIGGER.
--    SELECT continua governado por RLS, como hoje.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table record;
BEGIN
  FOR v_table IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
      'ON public.%I FROM PUBLIC, anon', v_table.tablename);
    EXECUTE format(
      'REVOKE TRUNCATE, REFERENCES, TRIGGER '
      'ON public.%I FROM authenticated', v_table.tablename);
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_views
    WHERE schemaname = 'public' AND viewname = 'public_study_stats'
  ) THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER '
            'ON public.public_study_stats FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON public.public_study_stats TO authenticated';
  END IF;
END $$;

COMMENT ON FUNCTION public.record_audit_logs(jsonb) IS
  'Banco vivo 24/12/2026: unica escrita em audit_logs; ator=auth.uid(), allowlist de acoes do app.';
COMMENT ON FUNCTION public.mentor_ai_take_call(integer, integer, integer) IS
  'Banco vivo 24/12/2026: teto duro 10/hora, 30/dia, 60/dia global no banco.';
