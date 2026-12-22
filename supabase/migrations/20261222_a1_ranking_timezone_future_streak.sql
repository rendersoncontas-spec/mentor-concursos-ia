-- A1 frente ranking (números honestos) — NÃO aplicada automaticamente;
-- aplicar manualmente no Supabase depois de revisar.
--
-- Causas corrigidas:
-- 1. Semana deslocada por UTC: `date_trunc('week', now() AT TIME ZONE
--    'America/Sao_Paulo')` devolve timestamp SEM fuso (relógio de parede
--    de SP); ao guardar numa variável timestamptz, o Postgres interpretava
--    esse relógio no fuso da sessão (UTC), ou seja, a semana do ranking
--    começava domingo 21h em SP, não segunda 00h. Correção: reconverter
--    com `... AT TIME ZONE 'America/Sao_Paulo'` depois do date_trunc.
--    Semana fixa segunda–domingo (date_trunc('week') já é segunda).
-- 2. Sessão futura contava: hoje/esta semana/este mês/geral não tinham
--    limite superior. Agora todo período termina no máximo em now(), e
--    perfil público/top1/view pública também ignoram started_at > now().
-- 3. Sequência do perfil público era fixa em 0 ('currentStreak', 0 no
--    SQL) — ranking mostrava 0 dias × 2 no Dashboard/Estatísticas.
--    Agora é calculada com a mesma definição das outras telas: dia
--    estudado = sessão com duration_minutes > 0 no dia de SP; sequência
--    atual = dias consecutivos terminando hoje ou ontem (SP).
-- 4. Cast de metadata registrado na A0: (metadata->>'questions_answered')
--    ::int derrubava o ranking inteiro com um único "abc"/objeto/decimal.
--    ranking_safe_metadata_number espelha safeRankingNumber do TS:
--    número > 0 e string numérica simples passam; resto vira 0.
-- 5. Identidade do perfil público passa a vir de auth.uid() (o parâmetro
--    p_current_user_id era confiável pelo client, mesmo problema já
--    corrigido em get_global_ranking na G2.6.1) e anon perde EXECUTE.

-- ── Cast seguro de metadata (A0 item 4, lado SQL) ──────────────────────
create or replace function public.ranking_safe_metadata_number(p_value jsonb)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when p_value is null then 0::numeric
    when jsonb_typeof(p_value) = 'number'
      then least(greatest((p_value::text)::numeric, 0::numeric), 1000000000::numeric)
    when jsonb_typeof(p_value) = 'string'
      and (p_value #>> '{}') ~ '^\+?([0-9]+(\.[0-9]*)?|\.[0-9]+)$'
      then least((p_value #>> '{}')::numeric, 1000000000::numeric)
    else 0::numeric
  end
$$;

revoke execute on function public.ranking_safe_metadata_number(jsonb) from public;
revoke execute on function public.ranking_safe_metadata_number(jsonb) from anon;
grant execute on function public.ranking_safe_metadata_number(jsonb) to authenticated;

-- ── Ranking global ──────────────────────────────────────────────────────
create or replace function public.get_global_ranking(p_period text DEFAULT 'this_week'::text, p_current_user_id uuid DEFAULT NULL::uuid, p_week_offset integer DEFAULT 0)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_start_date TIMESTAMPTZ;
  v_end_date TIMESTAMPTZ;
  v_current_user_id UUID;
  result JSONB;
BEGIN
  -- Identidade real do chamador (G2.6.1); p_current_user_id é ignorado.
  v_current_user_id := auth.uid();

  IF v_current_user_id IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = '28000';
  END IF;

  -- A1: date_trunc sobre o relógio de parede de SP e reconversão para
  -- timestamptz no mesmo fuso — segunda 00h SP, não domingo 21h SP.
  v_start_date := CASE
    WHEN p_period = 'today' THEN (date_trunc('day', v_now AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')
    WHEN p_period = 'this_week' THEN (date_trunc('week', v_now AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo') + (p_week_offset * interval '7 days')
    WHEN p_period = 'last_week' THEN (date_trunc('week', v_now AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo') - interval '7 days'
    WHEN p_period = 'this_month' THEN (date_trunc('month', v_now AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')
    ELSE NULL
  END;

  -- A1: fim nunca depois de agora — sessão futura não pontua em nenhum
  -- período (semana passada/semanas anteriores fecham no domingo SP).
  v_end_date := CASE
    WHEN p_period = 'last_week' THEN (date_trunc('week', v_now AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo') - interval '1 millisecond'
    WHEN p_period = 'this_week' AND p_week_offset < 0 THEN v_start_date + interval '7 days' - interval '1 millisecond'
    ELSE v_now
  END;

  WITH base AS (
    SELECT
      sh.user_id,
      SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
               THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END)::bigint AS total_minutes,
      COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered')), 0)::bigint AS questions_count,
      COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'pages_read')), 0)::bigint AS pages_count
    FROM public.study_history sh
    WHERE (v_start_date IS NULL OR sh.started_at >= v_start_date)
      AND sh.started_at <= v_end_date
    GROUP BY sh.user_id
    HAVING SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                    THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) > 0
  ),
  ranked AS (
    SELECT
      b.user_id,
      b.total_minutes,
      b.questions_count,
      b.pages_count,
      COALESCE(p.name, 'Estudante') AS name,
      NULL::text AS avatar_url,
      CASE
        WHEN p.name IS NOT NULL AND p.name LIKE '% %'
          THEN upper(substring(p.name, 1, 1) || substring(p.name, position(' ' in p.name)+1, 1))
        WHEN p.name IS NOT NULL AND length(p.name) >= 2
          THEN upper(substring(p.name, 1, 2))
        ELSE 'ES'
      END AS initials,
      CASE (hashtext(b.user_id::text) % 6)
        WHEN 0 THEN 'bg-blue-600'
        WHEN 1 THEN 'bg-emerald-600'
        WHEN 2 THEN 'bg-purple-600'
        WHEN 3 THEN 'bg-amber-600'
        WHEN 4 THEN 'bg-rose-600'
        ELSE 'bg-indigo-600'
      END AS bg_color,
      ROW_NUMBER() OVER (ORDER BY b.total_minutes DESC, b.questions_count DESC, b.pages_count DESC, b.user_id) AS rank_tempo,
      ROW_NUMBER() OVER (ORDER BY b.questions_count DESC, b.total_minutes DESC, b.pages_count DESC, b.user_id) AS rank_questions,
      ROW_NUMBER() OVER (ORDER BY b.pages_count DESC, b.total_minutes DESC, b.questions_count DESC, b.user_id) AS rank_pages,
      CASE
        WHEN COALESCE(b.total_minutes, 0) < 60 THEN COALESCE(b.total_minutes, 0) || 'min'
        WHEN COALESCE(b.total_minutes, 0) % 60 = 0 THEN (COALESCE(b.total_minutes, 0) / 60) || 'h'
        ELSE floor(COALESCE(b.total_minutes, 0) / 60) || 'h ' || (COALESCE(b.total_minutes, 0) % 60) || 'min'
      END AS hours,
      b.total_minutes AS display_minutes
    FROM base b
    LEFT JOIN public.profiles p ON p.id = b.user_id
    WHERE COALESCE((p.preferences->>'publicProfile')::boolean, true) = true
       OR b.user_id = v_current_user_id
  )
  SELECT jsonb_build_object(
    'totalParticipants', (SELECT COUNT(*) FROM ranked),
    'rankingTempo', (
      SELECT COALESCE(jsonb_agg(to_jsonb(r) || jsonb_build_object('rank', r.rank_tempo, 'hasActivity', r.total_minutes > 0) ORDER BY r.rank_tempo), '[]'::jsonb)
      FROM ranked r
    ),
    'rankingQuestions', (
      SELECT COALESCE(jsonb_agg(to_jsonb(r) || jsonb_build_object('rank', r.rank_questions, 'hasActivity', r.questions_count > 0) ORDER BY r.rank_questions), '[]'::jsonb)
      FROM ranked r
    ),
    'rankingPages', (
      SELECT COALESCE(jsonb_agg(to_jsonb(r) || jsonb_build_object('rank', r.rank_pages, 'hasActivity', r.pages_count > 0) ORDER BY r.rank_pages), '[]'::jsonb)
      FROM ranked r
    ),
    'userStats', jsonb_build_object(
      'tempo', (
        SELECT jsonb_build_object(
          'rank', r.rank_tempo, 'id', r.user_id,
          'name', CASE WHEN r.user_id = v_current_user_id THEN r.name || ' (Você)' ELSE r.name END,
          'avatar', COALESCE(r.avatar_url, ''), 'targetContest', 'Global',
          'hours', r.hours, 'totalMinutes', r.total_minutes,
          'questions', r.questions_count, 'pages', r.pages_count,
          'initials', r.initials, 'bgColor', r.bg_color,
          'hasActivity', r.total_minutes > 0
        )
        FROM ranked r WHERE r.user_id = v_current_user_id
      ),
      'questoes', (
        SELECT jsonb_build_object(
          'rank', r.rank_questions, 'id', r.user_id,
          'name', CASE WHEN r.user_id = v_current_user_id THEN r.name || ' (Você)' ELSE r.name END,
          'avatar', COALESCE(r.avatar_url, ''), 'targetContest', 'Global',
          'hours', r.hours, 'totalMinutes', r.total_minutes,
          'questions', r.questions_count, 'pages', r.pages_count,
          'initials', r.initials, 'bgColor', r.bg_color,
          'hasActivity', r.questions_count > 0
        )
        FROM ranked r WHERE r.user_id = v_current_user_id
      ),
      'paginas', (
        SELECT jsonb_build_object(
          'rank', r.rank_pages, 'id', r.user_id,
          'name', CASE WHEN r.user_id = v_current_user_id THEN r.name || ' (Você)' ELSE r.name END,
          'avatar', COALESCE(r.avatar_url, ''), 'targetContest', 'Global',
          'hours', r.hours, 'totalMinutes', r.total_minutes,
          'questions', r.questions_count, 'pages', r.pages_count,
          'initials', r.initials, 'bgColor', r.bg_color,
          'hasActivity', r.pages_count > 0
        )
        FROM ranked r WHERE r.user_id = v_current_user_id
      )
    )
  ) INTO result;

  RETURN result;
END;
$function$;

revoke execute on function public.get_global_ranking(text, uuid, integer) from public;
revoke execute on function public.get_global_ranking(text, uuid, integer) from anon;
grant execute on function public.get_global_ranking(text, uuid, integer) to authenticated;

-- ── Dias/semanas em 1º (top1): sem futuro, cast seguro ─────────────────
-- Agrupamento por dia/semana de SP já estava certo aqui (date_trunc sobre
-- o relógio de parede + ::date); faltava excluir sessão futura.
CREATE OR REPLACE FUNCTION public.get_ranking_top1_counts(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_days_at_top INT := 0;
  v_weeks_at_top INT := 0;
BEGIN
  WITH day_totals AS (
    SELECT
      sh.user_id,
      (date_trunc('day', sh.started_at AT TIME ZONE 'America/Sao_Paulo'))::date AS period_key,
      SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
               THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END)::bigint AS total_minutes,
      COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered')), 0)::bigint AS questions_count,
      COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'pages_read')), 0)::bigint AS pages_count
    FROM public.study_history sh
    WHERE sh.started_at <= v_now
    GROUP BY sh.user_id, period_key
    HAVING SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                    THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) > 0
  ),
  day_ranked AS (
    SELECT
      user_id,
      period_key,
      ROW_NUMBER() OVER (
        PARTITION BY period_key
        ORDER BY total_minutes DESC, questions_count DESC, pages_count DESC, user_id
      ) AS rnk
    FROM day_totals
  ),
  week_totals AS (
    SELECT
      sh.user_id,
      (date_trunc('week', sh.started_at AT TIME ZONE 'America/Sao_Paulo'))::date AS period_key,
      SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
               THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END)::bigint AS total_minutes,
      COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered')), 0)::bigint AS questions_count,
      COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'pages_read')), 0)::bigint AS pages_count
    FROM public.study_history sh
    WHERE sh.started_at <= v_now
    GROUP BY sh.user_id, period_key
    HAVING SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                    THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) > 0
  ),
  week_ranked AS (
    SELECT
      user_id,
      period_key,
      ROW_NUMBER() OVER (
        PARTITION BY period_key
        ORDER BY total_minutes DESC, questions_count DESC, pages_count DESC, user_id
      ) AS rnk
    FROM week_totals
  )
  SELECT
    COALESCE((SELECT COUNT(*) FROM day_ranked WHERE user_id = p_user_id AND rnk = 1), 0),
    COALESCE((SELECT COUNT(*) FROM week_ranked WHERE user_id = p_user_id AND rnk = 1), 0)
  INTO v_days_at_top, v_weeks_at_top;

  RETURN jsonb_build_object(
    'daysAtTop', v_days_at_top,
    'weeksAtTop', v_weeks_at_top
  );
END;
$$;

revoke execute on function public.get_ranking_top1_counts(uuid) from public;
revoke execute on function public.get_ranking_top1_counts(uuid) from anon;
grant execute on function public.get_ranking_top1_counts(uuid) to authenticated;

-- ── Perfil público do ranking: sequência real, semana SP, sem futuro ───
CREATE OR REPLACE FUNCTION public.get_public_study_profile(
  p_target_user_id UUID,
  p_current_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_today_sp DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_current_user_id UUID;
  v_is_self BOOLEAN;
  v_is_private BOOLEAN;
  v_profile RECORD;
  v_public_name TEXT;
  v_avatar_url TEXT;
  v_initials TEXT;
  v_bg_color TEXT;
  v_stats JSONB;
  v_top_disciplines JSONB;
  v_recent_activities JSONB;
  v_total_minutes BIGINT := 0;
  v_total_questions BIGINT := 0;
  v_correct_questions BIGINT := 0;
  v_this_week_minutes BIGINT := 0;
  v_last_week_minutes BIGINT := 0;
  v_current_streak INT := 0;
  v_longest_streak INT := 0;
  v_avg_focus NUMERIC := NULL;
  v_start_this_week TIMESTAMPTZ;
  v_start_last_week TIMESTAMPTZ;
BEGIN
  -- A1: identidade real do chamador; p_current_user_id é ignorado
  -- (mantido na assinatura por compatibilidade com o call site).
  v_current_user_id := auth.uid();
  IF v_current_user_id IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = '28000';
  END IF;
  v_is_self := (v_current_user_id = p_target_user_id);

  SELECT p.id, p.name, p.full_name, p.nickname, p.avatar_url, p.preferences
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = p_target_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'id', p_target_user_id,
      'name', 'Estudante',
      'avatarUrl', NULL,
      'initials', 'ES',
      'bgColor', 'bg-blue-600',
      'targetContest', 'Concurseiro',
      'isPrivate', NOT v_is_self,
      'isSelf', v_is_self,
      'stats', NULL,
      'topDisciplines', '[]'::jsonb,
      'recentActivities', '[]'::jsonb
    );
  END IF;

  v_is_private := (
    NOT v_is_self AND
    COALESCE((v_profile.preferences->>'publicProfile')::boolean, true) = false
  );

  v_public_name := COALESCE(
    CASE
      WHEN v_profile.preferences->>'nameType' = 'apelido' AND v_profile.nickname IS NOT NULL AND v_profile.nickname <> ''
        THEN v_profile.nickname
      ELSE COALESCE(v_profile.name, v_profile.full_name)
    END,
    'Estudante'
  );

  v_avatar_url := CASE
    WHEN v_profile.preferences->>'avatarType' = 'iniciais' THEN NULL
    ELSE v_profile.avatar_url
  END;

  v_initials := CASE
    WHEN v_public_name LIKE '% %'
      THEN upper(substring(v_public_name, 1, 1) || substring(v_public_name, position(' ' in v_public_name)+1, 1))
    WHEN length(v_public_name) >= 2
      THEN upper(substring(v_public_name, 1, 2))
    ELSE 'ES'
  END;

  v_bg_color := CASE (hashtext(p_target_user_id::text) % 6)
    WHEN 0 THEN 'bg-blue-600'
    WHEN 1 THEN 'bg-emerald-600'
    WHEN 2 THEN 'bg-purple-600'
    WHEN 3 THEN 'bg-amber-600'
    WHEN 4 THEN 'bg-rose-600'
    ELSE 'bg-indigo-600'
  END;

  IF v_is_private THEN
    RETURN jsonb_build_object(
      'id', p_target_user_id,
      'name', v_public_name,
      'avatarUrl', v_avatar_url,
      'initials', v_initials,
      'bgColor', v_bg_color,
      'targetContest', 'Concurseiro',
      'isPrivate', true,
      'isSelf', false,
      'stats', NULL,
      'topDisciplines', '[]'::jsonb,
      'recentActivities', '[]'::jsonb
    );
  END IF;

  -- A1: segunda 00h SP de verdade (reconverter depois do date_trunc).
  v_start_this_week := (date_trunc('week', v_now AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo');
  v_start_last_week := v_start_this_week - interval '7 days';

  -- Métricas agregadas (sessão futura fora de tudo; cast seguro;
  -- acertos nunca acima das questões respondidas na mesma sessão).
  SELECT
    COALESCE(SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                      THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END), 0),
    COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered')), 0),
    COALESCE(SUM(LEAST(
      public.ranking_safe_metadata_number(sh.metadata->'questions_correct'),
      public.ranking_safe_metadata_number(sh.metadata->'questions_answered')
    )), 0),
    COALESCE(SUM(CASE WHEN sh.started_at >= v_start_this_week
                      AND COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                      THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN sh.started_at >= v_start_last_week AND sh.started_at < v_start_this_week
                      AND COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                      THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END), 0),
    AVG(CASE
      WHEN COALESCE(sh.focus_percentage, sh.focus_score,
                    public.ranking_safe_metadata_number(sh.metadata->'focus_percentage')) > 0
       AND COALESCE(sh.focus_percentage, sh.focus_score,
                    public.ranking_safe_metadata_number(sh.metadata->'focus_percentage')) <= 100
      THEN COALESCE(sh.focus_percentage, sh.focus_score,
                    public.ranking_safe_metadata_number(sh.metadata->'focus_percentage'))
      ELSE NULL END)
  INTO
    v_total_minutes,
    v_total_questions,
    v_correct_questions,
    v_this_week_minutes,
    v_last_week_minutes,
    v_avg_focus
  FROM public.study_history sh
  WHERE sh.user_id = p_target_user_id
    AND sh.started_at <= v_now;

  -- A1: sequência real, mesma definição de Dashboard/Estatísticas — dia
  -- estudado = duration_minutes > 0 no dia de SP; atual termina hoje ou
  -- ontem (SP); recorde é a maior ilha de dias consecutivos. Antes era
  -- 'currentStreak', 0 / 'longestStreak', 0 fixos no SQL.
  WITH study_days AS (
    SELECT DISTINCT (sh.started_at AT TIME ZONE 'America/Sao_Paulo')::date AS day
    FROM public.study_history sh
    WHERE sh.user_id = p_target_user_id
      AND sh.started_at <= v_now
      AND COALESCE(sh.duration_minutes, 0) > 0
  ),
  islands AS (
    SELECT day, day - (ROW_NUMBER() OVER (ORDER BY day))::int AS island_key
    FROM study_days
  ),
  island_sizes AS (
    SELECT island_key, COUNT(*)::int AS size, MAX(day) AS last_day
    FROM islands
    GROUP BY island_key
  )
  SELECT
    COALESCE((SELECT size FROM island_sizes
              WHERE last_day >= v_today_sp - 1
              ORDER BY last_day DESC LIMIT 1), 0),
    COALESCE((SELECT MAX(size) FROM island_sizes), 0)
  INTO v_current_streak, v_longest_streak;

  -- Top 5 disciplinas (sem sessão futura, cast seguro)
  SELECT COALESCE(jsonb_agg(d_row), '[]'::jsonb)
  INTO v_top_disciplines
  FROM (
    SELECT
      COALESCE(d.id::text, sh.discipline_id::text, 'geral') AS "disciplineId",
      COALESCE(d.name, 'Estudos Gerais') AS "disciplineName",
      SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
               THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END)::int AS "studiedMinutes",
      CASE
        WHEN SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                      THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) < 60
          THEN SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                        THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) || 'min'
        WHEN SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                      THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) % 60 = 0
          THEN (SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                        THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) / 60) || 'h'
        ELSE (floor(SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                             THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) / 60)) || 'h '
             || (SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                          THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) % 60) || 'min'
      END AS "formattedDuration",
      COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered')), 0)::int AS "totalQuestions",
      COALESCE(SUM(LEAST(
        public.ranking_safe_metadata_number(sh.metadata->'questions_correct'),
        public.ranking_safe_metadata_number(sh.metadata->'questions_answered')
      )), 0)::int AS "correctQuestions",
      CASE
        WHEN COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered')), 0) > 0
          THEN round((COALESCE(SUM(LEAST(
            public.ranking_safe_metadata_number(sh.metadata->'questions_correct'),
            public.ranking_safe_metadata_number(sh.metadata->'questions_answered')
          )), 0)::numeric
            / SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered'))::numeric) * 100)
        ELSE NULL
      END AS "accuracyPercentage"
    FROM public.study_history sh
    LEFT JOIN public.disciplines d ON d.id = sh.discipline_id
    WHERE sh.user_id = p_target_user_id
      AND sh.started_at <= v_now
    GROUP BY d.id, d.name, sh.discipline_id
    HAVING SUM(CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
                    THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END) > 0
        OR COALESCE(SUM(public.ranking_safe_metadata_number(sh.metadata->'questions_answered')), 0) > 0
    ORDER BY "studiedMinutes" DESC
    LIMIT 5
  ) d_row;

  -- Últimas 5 atividades (sem sessão futura; Hoje/Ontem no dia de SP)
  SELECT COALESCE(jsonb_agg(act_row), '[]'::jsonb)
  INTO v_recent_activities
  FROM (
    SELECT
      sh.id,
      COALESCE(d.name, 'Estudos Gerais') AS "disciplineName",
      (CASE WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
            THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) ELSE 0 END)::int AS "studiedMinutes",
      CASE
        WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) < 60
          THEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) || 'min'
        WHEN COALESCE(sh.active_minutes, sh.duration_minutes, 0) % 60 = 0
          THEN (COALESCE(sh.active_minutes, sh.duration_minutes, 0) / 60) || 'h'
        ELSE (floor(COALESCE(sh.active_minutes, sh.duration_minutes, 0) / 60)) || 'h '
             || (COALESCE(sh.active_minutes, sh.duration_minutes, 0) % 60) || 'min'
      END AS "formattedDuration",
      CASE
        WHEN (sh.started_at AT TIME ZONE 'America/Sao_Paulo')::date = v_today_sp THEN 'Hoje'
        WHEN (sh.started_at AT TIME ZONE 'America/Sao_Paulo')::date = v_today_sp - 1 THEN 'Ontem'
        ELSE to_char(sh.started_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM')
      END AS "relativeDateLabel",
      sh.started_at AS "dateIso"
    FROM public.study_history sh
    LEFT JOIN public.disciplines d ON d.id = sh.discipline_id
    WHERE sh.user_id = p_target_user_id
      AND sh.started_at <= v_now
      AND COALESCE(sh.active_minutes, sh.duration_minutes, 0) > 0
    ORDER BY sh.started_at DESC
    LIMIT 5
  ) act_row;

  v_stats := jsonb_build_object(
    'totalMinutes', v_total_minutes,
    'formattedHours', CASE
      WHEN v_total_minutes < 60 THEN v_total_minutes || 'min'
      WHEN v_total_minutes % 60 = 0 THEN (v_total_minutes / 60) || 'h'
      ELSE (floor(v_total_minutes / 60)) || 'h ' || (v_total_minutes % 60) || 'min'
    END,
    'currentStreak', v_current_streak,
    'longestStreak', v_longest_streak,
    'totalQuestions', v_total_questions,
    'correctQuestions', v_correct_questions,
    'wrongQuestions', GREATEST(0, v_total_questions - v_correct_questions),
    'accuracyPercentage', CASE WHEN v_total_questions > 0 THEN round((v_correct_questions::numeric / v_total_questions::numeric) * 100) ELSE NULL END,
    'averageFocusPercentage', CASE WHEN v_avg_focus IS NOT NULL THEN round(v_avg_focus) ELSE NULL END,
    'thisWeekMinutes', v_this_week_minutes,
    'lastWeekMinutes', v_last_week_minutes
  );

  RETURN jsonb_build_object(
    'id', p_target_user_id,
    'name', v_public_name,
    'avatarUrl', v_avatar_url,
    'initials', v_initials,
    'bgColor', v_bg_color,
    'targetContest', 'Concurseiro',
    'isPrivate', false,
    'isSelf', v_is_self,
    'stats', v_stats,
    'topDisciplines', v_top_disciplines,
    'recentActivities', v_recent_activities
  );
END;
$$;

revoke execute on function public.get_public_study_profile(uuid, uuid) from public;
revoke execute on function public.get_public_study_profile(uuid, uuid) from anon;
grant execute on function public.get_public_study_profile(uuid, uuid) to authenticated;

COMMENT ON FUNCTION public.get_public_study_profile IS 'Retorna dados de desempenho de estudos públicos para exibição no ranking respeitando configurações de privacidade.';

-- ── View pública do fallback: sem futuro, cast seguro ───────────────────
revoke all on public.public_study_stats from public;
revoke all on public.public_study_stats from anon;

create or replace view public.public_study_stats as
select
  sh.user_id,
  p.name as display_name,
  sum(case when coalesce(sh.active_minutes, sh.duration_minutes, 0) > 0
           then coalesce(sh.active_minutes, sh.duration_minutes, 0) else 0 end) as total_minutes,
  coalesce(sum(public.ranking_safe_metadata_number(sh.metadata -> 'questions_answered')), 0)::bigint as questions_count,
  coalesce(sum(public.ranking_safe_metadata_number(sh.metadata -> 'pages_read')), 0)::bigint as pages_count
from study_history sh
  left join profiles p on p.id = sh.user_id
where coalesce((p.preferences ->> 'publicProfile')::boolean, true) = true
  and sh.started_at <= now()
group by sh.user_id, p.name;

grant select on public.public_study_stats to authenticated;
