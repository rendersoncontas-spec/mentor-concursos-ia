-- ============================================================================
-- A3 (item 7) — CATÁLOGO GLOBAL: AUTORIA + COTA NO BANCO + MODERAÇÃO.
--
-- NÃO APLICAR DIRETAMENTE EM PRODUÇÃO pelo agente. Revisar, rodar em
-- staging e aplicar via pipeline (`supabase db push`). Idempotente
-- (IF NOT EXISTS / DROP IF EXISTS). NENHUM dado é apagado.
--
-- O que faz:
--  1. `created_by` em disciplines/topics/subtopics (autoria na linha;
--     NULL = sistema/modelo de concurso/legado). O código já grava
--     quando a coluna existe e cai para o legado sem ela; enquanto a
--     migration não é aplicada, a autoria fica na reserva em audit_logs
--     e a cota das actions já vale (catalog-quota.service).
--  2. Livro `catalog_contributions` + trigger BEFORE/AFTER INSERT nas
--     três tabelas: backstop contra insert DIRETO via API (fora das
--     actions, onde a cota do servidor não alcança). Limites do banco
--     são um pouco mais largos que os das actions para não quebrar os
--     caminhos legítimos que não são conteúdo do usuário (modelo de
--     concurso PRF/Receita semeia até ~28 disciplinas novas no mesmo
--     dia): disciplina 50/dia, tópico 1.000/dia, subtópico 2.500/dia,
--     janela móvel de 24h, por auth.uid(). Moderador/admin isentos;
--     auth.uid() NULL (SQL Editor/service role/seed) isento.
--     O trigger também valida nome (não-vazio, até 320) e força
--     created_by = auth.uid() para usuário comum (sem forjar autor).
--  3. Policies de DELETE para moderator/admin nas três tabelas (a
--     remoção em si é decidida no servidor: linha em uso é recusada
--     antes; aqui só se concede a permissão à equipe).
--
-- Consequência de NÃO aplicar: cota/autoria das actions funcionam via
-- audit_logs, mas (a) insert direto via API continua sem teto no banco,
-- (b) created_by não existe (moderação trata autor como desconhecido e
-- recusa excluir disciplina com qualquer vínculo) e (c) o DELETE de
-- moderação pode ser barrado pela RLS atual (a action avisa, não finge).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Autoria nas linhas do catálogo.
-- ----------------------------------------------------------------------------
ALTER TABLE public.disciplines
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.topics
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.subtopics
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_disciplines_created_by ON public.disciplines(created_by);
CREATE INDEX IF NOT EXISTS idx_topics_created_by ON public.topics(created_by);
CREATE INDEX IF NOT EXISTS idx_subtopics_created_by ON public.subtopics(created_by);

-- ----------------------------------------------------------------------------
-- 2. Livro de contribuições (contagem da cota no banco).
--    Sem policy de INSERT/UPDATE/DELETE para authenticated: só o trigger
--    (SECURITY DEFINER) escreve. SELECT: próprio autor ou equipe.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.catalog_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('discipline', 'topic', 'subtopic')),
  resource_id uuid,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_catalog_contributions_user_kind_created
  ON public.catalog_contributions(user_id, kind, created_at DESC);

ALTER TABLE public.catalog_contributions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Contribuições do catálogo: próprio autor ou equipe" ON public.catalog_contributions;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_user_role'
  ) THEN
    CREATE POLICY "Contribuições do catálogo: próprio autor ou equipe"
      ON public.catalog_contributions FOR SELECT
      USING (
        auth.uid() = user_id
        OR public.get_user_role(auth.uid()) IN ('admin', 'moderator')
      );
  ELSE
    CREATE POLICY "Contribuições do catálogo: próprio autor ou equipe"
      ON public.catalog_contributions FOR SELECT
      USING (auth.uid() = user_id);
    RAISE NOTICE 'A3: get_user_role ausente — SELECT do livro só do próprio autor.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Trigger de cota/validação/autoria (BEFORE) + registro no livro (AFTER).
--    Advisory lock por usuário+tipo serializa inserts concorrentes do
--    mesmo autor, fechando a corrida contagem→insert.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_catalog_quota()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $func$
DECLARE
  v_kind text := TG_ARGV[0];
  v_limit integer := TG_ARGV[1]::integer;
  v_actor uuid := auth.uid();
  v_used integer;
BEGIN
  -- Validação de conteúdo vale para todo insert via API.
  IF NEW.name IS NULL OR btrim(NEW.name) = '' OR char_length(btrim(NEW.name)) > 320 THEN
    RAISE EXCEPTION 'catalog_invalid_name' USING ERRCODE = 'check_violation';
  END IF;

  -- Seed/SQL Editor/service role: sem autor, sem cota.
  IF v_actor IS NULL THEN
    RETURN NEW;
  END IF;

  -- Equipe isenta da cota; autoria informada é respeitada.
  IF public.get_user_role(v_actor) IN ('admin', 'moderator') THEN
    IF NEW.created_by IS NULL THEN
      NEW.created_by := v_actor;
    END IF;
    RETURN NEW;
  END IF;

  -- Usuário comum não forja autor.
  NEW.created_by := v_actor;

  PERFORM pg_advisory_xact_lock(hashtext('catalog_quota:' || v_actor::text || ':' || v_kind));

  SELECT count(*) INTO v_used
  FROM public.catalog_contributions
  WHERE user_id = v_actor
    AND kind = v_kind
    AND created_at >= now() - interval '24 hours';

  IF v_used >= v_limit THEN
    RAISE EXCEPTION 'catalog_quota_exceeded:%', v_kind USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$func$;

CREATE OR REPLACE FUNCTION public.record_catalog_contribution()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $func$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NOT NULL THEN
    INSERT INTO public.catalog_contributions (user_id, kind, resource_id)
    VALUES (v_actor, TG_ARGV[0], NEW.id);
  END IF;
  RETURN NEW;
END;
$func$;

DROP TRIGGER IF EXISTS trg_disciplines_catalog_quota ON public.disciplines;
CREATE TRIGGER trg_disciplines_catalog_quota
  BEFORE INSERT ON public.disciplines
  FOR EACH ROW EXECUTE FUNCTION public.enforce_catalog_quota('discipline', '50');
DROP TRIGGER IF EXISTS trg_disciplines_catalog_record ON public.disciplines;
CREATE TRIGGER trg_disciplines_catalog_record
  AFTER INSERT ON public.disciplines
  FOR EACH ROW EXECUTE FUNCTION public.record_catalog_contribution('discipline');

DROP TRIGGER IF EXISTS trg_topics_catalog_quota ON public.topics;
CREATE TRIGGER trg_topics_catalog_quota
  BEFORE INSERT ON public.topics
  FOR EACH ROW EXECUTE FUNCTION public.enforce_catalog_quota('topic', '1000');
DROP TRIGGER IF EXISTS trg_topics_catalog_record ON public.topics;
CREATE TRIGGER trg_topics_catalog_record
  AFTER INSERT ON public.topics
  FOR EACH ROW EXECUTE FUNCTION public.record_catalog_contribution('topic');

DROP TRIGGER IF EXISTS trg_subtopics_catalog_quota ON public.subtopics;
CREATE TRIGGER trg_subtopics_catalog_quota
  BEFORE INSERT ON public.subtopics
  FOR EACH ROW EXECUTE FUNCTION public.enforce_catalog_quota('subtopic', '2500');
DROP TRIGGER IF EXISTS trg_subtopics_catalog_record ON public.subtopics;
CREATE TRIGGER trg_subtopics_catalog_record
  AFTER INSERT ON public.subtopics
  FOR EACH ROW EXECUTE FUNCTION public.record_catalog_contribution('subtopic');

-- ----------------------------------------------------------------------------
-- 4. DELETE de moderação (só equipe). Não altera policies existentes de
--    SELECT/INSERT/UPDATE; a decisão de excluir (sem uso) é do servidor.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_user_role'
  ) THEN
    RAISE NOTICE 'A3: get_user_role ausente — policies de DELETE de moderação NÃO criadas.';
    RETURN;
  END IF;
  DROP POLICY IF EXISTS "Moderação pode excluir disciplinas do catálogo" ON public.disciplines;
  CREATE POLICY "Moderação pode excluir disciplinas do catálogo"
    ON public.disciplines FOR DELETE
    USING (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));
  DROP POLICY IF EXISTS "Moderação pode excluir tópicos do catálogo" ON public.topics;
  CREATE POLICY "Moderação pode excluir tópicos do catálogo"
    ON public.topics FOR DELETE
    USING (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));
  DROP POLICY IF EXISTS "Moderação pode excluir subtópicos do catálogo" ON public.subtopics;
  CREATE POLICY "Moderação pode excluir subtópicos do catálogo"
    ON public.subtopics FOR DELETE
    USING (public.get_user_role(auth.uid()) IN ('admin', 'moderator'));
END $$;

-- Verificação pós-migration (manual):
--   SELECT tgname FROM pg_trigger WHERE tgname LIKE 'trg_%_catalog_%';
--   SELECT policyname, cmd FROM pg_policies
--    WHERE schemaname = 'public'
--      AND tablename IN ('disciplines', 'topics', 'subtopics', 'catalog_contributions');
