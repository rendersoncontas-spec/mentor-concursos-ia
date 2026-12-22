-- Pódio do ranking (22/12/2026) — NÃO aplicada automaticamente;
-- aplicar manualmente no Supabase depois de revisar.
--
-- Causa do avatar sumido: get_global_ranking devolvia avatar_url
-- sempre NULL (hardcoded na A1) e o enriquecimento no servidor lia
-- profiles direto, onde a RLS só deixa ver o próprio perfil — foto
-- de outro aluno nunca chegava ao pódio/lista. Nome também vinha só
-- de profiles.name cru ("Contas"/"renderson"/"Lays", sem padrão).
--
-- Correção, sem afrouxar privacidade nem a validação da A3:
-- 1. get_global_ranking (SECURITY DEFINER, já filtra publicProfile)
--    devolve avatar_url real, respeitando avatarType='iniciais', e
--    nome pela mesma regra do perfil público (apelido quando o aluno
--    escolheu, senão name/full_name), com trim. A capitalização
--    visual é padronizada no servidor (ranking-display.ts) e a foto
--    passa por validateAvatarUrl com o id do dono antes de exibir.
-- 2. public_study_stats (fallback) ganha avatar_url no fim e o
--    mesmo nome; o código degrada para iniciais sem esta migração.
-- Nada muda em período, ordenação, sequência ou permissões.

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
      d.display_name AS name,
      d.avatar_url,
      CASE
        WHEN d.display_name LIKE '% %'
          THEN upper(substring(d.display_name, 1, 1) || substring(d.display_name, position(' ' in d.display_name)+1, 1))
        WHEN length(d.display_name) >= 2
          THEN upper(substring(d.display_name, 1, 2))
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
    CROSS JOIN LATERAL (
      SELECT
        COALESCE(
          NULLIF(btrim(CASE
            WHEN p.preferences->>'nameType' = 'apelido' THEN p.nickname
            ELSE COALESCE(p.name, p.full_name)
          END), ''),
          'Estudante'
        ) AS display_name,
        CASE
          WHEN p.preferences->>'avatarType' = 'iniciais' THEN NULL
          ELSE p.avatar_url
        END AS avatar_url
    ) d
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

-- View pública do fallback: mesmo nome/avatar da RPC.
create or replace view public.public_study_stats as
select
  sh.user_id,
  coalesce(
    nullif(btrim(case
      when p.preferences ->> 'nameType' = 'apelido' then p.nickname
      else coalesce(p.name, p.full_name)
    end), ''),
    'Estudante'
  ) as display_name,
  sum(case when coalesce(sh.active_minutes, sh.duration_minutes, 0) > 0
           then coalesce(sh.active_minutes, sh.duration_minutes, 0) else 0 end) as total_minutes,
  coalesce(sum(public.ranking_safe_metadata_number(sh.metadata -> 'questions_answered')), 0)::bigint as questions_count,
  coalesce(sum(public.ranking_safe_metadata_number(sh.metadata -> 'pages_read')), 0)::bigint as pages_count,
  case when p.preferences ->> 'avatarType' = 'iniciais' then null else p.avatar_url end as avatar_url
from study_history sh
  left join profiles p on p.id = sh.user_id
where coalesce((p.preferences ->> 'publicProfile')::boolean, true) = true
  and sh.started_at <= now()
group by sh.user_id, p.name, p.full_name, p.nickname, p.avatar_url, p.preferences;

revoke all on public.public_study_stats from public;
revoke all on public.public_study_stats from anon;
grant select on public.public_study_stats to authenticated;
