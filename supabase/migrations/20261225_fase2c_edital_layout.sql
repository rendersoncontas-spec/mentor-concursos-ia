-- ============================================================================
-- Fase 2C (integridade transacional) — itens 4 e 5
-- 2026-12-25. Idempotente. NÃO aplicada por esta frente: aplicar no
-- Supabase antes/junto da publicação do código (o código tem fallback
-- legado para a janela pré-migration, com resíduo documentado na action).
--
-- Item 4 (customEdital/importação): a versão da tela é fingerprint no
-- app (edital-topics.ts) e a cota/autoria de tópicos/subtópicos da
-- importação passa pelo tracker no app (persist.ts) — sem DDL novo.
-- Aqui só reassertamos `created_by` (autoria) nas linhas globais, caso
-- a migration A3 (20261222_a3_catalog_quota_moderation.sql, que traz o
-- trigger de cota) ainda não tenha sido aplicada: sem a coluna, o app
-- removia o autor do insert para não quebrar.
--
-- Item 5 (layout de widgets): o dual-write tabela +
-- profiles.preferences vira UMA transação com CAS sobre o estado lido:
--  - alteração concorrente de layout (outra aba) vira conflito
--    `dashboard_layout_conflict`, nunca sobrescrita silenciosa;
--  - o merge das preferences acontece sobre a linha travada e só toca
--    a chave `dashboard_layout`: preferência de privacidade (ou
--    qualquer outra chave) alterada no meio é preservada;
--  - reorder só atualiza `position_order` das linhas existentes e
--    changes só `col_span`/`visible` dos alvos: o retrato de uma aba
--    não reverte tamanho/visibilidade/ordem gravados por outra.
-- SECURITY INVOKER de propósito: a RLS de quem chama continua valendo
-- (inclusive modo suporte); falha de RLS num destino marca só aquele
-- destino como não salvo, como no comportamento anterior.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Autoria nas linhas globais do catálogo (reasserto idempotente da A3).
-- ----------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.disciplines
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE IF EXISTS public.topics
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE IF EXISTS public.subtopics
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF to_regclass('public.disciplines') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_disciplines_created_by
      ON public.disciplines(created_by);
  END IF;
  IF to_regclass('public.topics') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_topics_created_by
      ON public.topics(created_by);
  END IF;
  IF to_regclass('public.subtopics') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_subtopics_created_by
      ON public.subtopics(created_by);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Tabela de layout (cria se a migration manual antiga não rodou).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_dashboard_layouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    widget_id VARCHAR(100) NOT NULL,
    position_order INT NOT NULL DEFAULT 0,
    col_span INT NOT NULL DEFAULT 1 CHECK (col_span BETWEEN 1 AND 3),
    row_span INT NOT NULL DEFAULT 1 CHECK (row_span BETWEEN 1 AND 2),
    visible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT user_widget_unique UNIQUE (user_id, widget_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_dashboard_layouts_user_widget_unique
  ON public.user_dashboard_layouts(user_id, widget_id);
CREATE INDEX IF NOT EXISTS idx_user_dashboard_layouts_user
  ON public.user_dashboard_layouts(user_id, position_order);

ALTER TABLE public.user_dashboard_layouts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_dashboard_layouts'
      AND policyname = 'Usuários podem visualizar seus próprios layouts do dashboard'
  ) THEN
    CREATE POLICY "Usuários podem visualizar seus próprios layouts do dashboard"
      ON public.user_dashboard_layouts FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_dashboard_layouts'
      AND policyname = 'Usuários podem inserir seus próprios layouts do dashboard'
  ) THEN
    CREATE POLICY "Usuários podem inserir seus próprios layouts do dashboard"
      ON public.user_dashboard_layouts FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_dashboard_layouts'
      AND policyname = 'Usuários podem atualizar seus próprios layouts do dashboard'
  ) THEN
    CREATE POLICY "Usuários podem atualizar seus próprios layouts do dashboard"
      ON public.user_dashboard_layouts FOR UPDATE
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_dashboard_layouts'
      AND policyname = 'Usuários podem excluir seus próprios layouts do dashboard'
  ) THEN
    CREATE POLICY "Usuários podem excluir seus próprios layouts do dashboard"
      ON public.user_dashboard_layouts FOR DELETE
      USING (auth.uid() = user_id);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Dual-write atômico com CAS.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_dashboard_layout_atomic(
  p_user_id uuid,
  p_mode text,
  p_records jsonb,
  p_changes jsonb,
  p_order jsonb,
  p_seed_profiles_layout jsonb,
  p_expected_table jsonb,
  p_expected_profiles_layout jsonb,
  p_check_profiles_layout boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_prefs jsonb;
  v_profile_found boolean := false;
  v_existing_layout jsonb;
  v_existing_canonical jsonb;
  v_current_table jsonb;
  v_new_layout jsonb;
  v_table_saved boolean := false;
  v_profiles_saved boolean := false;
  v_rows integer := 0;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'dashboard_layout_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_mode NOT IN ('reorder', 'changes')
     OR jsonb_typeof(coalesce(p_records, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_records, '[]'::jsonb)) > 128
     OR jsonb_typeof(coalesce(p_changes, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_changes, '[]'::jsonb)) > 128
     OR jsonb_typeof(coalesce(p_order, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_order, '[]'::jsonb)) > 128 THEN
    RAISE EXCEPTION 'dashboard_layout_invalid_payload' USING ERRCODE = '22023';
  END IF;

  -- Serializa escritores de layout do mesmo usuário (dual-write inteiro).
  PERFORM pg_advisory_xact_lock(hashtext('dashboard_layout:' || p_user_id::text));

  -- Linha de profiles travada: o merge lê as preferences ATUAIS (com a
  -- preferência de privacidade que outra aba acabou de gravar), nunca
  -- uma cópia velha lida pelo app.
  SELECT preferences INTO v_prefs
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  v_profile_found := FOUND;

  -- CAS da cópia em profiles quando ela era a fonte da leitura.
  IF coalesce(p_check_profiles_layout, false) THEN
    SELECT coalesce(jsonb_agg(elem ORDER BY elem->>'widget_id'), '[]'::jsonb)
      INTO v_existing_canonical
    FROM (
      SELECT jsonb_build_object(
        'widget_id', e->>'widget_id',
        'position_order', (e->>'position_order')::integer,
        'col_span', (e->>'col_span')::integer,
        'row_span', coalesce((e->>'row_span')::integer, 1),
        'visible', coalesce((e->>'visible')::boolean, false)
      ) AS elem
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(v_prefs->'dashboard_layout') = 'array'
             THEN v_prefs->'dashboard_layout' ELSE '[]'::jsonb END
      ) AS e
      WHERE e->>'widget_id' IS NOT NULL
    ) s;
    IF v_existing_canonical IS DISTINCT FROM coalesce(p_expected_profiles_layout, '[]'::jsonb) THEN
      RAISE EXCEPTION 'dashboard_layout_conflict: profiles' USING ERRCODE = '40001';
    END IF;
  END IF;

  -- CAS da tabela: o estado gravado precisa ser o estado lido.
  PERFORM 1 FROM public.user_dashboard_layouts WHERE user_id = p_user_id FOR UPDATE;
  SELECT coalesce(
           jsonb_agg(
             jsonb_build_object(
               'widget_id', widget_id,
               'position_order', position_order,
               'col_span', col_span,
               'row_span', row_span,
               'visible', visible
             ) ORDER BY widget_id
           ),
           '[]'::jsonb
         )
    INTO v_current_table
  FROM public.user_dashboard_layouts
  WHERE user_id = p_user_id;
  IF p_expected_table IS NOT NULL
     AND v_current_table IS DISTINCT FROM p_expected_table THEN
    RAISE EXCEPTION 'dashboard_layout_conflict: table' USING ERRCODE = '40001';
  END IF;

  -- Destino 1: tabela. Reorder só mexe na ordem das linhas existentes;
  -- changes só em tamanho/visibilidade dos alvos.
  BEGIN
    IF p_mode = 'reorder' THEN
      INSERT INTO public.user_dashboard_layouts
        (user_id, widget_id, position_order, col_span, row_span, visible, updated_at)
      SELECT p_user_id,
             r->>'widget_id',
             coalesce((r->>'position_order')::integer, 0),
             least(3, greatest(1, coalesce((r->>'col_span')::integer, 1))),
             least(2, greatest(1, coalesce((r->>'row_span')::integer, 1))),
             coalesce((r->>'visible')::boolean, true),
             now()
      FROM jsonb_array_elements(coalesce(p_records, '[]'::jsonb)) AS r
      WHERE r->>'widget_id' IS NOT NULL
      ON CONFLICT (user_id, widget_id) DO UPDATE
        SET position_order = EXCLUDED.position_order,
            updated_at = now();
    ELSE
      INSERT INTO public.user_dashboard_layouts
        (user_id, widget_id, position_order, col_span, row_span, visible, updated_at)
      SELECT p_user_id,
             r->>'widget_id',
             coalesce((r->>'position_order')::integer, 0),
             least(3, greatest(1, coalesce((r->>'col_span')::integer, 1))),
             least(2, greatest(1, coalesce((r->>'row_span')::integer, 1))),
             coalesce((r->>'visible')::boolean, true),
             now()
      FROM jsonb_array_elements(coalesce(p_records, '[]'::jsonb)) AS r
      WHERE r->>'widget_id' IS NOT NULL
      ON CONFLICT (user_id, widget_id) DO UPDATE
        SET col_span = EXCLUDED.col_span,
            visible = EXCLUDED.visible,
            updated_at = now();
    END IF;
    v_table_saved := true;
  EXCEPTION WHEN insufficient_privilege THEN
    v_table_saved := false;
  END;

  -- Destino 2: profiles.preferences, merge pontual sobre a linha travada.
  BEGIN
    IF NOT v_profile_found THEN
      v_profiles_saved := false;
    ELSIF v_prefs IS NOT NULL AND jsonb_typeof(v_prefs) <> 'object' THEN
      -- Preferences corrompidas não são apagadas para "consertar".
      v_profiles_saved := false;
    ELSE
      v_existing_layout := CASE
        WHEN jsonb_typeof(v_prefs->'dashboard_layout') = 'array'
        THEN v_prefs->'dashboard_layout' ELSE NULL END;

      IF v_existing_layout IS NULL OR jsonb_array_length(v_existing_layout) = 0 THEN
        v_new_layout := coalesce(p_seed_profiles_layout, '[]'::jsonb);
      ELSIF p_mode = 'changes' THEN
        SELECT coalesce(jsonb_agg(merged ORDER BY ord), '[]'::jsonb)
          INTO v_new_layout
        FROM (
          SELECT CASE
                   WHEN c IS NULL THEN e
                   ELSE e || jsonb_strip_nulls(jsonb_build_object(
                     'col_span', (c->>'col_span')::integer,
                     'visible', (c->>'visible')::boolean
                   ))
                 END AS merged,
                 ord
          FROM jsonb_array_elements(v_existing_layout) WITH ORDINALITY AS t(e, ord)
          LEFT JOIN jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) AS c
            ON c->>'widget_id' = e->>'widget_id'
        ) s;
        -- Alvo ainda ausente na cópia entra a partir da semente; os
        -- demais widgets da semente NÃO entram (ausência é preservada).
        SELECT v_new_layout || coalesce(jsonb_agg(seed ORDER BY ord), '[]'::jsonb)
          INTO v_new_layout
        FROM jsonb_array_elements(coalesce(p_seed_profiles_layout, '[]'::jsonb))
             WITH ORDINALITY AS t(seed, ord)
        WHERE seed->>'widget_id' IN (
                SELECT c->>'widget_id'
                FROM jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) AS c
              )
          AND seed->>'widget_id' NOT IN (
                SELECT e->>'widget_id'
                FROM jsonb_array_elements(v_existing_layout) AS e
              );
      ELSE
        -- Reorder: só a ordem muda na cópia; valores gravados ficam.
        WITH entries AS (
          SELECT e, ord,
                 (SELECT o.idx
                  FROM jsonb_array_elements_text(coalesce(p_order, '[]'::jsonb))
                       WITH ORDINALITY AS o(widget_id, idx)
                  WHERE o.widget_id = e->>'widget_id') AS order_idx
          FROM jsonb_array_elements(v_existing_layout) WITH ORDINALITY AS t(e, ord)
        ),
        missing AS (
          SELECT seed AS e, 1000000 + ord AS ord, NULL::bigint AS order_idx
          FROM jsonb_array_elements(coalesce(p_seed_profiles_layout, '[]'::jsonb))
               WITH ORDINALITY AS t(seed, ord)
          WHERE seed->>'widget_id' NOT IN (
                  SELECT e->>'widget_id'
                  FROM jsonb_array_elements(v_existing_layout) AS e
                )
        ),
        combined AS (
          SELECT e, row_number() OVER (
                   ORDER BY coalesce(order_idx, 1000000), ord
                 ) AS new_position
          FROM (SELECT * FROM entries UNION ALL SELECT * FROM missing) all_entries
        )
        SELECT coalesce(
                 jsonb_agg(
                   e || jsonb_build_object('position_order', new_position)
                   ORDER BY new_position
                 ),
                 '[]'::jsonb
               )
          INTO v_new_layout
        FROM combined;
      END IF;

      UPDATE public.profiles
      SET preferences = coalesce(v_prefs, '{}'::jsonb)
                        || jsonb_build_object('dashboard_layout', v_new_layout)
      WHERE id = p_user_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_profiles_saved := v_rows > 0;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    v_profiles_saved := false;
  END;

  RETURN jsonb_build_object(
    'table_saved', v_table_saved,
    'profiles_saved', v_profiles_saved
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_dashboard_layout_atomic(
  uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, boolean
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_dashboard_layout_atomic(
  uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, boolean
) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Reset atômico dos dois destinos, preservando as outras preferences.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reset_dashboard_layout_atomic(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_prefs jsonb;
  v_profile_found boolean := false;
  v_table_deleted boolean := false;
  v_profiles_cleared boolean := false;
  v_rows integer := 0;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'dashboard_layout_forbidden' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('dashboard_layout:' || p_user_id::text));

  SELECT preferences INTO v_prefs
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  v_profile_found := FOUND;

  BEGIN
    DELETE FROM public.user_dashboard_layouts WHERE user_id = p_user_id;
    v_table_deleted := true;
  EXCEPTION WHEN insufficient_privilege THEN
    v_table_deleted := false;
  END;

  BEGIN
    IF NOT v_profile_found THEN
      v_profiles_cleared := true;
    ELSIF v_prefs IS NOT NULL AND jsonb_typeof(v_prefs) <> 'object' THEN
      v_profiles_cleared := false;
    ELSE
      UPDATE public.profiles
      SET preferences = coalesce(v_prefs, '{}'::jsonb) - 'dashboard_layout'
      WHERE id = p_user_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_profiles_cleared := v_rows > 0;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    v_profiles_cleared := false;
  END;

  RETURN jsonb_build_object(
    'table_deleted', v_table_deleted,
    'profiles_cleared', v_profiles_cleared
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reset_dashboard_layout_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_dashboard_layout_atomic(uuid) TO authenticated;

COMMENT ON FUNCTION public.save_dashboard_layout_atomic(
  uuid, text, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, boolean
) IS 'Fase 2C item 5: dual-write de layout atômico com CAS; merge de preferences preserva outras chaves.';
COMMENT ON FUNCTION public.reset_dashboard_layout_atomic(uuid)
  IS 'Fase 2C item 5: reset de layout nos dois destinos, preservando outras preferences.';
