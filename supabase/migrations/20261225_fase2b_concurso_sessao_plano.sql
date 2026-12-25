-- ============================================================================
-- Fase 2B (25/12/2026) — integridade transacional: concurso, sessão, plano.
--
-- Item 2 — concurso ativo único atômico:
--   Criar/ativar fazia "desativar todos" + "ativar alvo" em chamadas
--   separadas: janela com ZERO concursos ativos e, em ativações
--   simultâneas, risco de DOIS ativos. A RPC activate_user_target_atomic
--   trava as linhas do usuário (FOR UPDATE), confere a meta no CAS do A2
--   (conflito = nada muda, o chamador relê/reaplica) e troca o ativo numa
--   transação só. O índice parcial uq_user_targets_single_active garante
--   no banco que dois ativos não coexistem nem por escrita fora da action.
--
-- Item 8 — disciplina nova não some/desvincula em silêncio (parte banco):
--   generate_study_plan_atomic é reescrita a partir da versão do A0
--   (archive-first + target_id preservados) com UMA mudança: o replace de
--   vínculos só desvincula os ids de expected_current_discipline_ids (os
--   que existiam quando o wizard foi lido). Disciplina vinculada depois
--   da leitura, em outra aba, sobrevive à geração. Payload sem o campo =
--   chamador legado, troca todos (comportamento anterior).
--
-- Item 3 — finalizar sessão idempotente / cancelar não apaga finalizada:
--   resolvido no código (CAS finished_at IS NULL), sem mudança de schema.
--
-- NÃO aplicada automaticamente: aplicar manualmente no Supabase.
-- Consequência de NÃO aplicar: o código novo cai no caminho legado de
-- ativar/criar concurso (funciona, sem a garantia atômica) e o replace de
-- disciplinas volta a trocar todos os vínculos; sessão e ciclo legado já
-- ficam corrigidos só com o código.
--
-- Pré-check antes de aplicar (deve retornar 0 linhas; se retornar alguma,
-- resolver os ativos duplicados manualmente antes — a criação do índice
-- único falha com duplicados, sem apagar dado nenhum; as RPCs acima do
-- índice já ficam criadas mesmo se ele falhar):
--   SELECT user_id, count(*) FROM public.user_targets
--   WHERE is_active IS TRUE GROUP BY user_id HAVING count(*) > 1;
--
-- Idempotente. Não apaga dados.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Item 2: troca atômica do concurso ativo.
-- p_check_meta = true  -> CAS sobre main_study_source (ativar/desarquivar):
--                         meta divergente devolve {activated:false,
--                         conflict:true} SEM desativar ninguém.
-- p_check_meta = false -> só troca o ativo (concurso recém-criado inativo).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_user_target_atomic(
  p_target_id UUID,
  p_check_meta BOOLEAN DEFAULT false,
  p_expected_main_study_source TEXT DEFAULT NULL,
  p_new_main_study_source TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_user UUID := auth.uid();
  v_current_meta TEXT;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'concurso_not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_target_id IS NULL THEN
    RAISE EXCEPTION 'concurso_invalid_payload' USING ERRCODE = '22023';
  END IF;

  -- Serializa ativações do mesmo usuário: a segunda espera a primeira
  -- commitar e enxerga o estado final dela — nunca dois ativos, nunca
  -- zero visível para quem lê fora da transação.
  PERFORM 1 FROM public.user_targets
  WHERE user_id = v_user
  ORDER BY id
  FOR UPDATE;

  SELECT main_study_source INTO v_current_meta
  FROM public.user_targets
  WHERE id = p_target_id AND user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'concurso_not_found' USING ERRCODE = '22023';
  END IF;

  -- CAS da meta (A2) ANTES de desativar qualquer um.
  IF COALESCE(p_check_meta, false)
     AND v_current_meta IS DISTINCT FROM p_expected_main_study_source THEN
    RETURN jsonb_build_object('activated', false, 'conflict', true);
  END IF;

  UPDATE public.user_targets
  SET is_active = false
  WHERE user_id = v_user AND id <> p_target_id AND is_active IS TRUE;

  UPDATE public.user_targets
  SET is_active = true,
      main_study_source = CASE
        WHEN COALESCE(p_check_meta, false) THEN p_new_main_study_source
        ELSE main_study_source
      END
  WHERE id = p_target_id AND user_id = v_user;

  RETURN jsonb_build_object('activated', true, 'conflict', false);
END;
$func$;

REVOKE ALL ON FUNCTION public.activate_user_target_atomic(UUID, BOOLEAN, TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_user_target_atomic(UUID, BOOLEAN, TEXT, TEXT)
  TO authenticated;

-- ----------------------------------------------------------------------------
-- Item 8: generate_study_plan_atomic (base A0) + guarda do replace.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_study_plan_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_user UUID := auth.uid();
  v_target_id UUID;
  v_profile JSONB;
  v_replace JSONB;
  v_expected JSONB;
  v_plan JSONB;
  v_items JSONB;
  v_hours INT;
  v_exp TEXT;
  v_d JSONB;
  v_it JSONB;
  v_version INT;
  v_plan_id UUID;
  v_plan_name TEXT;
  v_target_exam TEXT;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'g21_not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
  END IF;

  IF (p_payload->>'target_id') IS NOT NULL THEN
    BEGIN
      v_target_id := (p_payload->>'target_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
    END;
    PERFORM 1 FROM public.user_targets WHERE id = v_target_id AND user_id = v_user;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'g21_target_not_found' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 1) prefs do perfil (seção opcional; UPDATE own).
  v_profile := p_payload->'profile';
  IF v_profile IS NOT NULL THEN
    IF jsonb_typeof(v_profile) <> 'object' THEN
      RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
    END IF;
    IF (v_profile->>'weekly_study_hours') IS NOT NULL THEN
      v_hours := (v_profile->>'weekly_study_hours')::int;
      IF v_hours < 1 OR v_hours > 168 THEN
        RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
      END IF;
      UPDATE public.profiles SET weekly_study_hours = v_hours WHERE id = v_user;
    END IF;
    IF (v_profile->>'experience_level') IS NOT NULL THEN
      v_exp := btrim(v_profile->>'experience_level');
      IF v_exp NOT IN ('BEGINNER', 'INTERMEDIATE', 'ADVANCED') THEN
        RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
      END IF;
      UPDATE public.profiles SET experience_level = v_exp WHERE id = v_user;
    END IF;
  END IF;

  -- 2) troca de vínculos (seção opcional; exige target).
  v_replace := p_payload->'replace_disciplines';
  -- Fase 2B item 8: vínculos que existiam quando o wizard foi lido.
  -- O replace só desvincula ESSES; disciplina vinculada depois da leitura
  -- (outra aba) sobrevive — antes o DELETE apagava todos os vínculos do
  -- concurso e a disciplina nova sumia/desvinculava em silêncio.
  -- Ausente/NULL = chamador legado: troca todos (comportamento anterior).
  v_expected := p_payload->'expected_current_discipline_ids';
  IF v_expected IS NOT NULL AND jsonb_typeof(v_expected) <> 'array' THEN
    RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
  END IF;
  IF v_replace IS NOT NULL THEN
    IF v_target_id IS NULL OR jsonb_typeof(v_replace) <> 'array' THEN
      RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
    END IF;
    FOR v_d IN SELECT * FROM jsonb_array_elements(v_replace) LOOP
      IF jsonb_typeof(v_d) <> 'object' OR (v_d->>'discipline_id') IS NULL THEN
        RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
      END IF;
      PERFORM 1 FROM public.disciplines WHERE id = (v_d->>'discipline_id')::uuid;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    IF v_expected IS NOT NULL THEN
      FOR v_d IN SELECT * FROM jsonb_array_elements(v_expected) LOOP
        IF jsonb_typeof(v_d) <> 'string' THEN
          RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
        END IF;
        BEGIN
          PERFORM (v_d #>> '{}')::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
        END;
      END LOOP;
    END IF;
    DELETE FROM public.user_disciplines
    WHERE user_id = v_user AND target_id = v_target_id
      AND (
        v_expected IS NULL
        OR discipline_id IN (
          SELECT (e)::uuid FROM jsonb_array_elements_text(v_expected) AS e
        )
      );
    INSERT INTO public.user_disciplines (user_id, target_id, discipline_id, status)
    SELECT DISTINCT v_user, v_target_id, (d->>'discipline_id')::uuid, 'STUDYING'
    FROM jsonb_array_elements(v_replace) AS d
    ON CONFLICT (user_id, target_id, discipline_id) DO NOTHING;
  END IF;

  -- 3) plano + itens (atômicos entre si e com o resto).
  v_plan := p_payload->'plan';
  v_items := p_payload->'items';
  IF v_plan IS NULL OR jsonb_typeof(v_plan) <> 'object'
     OR v_items IS NULL OR jsonb_typeof(v_items) <> 'array'
     OR jsonb_array_length(v_items) < 1 OR jsonb_array_length(v_items) > 2000 THEN
    RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
  END IF;
  IF (v_plan->>'weekly_minutes')::int IS NULL
     OR (v_plan->>'weekly_minutes')::int <= 0 THEN
    RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
  END IF;
  FOR v_it IN SELECT * FROM jsonb_array_elements(v_items) LOOP
    IF (v_it->>'discipline_id') IS NULL
       OR (v_it->>'day_of_week')::int IS NULL
       OR (v_it->>'day_of_week')::int < 0 OR (v_it->>'day_of_week')::int > 6
       OR (v_it->>'duration_minutes')::int IS NULL
       OR (v_it->>'duration_minutes')::int <= 0 THEN
      RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.disciplines WHERE id = (v_it->>'discipline_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'g21_invalid_payload' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- A0 item 1: arquiva o anterior ANTES de inserir o novo (archive-first,
  -- como no g14). Com uq_study_plans_single_active, inserir ACTIVE com
  -- outro ACTIVE pendente viola a unicidade na hora (23505), mesmo com o
  -- arquivamento logo depois na mesma transação. Em geração concorrente,
  -- o perdedor recebe 23505 e o retry funciona; nunca sobram 2 ACTIVE.
  UPDATE public.study_plans
  SET active = false, status = 'ARCHIVED', archived_at = timezone('utc', now())
  WHERE user_id = v_user AND active IS TRUE;

  SELECT count(*) + 1 INTO v_version FROM public.study_plans WHERE user_id = v_user;
  SELECT target_exam INTO v_target_exam FROM public.user_targets
  WHERE user_id = v_user AND is_active IS TRUE
  ORDER BY created_at DESC LIMIT 1;

  v_plan_name := COALESCE(v_target_exam, 'Plano de Estudos') || ' — v' || v_version::text;

  -- P0-1 preservado: target_id gravado no mesmo INSERT do plano.
  INSERT INTO public.study_plans (
    user_id, target_id, version, name, plan_type, status, weekly_minutes,
    generated_reason, active, start_date
  ) VALUES (
    v_user, v_target_id, v_version, v_plan_name,
    COALESCE(NULLIF(btrim(v_plan->>'plan_type'), ''), 'CRONOGRAMA_SEMANAL'),
    'ACTIVE',
    (v_plan->>'weekly_minutes')::int,
    COALESCE(NULLIF(btrim(v_plan->>'reason'), ''), 'manual'),
    true,
    NULLIF(v_plan->>'start_date', '')::date
  )
  RETURNING id INTO v_plan_id;

  INSERT INTO public.study_plan_items (
    study_plan_id, discipline_id, day_of_week, duration_minutes,
    priority, priority_score, recommended_sessions
  )
  SELECT
    v_plan_id,
    (i->>'discipline_id')::uuid,
    (i->>'day_of_week')::int,
    (i->>'duration_minutes')::int,
    COALESCE((i->>'priority')::int, 1),
    COALESCE((i->>'priority_score')::numeric, 0),
    COALESCE((i->>'recommended_sessions')::int, 1)
  FROM jsonb_array_elements(v_items) AS i;

  RETURN jsonb_build_object('plan_id', v_plan_id, 'version', v_version);
END;
$func$;

REVOKE ALL ON FUNCTION public.generate_study_plan_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_study_plan_atomic(JSONB) TO authenticated;

-- Garantia no banco: no máximo 1 concurso ativo por usuário. Por último de
-- propósito: mesmo se a criação do índice falhar por ativo duplicado
-- pré-existente, as RPCs acima já ficaram corrigidas.
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_targets_single_active
  ON public.user_targets (user_id)
  WHERE is_active IS TRUE;
