-- ============================================================================
-- Fase 1 seguranca (25/12/2026) — Parte A: travas no BANCO.
--
-- NAO aplicada automaticamente. Aplicar manualmente SOMENTE DEPOIS da
-- 20261224_banco_vivo_altos.sql (esta migration substitui a RPC
-- record_audit_logs daquela; aplicar fora de ordem faria a de 24/12
-- sobrescrever as validacoes daqui). Nao exige codigo novo: todas as
-- formas conferidas sao as que o app ja emite hoje. Idempotente,
-- nenhum dado apagado.
--
-- Regras do app lidas antes de desenhar (fonte da verdade):
--  - Hierarquia de suporte (canOperatorAccessTarget, auth-guard.ts):
--    user -> ninguem; moderator -> user; admin -> user/moderator;
--    admin -> admin NEGADO (logo, auto-suporte tambem e negado).
--  - Leitura administrativa (decideAdminReadAccess): moderator le
--    user/moderator, nunca admin; admin le todos. Busca/listagem
--    (searchUsersAdminAction) le profiles + user_roles; detalhe
--    (getUserDetailsAdminAction) le profiles + study_history +
--    question_attempts + study_plans do alvo.
--  - Sessao de suporte: 30 minutos (SUPPORT_SESSION_MAX_AGE_SECONDS),
--    token crypto.randomBytes(32).toString('hex') = 64 hex minusculos,
--    insert {moderator_id, target_user_id, session_token, expires_at,
--    status='ACTIVE'}; encerrar/expirar = UPDATE {status, ended_at}
--    nas proprias sessoes (endOwnActiveSupportSessions,
--    getActiveSupportSession, rollback do start).
--  - Escritores de auditoria (4): admin.actions.ts (SUPPORT_SESSION_
--    STARTED apos insert da sessao; SUPPORT_SESSION_ENDED apos encerrar,
--    best-effort, metadata.sessionId; ROLE_CHANGED so admin),
--    admin-audit.ts (SUPPORT_<mutacao>, metadata.supportSessionId,
--    bloqueante, sessao ativa), catalog-moderation.actions.ts
--    (CATALOG_MODERATION_DELETE, equipe, target=autor ou NULL legado),
--    catalog-quota.service.ts (CATALOG_*_CREATED e RESERVA gravada
--    ANTES do insert no catalogo, target=effectiveUserId ?? actorId,
--    metadata {kind, name, source}; import em lote via flush, chunks
--    de 500; cotas do app: 30/800/2000 por dia).
--
-- O que fecha:
--  1. support_sessions: trigger BEFORE INSERT/UPDATE/DELETE impoe no
--     banco hierarquia, teto de expiracao, formato do token, status e
--     imutabilidade; policies recriadas estreitas; DELETE revogado;
--     trilha de inicio/fim gravada por trigger AFTER (insert direto
--     via API nao cria sessao sem auditoria) com deduplicacao na RPC.
--     Uso recheca papel: a clausula de suporte das policies (item 2) e
--     a validacao SUPPORT_* da RPC (item 3) conferem a hierarquia com
--     os papeis ATUAIS a cada uso, nao so na criacao.
--  2. Leitura da equipe: caem as policies amplas de
--     docs/fix-admin-rls-and-whitelist.sql e qualquer policy permissiva
--     de SELECT cujo qual seja papel de equipe nessas 4 tabelas;
--     recriadas no minimo: profiles = dono, admin, moderator sem ver
--     admin, ou suporte ativo; study_history/question_attempts/
--     study_plans = dono, admin ou suporte ativo para o alvo.
--     CONSEQUENCIA DECLARADA: o detalhe diagnostico de MODERADOR
--     (getUserDetailsAdminAction) passa a ver historico/tentativas/
--     plano zerados (RLS devolve 0 linhas, sem erro) — historico
--     alheio para moderador so em modo suporte auditado. Admin mantem
--     o diagnostico. Se o produto quiser o diagnostico do moderador,
--     e decisao nova, nao relaxar aqui em silencio.
--  3. record_audit_logs: alem da allowlist de 24/12, cada categoria
--     confere contexto no banco (equipe/admin, sessao de suporte ativa
--     valida para o alvo, autoria da reserva do catalogo) e ha teto
--     de 3500 registros/ator/hora (cobre o import legitimo maximo do
--     app: 30+800+2000 reservas/dia + suporte; lote continua 500).
--
-- RESIDUOS honestos:
--  - O token do cookie nao chega ao banco: a clausula de suporte nas
--    policies e a RPC conferem sessao ACTIVE valida do ator para o
--    alvo, nao a posse do token. Quem ja e equipe e criou a sessao
--    (auditado, 30 min, hierarquia conferida) le/muta pela API direta
--    sem apresentar o token. Fechar de vez exige RPC de uso ou
--    escrita so via service_role.
--  - getActiveSupportSession (app) nao recheca o papel do alvo no uso;
--    o banco recheca nas 4 tabelas do item 2 e em toda mutacao
--    auditada SUPPORT_* (bloqueante antes da mutacao), mas leitura de
--    OUTRAS tabelas em suporte continua dependendo das policies delas
--    e do app. Correcao no auth-guard e de outra frente.
--  - CATALOG_*_CREATED e reserva anterior ao insert: nao da para
--    conferir a linha do catalogo sem quebrar o fluxo. Confere-se
--    target=ator (ou equipe) + kind/name/source coerentes; reserva
--    falsa para si mesmo so consome a propria cota e e limitada pelo
--    teto/hora.
--  - Policies permissivas de SELECT sem mencao a papel de equipe
--    (ex.: leitura publica/anon para ranking, se existir no banco
--    vivo) e policies de escrita (INSERT/UPDATE/DELETE/ALL) dessas
--    tabelas NAO sao tocadas aqui. Confirmar no banco vivo com a
--    consulta de verificacao no fim antes/depois de aplicar.
--  - auth.uid() NULL (SQL Editor/service role/seed) passa nos
--    triggers, como nas migrations anteriores.
--
-- Dependencias do banco vivo: public.user_roles, public.support_
-- sessions, public.audit_logs e as 4 tabelas do item 2 com coluna de
-- dono (profiles.id; demais user_id), como no repo. Nomes de policy
-- conhecidos sao derrubados com IF EXISTS e a varredura cobre nomes
-- desconhecidos de SELECT de equipe; confirmar o resultado na
-- verificacao pos-migration.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Helpers (SECURITY DEFINER: leem user_roles/support_sessions sem
--    depender da RLS de quem consulta; search_path vazio).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fase1_role_of(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN 'user';
  END IF;
  SELECT role INTO v_role FROM public.user_roles WHERE user_id = p_user_id;
  RETURN coalesce(v_role, 'user');
END;
$$;

-- Matriz exata de canOperatorAccessTarget (auth-guard.ts).
CREATE OR REPLACE FUNCTION public.fase1_can_support(
  p_operator_role text,
  p_target_role text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT (p_operator_role = 'moderator' AND p_target_role = 'user')
      OR (p_operator_role = 'admin'
          AND p_target_role IN ('user', 'moderator'));
$$;

-- Sessao de suporte ativa E hierarquia ainda valida com papeis atuais.
-- p_session_id opcional amarra a sessao exata (metadata da auditoria).
CREATE OR REPLACE FUNCTION public.fase1_has_active_support(
  p_moderator_id uuid,
  p_target_user_id uuid,
  p_session_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_moderator_id IS NULL OR p_target_user_id IS NULL THEN
    RETURN false;
  END IF;
  IF NOT public.fase1_can_support(
    public.fase1_role_of(p_moderator_id),
    public.fase1_role_of(p_target_user_id)
  ) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.support_sessions s
    WHERE s.moderator_id = p_moderator_id
      AND s.target_user_id = p_target_user_id
      AND s.status = 'ACTIVE'
      AND s.expires_at > now()
      AND (p_session_id IS NULL OR s.id = p_session_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fase1_role_of(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fase1_role_of(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.fase1_can_support(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fase1_can_support(text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.fase1_has_active_support(uuid, uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fase1_has_active_support(uuid, uuid, uuid)
  TO authenticated;

CREATE INDEX IF NOT EXISTS idx_support_sessions_mod_target_status
  ON public.support_sessions (moderator_id, target_user_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
  ON public.audit_logs (actor_user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 1. support_sessions: hierarquia, teto, token e imutabilidade no banco.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_support_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_now timestamptz := now();
  v_recent integer;
BEGIN
  -- Seed/SQL Editor/service role: sem ator, sem trava (padrao da casa).
  IF v_actor IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support_sessions nao pode ser apagada pela API.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.moderator_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Sessao de suporte so para o proprio operador.'
        USING ERRCODE = '42501';
    END IF;
    IF NOT public.fase1_can_support(
      public.fase1_role_of(v_actor),
      public.fase1_role_of(NEW.target_user_id)
    ) THEN
      RAISE EXCEPTION 'Hierarquia de suporte nao permite este alvo.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM 'ACTIVE' OR NEW.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'Sessao de suporte nasce ACTIVE e sem ended_at.'
        USING ERRCODE = '22023';
    END IF;
    -- Token do app: crypto.randomBytes(32).toString('hex').
    IF NEW.session_token IS NULL
       OR NEW.session_token !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'Token de sessao de suporte invalido.'
        USING ERRCODE = '22023';
    END IF;
    -- Teto de 30 min do app + 60s de tolerancia de relogio/rede.
    IF NEW.expires_at IS NULL
       OR NEW.expires_at <= v_now
       OR NEW.expires_at > v_now + interval '31 minutes' THEN
      RAISE EXCEPTION 'Expiracao da sessao de suporte fora do teto.'
        USING ERRCODE = '22023';
    END IF;
    IF NEW.started_at IS NOT NULL
       AND (NEW.started_at < v_now - interval '5 minutes'
            OR NEW.started_at > v_now + interval '1 minute'
            OR NEW.expires_at - NEW.started_at > interval '31 minutes') THEN
      RAISE EXCEPTION 'Inicio da sessao de suporte invalido.'
        USING ERRCODE = '22023';
    END IF;
    -- Anti-flood de criacao gerando trilha: uso legitimo sao poucas
    -- sessoes por hora; 60 e teto largo.
    SELECT count(*) INTO v_recent
    FROM public.support_sessions
    WHERE moderator_id = v_actor
      AND created_at >= v_now - interval '1 hour';
    IF v_recent >= 60 THEN
      RAISE EXCEPTION 'Muitas sessoes de suporte na ultima hora.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: so encerrar/expirar a propria sessao ACTIVE. Encerrar nao
  -- exige papel atual (limpeza pos-rebaixamento continua possivel e a
  -- trilha do trigger registra); nenhum outro campo muda.
  IF OLD.moderator_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'Sessao de suporte de outro operador.'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'Sessao de suporte encerrada e imutavel.'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.moderator_id IS DISTINCT FROM OLD.moderator_id
     OR NEW.target_user_id IS DISTINCT FROM OLD.target_user_id
     OR NEW.session_token IS DISTINCT FROM OLD.session_token
     OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Campos da sessao de suporte sao imutaveis.'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.status NOT IN ('ENDED', 'EXPIRED')
     OR NEW.ended_at IS NULL
     OR NEW.ended_at < OLD.started_at
     OR NEW.ended_at > v_now + interval '5 minutes' THEN
    RAISE EXCEPTION 'Encerramento de sessao de suporte invalido.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_support_session()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_sessions_guard ON public.support_sessions;
CREATE TRIGGER trg_support_sessions_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.support_sessions
  FOR EACH ROW EXECUTE FUNCTION public.guard_support_session();

-- Trilha de inicio/fim pelo banco: insert/update direto via API nao
-- cria nem encerra sessao sem auditoria. A RPC deduplica pelo
-- metadata.sessionId para o fluxo do app nao gravar em dobro.
CREATE OR REPLACE FUNCTION public.audit_support_session_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.audit_logs (actor_user_id, target_user_id, action, metadata)
    VALUES (
      NEW.moderator_id,
      NEW.target_user_id,
      'SUPPORT_SESSION_STARTED',
      jsonb_build_object(
        'sessionId', NEW.id,
        'expiresAt', NEW.expires_at,
        'source', 'db-trigger'
      )
    );
  ELSIF OLD.status = 'ACTIVE' AND NEW.status IN ('ENDED', 'EXPIRED') THEN
    INSERT INTO public.audit_logs (actor_user_id, target_user_id, action, metadata)
    VALUES (
      NEW.moderator_id,
      NEW.target_user_id,
      'SUPPORT_SESSION_ENDED',
      jsonb_build_object(
        'sessionId', NEW.id,
        'status', NEW.status,
        'source', 'db-trigger'
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_support_session_transition()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_sessions_audit ON public.support_sessions;
CREATE TRIGGER trg_support_sessions_audit
  AFTER INSERT OR UPDATE ON public.support_sessions
  FOR EACH ROW EXECUTE FUNCTION public.audit_support_session_transition();

-- Policies estreitas: cai qualquer policy anterior da tabela (nome
-- conhecido ou nao) e voltam so as tres operacoes do app.
DO $$
DECLARE
  v_policy record;
BEGIN
  FOR v_policy IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'support_sessions'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.support_sessions',
                   v_policy.policyname);
  END LOOP;
END $$;

ALTER TABLE public.support_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Suporte: ler as proprias sessoes"
  ON public.support_sessions FOR SELECT TO authenticated
  USING (auth.uid() = moderator_id);
CREATE POLICY "Suporte: criar a propria sessao"
  ON public.support_sessions FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = moderator_id
    AND public.fase1_role_of(auth.uid()) IN ('admin', 'moderator')
  );
CREATE POLICY "Suporte: encerrar as proprias sessoes"
  ON public.support_sessions FOR UPDATE TO authenticated
  USING (auth.uid() = moderator_id)
  WITH CHECK (auth.uid() = moderator_id);

REVOKE ALL ON public.support_sessions FROM PUBLIC, anon;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.support_sessions FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.support_sessions TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Leitura da equipe no minimo (profiles, study_history,
--    question_attempts, study_plans).
--    Varredura segura: so policy PERMISSIVE de SELECT cujo qual cita
--    papel de equipe (get_user_role ou user_roles + admin/moderator).
--    Policy do dono (auth.uid() = dono, sem papel) nao e tocada;
--    policy de escrita e policy restritiva tambem nao.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_policy record;
BEGIN
  FOR v_policy IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('profiles', 'study_history', 'question_attempts',
                        'study_plans')
      AND cmd = 'SELECT'
      AND permissive = 'PERMISSIVE'
      AND (
        qual ~* 'get_user_role'
        OR (qual ~* 'user_roles' AND qual ~* '(admin|moderator)')
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',
                   v_policy.policyname, v_policy.tablename);
  END LOOP;
END $$;

-- Nomes conhecidos (docs/fix-admin-rls-and-whitelist.sql), caso a
-- varredura acima nao os alcance por qual diferente no banco vivo.
DROP POLICY IF EXISTS "Usuários podem ver seu próprio perfil ou moderador/admin vê todos"
  ON public.profiles;
DROP POLICY IF EXISTS "Admin/Moderador pode ver histórico para diagnóstico"
  ON public.study_history;
DROP POLICY IF EXISTS "Admin/Moderador pode ver tentativas para diagnóstico"
  ON public.question_attempts;
DROP POLICY IF EXISTS "Admin/Moderador pode ver planos para diagnóstico"
  ON public.study_plans;

-- profiles: busca/listagem da equipe continua (moderator nunca ve
-- admin, como decideAdminReadAccess); suporte ativo tambem le o alvo.
DROP POLICY IF EXISTS "Profiles: dono, equipe ou suporte ativo" ON public.profiles;
CREATE POLICY "Profiles: dono, equipe ou suporte ativo"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    auth.uid() = id
    OR public.fase1_role_of(auth.uid()) = 'admin'
    OR (
      public.fase1_role_of(auth.uid()) = 'moderator'
      AND public.fase1_role_of(id) IS DISTINCT FROM 'admin'
    )
    OR public.fase1_has_active_support(auth.uid(), id)
  );

-- Historico/tentativas/plano alheios: admin (diagnostico) ou suporte
-- ativo auditado para aquele alvo. Moderador sem suporte nao le.
DROP POLICY IF EXISTS "Historico: dono, admin ou suporte ativo" ON public.study_history;
CREATE POLICY "Historico: dono, admin ou suporte ativo"
  ON public.study_history FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR public.fase1_role_of(auth.uid()) = 'admin'
    OR public.fase1_has_active_support(auth.uid(), user_id)
  );

DROP POLICY IF EXISTS "Tentativas: dono, admin ou suporte ativo" ON public.question_attempts;
CREATE POLICY "Tentativas: dono, admin ou suporte ativo"
  ON public.question_attempts FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR public.fase1_role_of(auth.uid()) = 'admin'
    OR public.fase1_has_active_support(auth.uid(), user_id)
  );

DROP POLICY IF EXISTS "Planos: dono, admin ou suporte ativo" ON public.study_plans;
CREATE POLICY "Planos: dono, admin ou suporte ativo"
  ON public.study_plans FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR public.fase1_role_of(auth.uid()) = 'admin'
    OR public.fase1_has_active_support(auth.uid(), user_id)
  );

GRANT SELECT ON public.profiles, public.study_history,
  public.question_attempts, public.study_plans TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. record_audit_logs com contexto conferido por categoria.
--    Allowlist identica a de 24/12; o que muda e quem pode emitir o
--    que, em que contexto. Usuario comum nao forja trilha de equipe,
--    de suporte nem de moderacao; reserva do catalogo so para si.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_audit_logs(p_entries jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_actor_role text;
  v_is_team boolean;
  v_entry jsonb;
  v_action text;
  v_target text;
  v_target_id uuid;
  v_metadata jsonb;
  v_session_id text;
  v_active_session_id uuid;
  v_recent_count integer;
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

  v_actor_role := public.fase1_role_of(v_actor);
  v_is_team := v_actor_role IN ('admin', 'moderator');

  -- Teto por ator/hora com trava por ator (contagem -> insert sem
  -- corrida). 3500 cobre o import legitimo maximo do app num lote de
  -- reservas (30 disciplinas + 800 topicos + 2000 subtopicos/dia) com
  -- folga para suporte; acima disso e flood de trilha.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('record_audit_logs:' || v_actor::text, 0));
  SELECT count(*) INTO v_recent_count
  FROM public.audit_logs
  WHERE actor_user_id = v_actor
    AND created_at >= now() - interval '1 hour';
  IF v_recent_count + jsonb_array_length(p_entries) > 3500 THEN
    RAISE EXCEPTION 'record_audit_logs: limite de auditoria por hora.'
      USING ERRCODE = '42501';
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
    v_target_id := v_target::uuid;
    v_metadata := coalesce(v_entry -> 'metadata', '{}'::jsonb);
    IF jsonb_typeof(v_metadata) <> 'object'
       OR pg_column_size(v_metadata) > 8192 THEN
      RAISE EXCEPTION 'record_audit_logs: metadata invalido.'
        USING ERRCODE = '22023';
    END IF;

    IF v_action = 'ROLE_CHANGED' THEN
      -- App: requireAdmin. Moderador nao forja troca de papel.
      IF v_actor_role <> 'admin' OR v_target_id IS NULL THEN
        RAISE EXCEPTION 'record_audit_logs: ROLE_CHANGED restrito a admin.'
          USING ERRCODE = '42501';
      END IF;

    ELSIF v_action = 'SUPPORT_SESSION_STARTED' THEN
      IF NOT v_is_team OR v_target_id IS NULL THEN
        RAISE EXCEPTION 'record_audit_logs: inicio de suporte restrito a equipe.'
          USING ERRCODE = '42501';
      END IF;
      SELECT s.id INTO v_active_session_id
      FROM public.support_sessions s
      WHERE s.moderator_id = v_actor
        AND s.target_user_id = v_target_id
        AND s.status = 'ACTIVE'
        AND s.expires_at > now()
      ORDER BY s.started_at DESC
      LIMIT 1;
      IF v_active_session_id IS NULL
         OR NOT public.fase1_has_active_support(
              v_actor, v_target_id, v_active_session_id) THEN
        RAISE EXCEPTION 'record_audit_logs: sem sessao de suporte ativa valida.'
          USING ERRCODE = '42501';
      END IF;
      -- Trigger ja gravou o inicio desta sessao: nao duplicar.
      IF EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.actor_user_id = v_actor
          AND a.action = 'SUPPORT_SESSION_STARTED'
          AND a.metadata ->> 'sessionId' = v_active_session_id::text
      ) THEN
        CONTINUE;
      END IF;

    ELSIF v_action = 'SUPPORT_SESSION_ENDED' THEN
      IF NOT v_is_team OR v_target_id IS NULL THEN
        RAISE EXCEPTION 'record_audit_logs: fim de suporte restrito a equipe.'
          USING ERRCODE = '42501';
      END IF;
      v_session_id := v_metadata ->> 'sessionId';
      IF NOT EXISTS (
        SELECT 1 FROM public.support_sessions s
        WHERE s.moderator_id = v_actor
          AND s.target_user_id = v_target_id
          AND s.status IN ('ENDED', 'EXPIRED')
          AND s.ended_at >= now() - interval '24 hours'
          AND (v_session_id IS NULL OR s.id::text = v_session_id)
      ) THEN
        RAISE EXCEPTION 'record_audit_logs: sem sessao de suporte encerrada recente.'
          USING ERRCODE = '42501';
      END IF;
      IF v_session_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.actor_user_id = v_actor
          AND a.action = 'SUPPORT_SESSION_ENDED'
          AND a.metadata ->> 'sessionId' = v_session_id
      ) THEN
        CONTINUE;
      END IF;

    ELSIF v_action = 'CATALOG_MODERATION_DELETE' THEN
      -- target pode ser NULL (autor legado); quem emite e a equipe.
      IF NOT v_is_team THEN
        RAISE EXCEPTION 'record_audit_logs: moderacao restrita a equipe.'
          USING ERRCODE = '42501';
      END IF;

    ELSIF v_action IN ('CATALOG_DISCIPLINE_CREATED', 'CATALOG_TOPIC_CREATED',
                       'CATALOG_SUBTOPIC_CREATED') THEN
      -- Reserva anterior ao insert no catalogo: autoria confere pelo
      -- alvo (si mesmo, ou equipe em suporte) e pela forma do metadata
      -- que catalog-quota.service.ts emite.
      IF v_target_id IS NULL
         OR (v_target_id <> v_actor AND NOT v_is_team) THEN
        RAISE EXCEPTION 'record_audit_logs: reserva do catalogo so para o autor ou equipe.'
          USING ERRCODE = '42501';
      END IF;
      IF (v_metadata ->> 'kind') IS DISTINCT FROM
           (CASE v_action
              WHEN 'CATALOG_DISCIPLINE_CREATED' THEN 'discipline'
              WHEN 'CATALOG_TOPIC_CREATED' THEN 'topic'
              ELSE 'subtopic'
            END)
         OR coalesce(btrim(v_metadata ->> 'name'), '') = ''
         OR char_length(v_metadata ->> 'name') > 320
         OR coalesce(v_metadata ->> 'source', '') NOT IN
              ('manual', 'custom-topic', 'edital-import') THEN
        RAISE EXCEPTION 'record_audit_logs: reserva do catalogo incoerente.'
          USING ERRCODE = '22023';
      END IF;

    ELSIF v_action LIKE 'SUPPORT\_%' THEN
      -- Mutacao em suporte: sessao ativa valida do ator para o alvo,
      -- amarrada ao supportSessionId que admin-audit.ts sempre envia,
      -- com hierarquia rechecada pelos papeis atuais.
      v_session_id := v_metadata ->> 'supportSessionId';
      IF v_target_id IS NULL
         OR v_session_id IS NULL
         OR v_session_id !~
            '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
         OR NOT public.fase1_has_active_support(
              v_actor, v_target_id, v_session_id::uuid) THEN
        RAISE EXCEPTION 'record_audit_logs: mutacao de suporte sem sessao ativa valida.'
          USING ERRCODE = '42501';
      END IF;

    ELSE
      RAISE EXCEPTION 'record_audit_logs: acao sem categoria: %', v_action
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.audit_logs (actor_user_id, target_user_id, action, metadata)
    VALUES (v_actor, v_target_id, v_action, v_metadata);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.record_audit_logs(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_audit_logs(jsonb) TO authenticated;

COMMENT ON FUNCTION public.record_audit_logs(jsonb) IS
  'Fase1 seguranca 25/12/2026: ator=auth.uid(), allowlist, contexto por categoria (equipe/admin, suporte ativo, reserva do catalogo) e teto 3500/ator/hora.';
COMMENT ON FUNCTION public.guard_support_session() IS
  'Fase1 seguranca 25/12/2026: hierarquia, teto 30min, token 64 hex e imutabilidade de support_sessions no banco.';

-- ============================================================================
-- VERIFICACAO POS-MIGRATION (conferir no banco vivo; em especial se
-- restou policy permissiva de SELECT sem papel de equipe nas 4 tabelas
-- do item 2, ou policy de escrita ampla nelas — fora do escopo daqui).
-- ============================================================================
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('support_sessions', 'profiles', 'study_history',
                    'question_attempts', 'study_plans', 'audit_logs')
ORDER BY tablename, cmd, policyname;
