-- ============================================================================
-- Auditoria (achado crítico 3) — escritas de ciclo ATÔMICAS + constraints.
--
-- Antes:
--  - createCycleAction inseria study_cycles e depois study_cycle_items em
--    writes separados (sem transação); falha no meio deixava ciclo vazio ou
--    ciclo criado sem matérias;
--  - activateCycleAction fazia UPDATE ACTIVE + UPDATE PAUSED sem transação
--    (duas ativações concorrentes podiam terminar com 2 ciclos ACTIVE);
--  - reorderCycleItemsAction atualizava item por item ("order" 1..N) em loop;
--  - updateFullCycleAction atualizava metadados/itens em vários writes.
--
-- Correção:
--  1) índice único parcial: no máximo 1 ciclo ACTIVE por usuário;
--  2) UNIQUE (cycle_id, "order") em study_cycle_items (a reordenação usa
--     duas fases com faixa temporária para não colidir com o UNIQUE);
--  3) RPCs transacionais SECURITY INVOKER (RLS do chamador em cada statement)
--     com ownership explícita via auth.uid() e EXECUTE só para authenticated.
--     A resolução/criação de disciplinas continua no JS (não faz parte destas
--     transações); criação/remoção de disciplinas é idempotente por natureza.
--
-- Idempotente: dedupe determinístico antes de criar os índices únicos e
-- CREATE OR REPLACE nas funções. Sem Docker/Postgres local nesta auditoria,
-- a validação é por testes de wiring/fonte — não afirma prova em banco real.
-- ============================================================================

-- 1) Dedupe de ciclos ACTIVE por usuário (mantém o mais recente como ACTIVE).
WITH ranked_active AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY user_id
      ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
    ) AS rn
  FROM public.study_cycles
  WHERE status = 'ACTIVE'
)
UPDATE public.study_cycles AS c
SET status = 'PAUSED'
FROM ranked_active AS r
WHERE c.id = r.id
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_study_cycles_single_active
  ON public.study_cycles (user_id)
  WHERE status = 'ACTIVE';

-- 2) Dedupe de study_cycle_items por (cycle_id, "order") e UNIQUE.
--    A faixa temporária evita colisão caso a constraint já exista (reaplicação
--    idempotente da migration com ordens esparsas).
UPDATE public.study_cycle_items
SET "order" = "order" + 1000000;

WITH ranked_items AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY cycle_id
      ORDER BY "order" ASC, created_at ASC NULLS LAST, id ASC
    ) AS new_order
  FROM public.study_cycle_items
)
UPDATE public.study_cycle_items AS i
SET "order" = r.new_order
FROM ranked_items AS r
WHERE i.id = r.id
  AND i."order" IS DISTINCT FROM r.new_order;

DO $dedupe_unique$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'study_cycle_items_cycle_id_order_key'
      AND conrelid = 'public.study_cycle_items'::regclass
  ) THEN
    ALTER TABLE public.study_cycle_items
      ADD CONSTRAINT study_cycle_items_cycle_id_order_key UNIQUE (cycle_id, "order");
  END IF;
END;
$dedupe_unique$;

-- 3) Criação atômica: ciclo + itens na MESMA transação.
--    Se o usuário já tem um ciclo ACTIVE, o novo nasce PAUSED; senão ACTIVE.
--    Advisory lock por usuário serializa criações/ativações concorrentes.
CREATE OR REPLACE FUNCTION public.create_study_cycle_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_user UUID := auth.uid();
  v_name TEXT;
  v_items JSONB;
  v_item JSONB;
  v_status TEXT;
  v_cycle_id UUID;
  v_idx INT;
  v_ord INT := 0;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'cycle_not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  -- Fail-closed no modo suporte: a RPC grava sempre com user_id = auth.uid().
  -- Se a action informar outro usuário efetivo (estudante impersonado), o
  -- operador não deve criar um ciclo em nome próprio silenciosamente.
  IF NULLIF(p_payload->>'expected_user_id', '') IS NOT NULL THEN
    BEGIN
      IF (p_payload->>'expected_user_id')::uuid <> v_user THEN
        RAISE EXCEPTION 'cycle_forbidden' USING ERRCODE = '42501';
      END IF;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
    END;
  END IF;

  v_name := NULLIF(btrim(COALESCE(p_payload->>'name', '')), '');
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  v_items := p_payload->'items';
  IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array'
     OR jsonb_array_length(v_items) < 1 OR jsonb_array_length(v_items) > 200 THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  -- Valida TODOS os itens antes de qualquer escrita.
  FOR v_idx IN 0 .. jsonb_array_length(v_items) - 1 LOOP
    v_item := v_items->v_idx;
    IF v_item IS NULL OR jsonb_typeof(v_item) <> 'object'
       OR (v_item->>'discipline_id') IS NULL
       OR (v_item->>'discipline_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR COALESCE((v_item->>'planned_minutes')::int, 0) <= 0
       OR (
         NULLIF(v_item->>'order', '') IS NOT NULL
         AND (v_item->>'order') !~ '^[0-9]+$'
       )
       OR COALESCE(NULLIF(v_item->>'order', '')::int, 1) NOT BETWEEN 1 AND 1000 THEN
      RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.disciplines WHERE id = (v_item->>'discipline_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtext('study_cycle:' || v_user::text)::bigint);

  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM public.study_cycles
      WHERE user_id = v_user AND status = 'ACTIVE'
    ) THEN 'PAUSED'
    ELSE 'ACTIVE'
  END INTO v_status;

  INSERT INTO public.study_cycles (
    user_id, name, contest_name, edital_name, status,
    current_item_index, current_round, total_rounds_done, current_item_progress_min
  ) VALUES (
    v_user,
    v_name,
    NULLIF(btrim(COALESCE(p_payload->>'contest_name', '')), ''),
    NULLIF(btrim(COALESCE(p_payload->>'edital_name', '')), ''),
    v_status,
    0, 1, 0, 0
  )
  RETURNING id INTO v_cycle_id;

  FOR v_idx IN 0 .. jsonb_array_length(v_items) - 1 LOOP
    v_item := v_items->v_idx;
    v_ord := v_ord + 1;
    INSERT INTO public.study_cycle_items (
      cycle_id, discipline_id, "order", priority, difficulty,
      planned_minutes, completed_minutes, status
    ) VALUES (
      v_cycle_id,
      (v_item->>'discipline_id')::uuid,
      COALESCE(NULLIF(v_item->>'order', '')::int, v_ord),
      CASE
        WHEN (v_item->>'priority') IN ('ALTA', 'MEDIA', 'BAIXA') THEN (v_item->>'priority')
        ELSE 'MEDIA'
      END,
      CASE
        WHEN (v_item->>'difficulty') IN ('FACIL', 'MEDIA', 'DIFICIL') THEN (v_item->>'difficulty')
        ELSE 'MEDIA'
      END,
      (v_item->>'planned_minutes')::int,
      0,
      'PENDENTE'
    );
  END LOOP;

  RETURN jsonb_build_object('cycle_id', v_cycle_id, 'status', v_status);
END;
$func$;

REVOKE ALL ON FUNCTION public.create_study_cycle_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_study_cycle_atomic(JSONB) TO authenticated;

-- 4) Ativação atômica: valida posse do alvo, pausa os demais e ativa o alvo
--    na mesma transação. Retorna false quando o ciclo não existe/é de outro
--    usuário (nada é alterado). A pausa acontece ANTES da ativação por causa
--    do índice único parcial uq_study_cycles_single_active.
CREATE OR REPLACE FUNCTION public.activate_study_cycle(p_cycle_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_user UUID := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'cycle_not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_cycle_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('study_cycle:' || v_user::text)::bigint);

  PERFORM 1 FROM public.study_cycles
  WHERE id = p_cycle_id AND user_id = v_user;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.study_cycles
  SET status = 'PAUSED', updated_at = timezone('utc', now())
  WHERE user_id = v_user AND status = 'ACTIVE' AND id <> p_cycle_id;

  UPDATE public.study_cycles
  SET status = 'ACTIVE', updated_at = timezone('utc', now())
  WHERE id = p_cycle_id AND user_id = v_user;

  RETURN true;
END;
$func$;

REVOKE ALL ON FUNCTION public.activate_study_cycle(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_study_cycle(UUID) TO authenticated;

-- 5) Reordenação atômica em DUAS FASES (o UNIQUE (cycle_id, "order") não
--    permite trocar posições diretamente). Exige que p_item_ids seja uma
--    permutação exata dos itens do ciclo (sem duplicatas, sem itens alheios).
CREATE OR REPLACE FUNCTION public.reorder_study_cycle_items_atomic(
  p_cycle_id UUID,
  p_item_ids UUID[]
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_user UUID := auth.uid();
  v_count INT;
  v_distinct INT;
  v_valid INT;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'cycle_not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_cycle_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('study_cycle:' || v_user::text)::bigint);

  PERFORM 1 FROM public.study_cycles
  WHERE id = p_cycle_id AND user_id = v_user;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF p_item_ids IS NULL THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.study_cycle_items
  WHERE cycle_id = p_cycle_id;

  SELECT count(DISTINCT x) INTO v_distinct
  FROM unnest(p_item_ids) AS x;

  IF v_distinct <> COALESCE(array_length(p_item_ids, 1), 0) THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;
  IF v_count <> v_distinct THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_valid
  FROM public.study_cycle_items i
  WHERE i.cycle_id = p_cycle_id
    AND i.id = ANY(p_item_ids);

  IF v_valid <> v_count THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  -- Fase 1: desloca todas as ordens atuais para uma faixa temporária.
  UPDATE public.study_cycle_items
  SET "order" = "order" + 1000000
  WHERE cycle_id = p_cycle_id;

  -- Fase 2: atribui 1..N na ordem pedida.
  UPDATE public.study_cycle_items AS i
  SET "order" = u.ord::int,
      updated_at = timezone('utc', now())
  FROM unnest(p_item_ids) WITH ORDINALITY AS u(id, ord)
  WHERE i.id = u.id
    AND i.cycle_id = p_cycle_id;

  RETURN true;
END;
$func$;

REVOKE ALL ON FUNCTION public.reorder_study_cycle_items_atomic(UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_study_cycle_items_atomic(UUID, UUID[]) TO authenticated;

-- 6) Edição completa atômica: metadados + remoção de itens retirados +
--    atualização/inserção dos itens informados, tudo numa transação.
--    Também em duas fases na ordem (faixa temporária evita colisão no UNIQUE).
--    A reconciliação do Cycle Engine continua no JS depois desta RPC.
CREATE OR REPLACE FUNCTION public.update_study_cycle_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_user UUID := auth.uid();
  v_cycle_id UUID;
  v_name TEXT;
  v_items JSONB;
  v_item JSONB;
  v_idx INT;
  v_incoming_ids UUID[] := ARRAY[]::UUID[];
  v_item_id UUID;
  v_discipline_id UUID;
  v_order INT;
  v_priority TEXT;
  v_difficulty TEXT;
  v_planned INT;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'cycle_not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  BEGIN
    v_cycle_id := (p_payload->>'cycle_id')::uuid;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END;

  v_name := NULLIF(btrim(COALESCE(p_payload->>'name', '')), '');
  IF v_cycle_id IS NULL OR v_name IS NULL THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  v_items := p_payload->'items';
  IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array'
     OR jsonb_array_length(v_items) < 1 OR jsonb_array_length(v_items) > 200 THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('study_cycle:' || v_user::text)::bigint);

  PERFORM 1 FROM public.study_cycles
  WHERE id = v_cycle_id AND user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cycle_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Valida o payload inteiro antes de qualquer escrita.
  FOR v_idx IN 0 .. jsonb_array_length(v_items) - 1 LOOP
    v_item := v_items->v_idx;
    IF v_item IS NULL OR jsonb_typeof(v_item) <> 'object'
       OR (v_item->>'discipline_id') IS NULL
       OR (v_item->>'discipline_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR COALESCE((v_item->>'order')::int, 0) NOT BETWEEN 1 AND 100000
       OR COALESCE((v_item->>'planned_minutes')::int, 0) <= 0 THEN
      RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
    END IF;

    IF NULLIF(v_item->>'id', '') IS NOT NULL THEN
      v_item_id := (v_item->>'id')::uuid;
      IF v_item_id = ANY(v_incoming_ids) THEN
        RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
      END IF;
      PERFORM 1 FROM public.study_cycle_items
      WHERE id = v_item_id AND cycle_id = v_cycle_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
      END IF;
      v_incoming_ids := array_append(v_incoming_ids, v_item_id);
    END IF;

    PERFORM 1 FROM public.disciplines WHERE id = (v_item->>'discipline_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF (
    SELECT count(DISTINCT (x->>'order')::int)
    FROM jsonb_array_elements(v_items) AS x
  ) <> jsonb_array_length(v_items) THEN
    RAISE EXCEPTION 'cycle_invalid_payload' USING ERRCODE = '22023';
  END IF;

  UPDATE public.study_cycles
  SET name = v_name,
      contest_name = NULLIF(btrim(COALESCE(p_payload->>'contest_name', '')), ''),
      edital_name = NULLIF(btrim(COALESCE(p_payload->>'edital_name', '')), ''),
      updated_at = timezone('utc', now())
  WHERE id = v_cycle_id AND user_id = v_user;

  -- Fase 1 da ordem: faixa temporária.
  UPDATE public.study_cycle_items
  SET "order" = "order" + 1000000
  WHERE cycle_id = v_cycle_id;

  -- Remove itens que não vieram no payload.
  DELETE FROM public.study_cycle_items
  WHERE cycle_id = v_cycle_id
    AND NOT (id = ANY(v_incoming_ids));

  -- Atualiza os existentes e insere os novos.
  FOR v_idx IN 0 .. jsonb_array_length(v_items) - 1 LOOP
    v_item := v_items->v_idx;
    v_item_id := NULLIF(v_item->>'id', '')::uuid;
    v_discipline_id := (v_item->>'discipline_id')::uuid;
    v_order := (v_item->>'order')::int;
    v_priority := CASE
      WHEN (v_item->>'priority') IN ('ALTA', 'MEDIA', 'BAIXA') THEN (v_item->>'priority')
      ELSE 'MEDIA'
    END;
    v_difficulty := CASE
      WHEN (v_item->>'difficulty') IN ('FACIL', 'MEDIA', 'DIFICIL') THEN (v_item->>'difficulty')
      ELSE 'MEDIA'
    END;
    v_planned := GREATEST(15, (v_item->>'planned_minutes')::int);

    IF v_item_id IS NOT NULL THEN
      UPDATE public.study_cycle_items
      SET discipline_id = v_discipline_id,
          "order" = v_order,
          priority = v_priority,
          difficulty = v_difficulty,
          planned_minutes = v_planned,
          updated_at = timezone('utc', now())
      WHERE id = v_item_id AND cycle_id = v_cycle_id;
    ELSE
      INSERT INTO public.study_cycle_items (
        cycle_id, discipline_id, "order", priority, difficulty,
        planned_minutes, completed_minutes, status
      ) VALUES (
        v_cycle_id, v_discipline_id, v_order, v_priority, v_difficulty,
        v_planned, 0, 'PENDENTE'
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('cycle_id', v_cycle_id);
END;
$func$;

REVOKE ALL ON FUNCTION public.update_study_cycle_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_study_cycle_atomic(JSONB) TO authenticated;
