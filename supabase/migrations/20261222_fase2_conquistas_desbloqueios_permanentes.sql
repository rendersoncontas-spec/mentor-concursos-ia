-- Fase 2 (conquistas confiáveis, 22/12/2026) — desbloqueios permanentes.
--
-- NÃO aplicada automaticamente: revisar e aplicar manualmente no
-- Supabase. Idempotente: pode rodar mais de uma vez (create table if
-- not exists + drop policy if exists + create or replace function).
--
-- Causa: conquista era só derivação dos fatos atuais. Sequência
-- quebrada, acurácia que cai ou simulado excluído faziam a medalha
-- voltar a cinza ("re-bloqueio"). Desbloqueio tem que ser permanente.
--
-- Desenho (mesmo padrão A3/fase 1):
--  - Uma linha por (usuário, conquista), com o instante do desbloqueio.
--    Chave primária composta = unicidade user+achievement.
--  - RLS ligada: usuário lê só os próprios desbloqueios (policy de
--    select). Nenhuma policy de escrita e nenhum grant de escrita para
--    cliente: escrever direto na tabela não é possível.
--  - Escrita só via RPC record_achievement_unlocks (security definer),
--    que deriva o usuário de auth.uid() — o chamador não escolhe de
--    quem é o desbloqueio —, valida cada id contra o catálogo conhecido
--    (espelho de ACHIEVEMENTS_LIST em
--    src/domain/achievements/achievements.types.ts; conquista nova no
--    catálogo exige atualizar esta lista numa migração seguinte) e
--    insere com on conflict do nothing (idempotente: gravar de novo
--    não muda unlocked_at nem duplica).
--  - Sem update/delete: desbloqueio não é editável nem apagável pelo
--    cliente. Apagar a conta apaga os desbloqueios (cascade).
--
-- Enquanto NÃO aplicada, o código degrada honestamente:
-- getAchievementsAction não encontra tabela/RPC, devolve só a derivação
-- atual dos fatos (com recorde de sequência para constância) e
-- unlockPersistence = 'unavailable' — a tela não promete permanência.
-- Depois de aplicada, a primeira visita de cada usuário grava os
-- desbloqueios já derivados; daí em diante eles sobrevivem a qualquer
-- queda dos fatos.

create table if not exists public.achievement_unlocks (
  user_id uuid not null references auth.users (id) on delete cascade,
  achievement_id text not null
    check (achievement_id ~ '^[A-Z0-9_]{1,64}$'),
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

alter table public.achievement_unlocks enable row level security;

revoke all on table public.achievement_unlocks from anon, authenticated;
grant select on table public.achievement_unlocks to authenticated;

drop policy if exists achievement_unlocks_select_own on public.achievement_unlocks;
create policy achievement_unlocks_select_own
  on public.achievement_unlocks
  for select
  to authenticated
  using (auth.uid() = user_id);

create or replace function public.record_achievement_unlocks(p_achievement_ids text[])
returns table (achievement_id text, unlocked_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_id text;
begin
  if v_user_id is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;

  if p_achievement_ids is null or cardinality(p_achievement_ids) = 0 then
    return;
  end if;

  -- Catálogo tem 70 conquistas; teto folgado só contra abuso.
  if cardinality(p_achievement_ids) > 200 then
    raise exception 'Lista de conquistas grande demais' using errcode = '22023';
  end if;

  foreach v_id in array p_achievement_ids loop
    if v_id is null or v_id not in (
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
    ) then
      raise exception 'Conquista desconhecida: %', coalesce(v_id, '(nula)')
        using errcode = '22023';
    end if;
  end loop;

  insert into public.achievement_unlocks (user_id, achievement_id)
  select v_user_id, requested.id
    from unnest(p_achievement_ids) as requested (id)
  on conflict (user_id, achievement_id) do nothing;

  return query
    select u.achievement_id, u.unlocked_at
      from public.achievement_unlocks u
     where u.user_id = v_user_id
       and u.achievement_id = any (p_achievement_ids);
end;
$$;

revoke all on function public.record_achievement_unlocks(text[]) from public, anon;
grant execute on function public.record_achievement_unlocks(text[]) to authenticated;

comment on table public.achievement_unlocks is
  'Fase 2: desbloqueios permanentes de conquistas por usuário. Leitura só dos próprios (RLS); escrita só via RPC record_achievement_unlocks.';
comment on function public.record_achievement_unlocks(text[]) is
  'Fase 2: grava desbloqueios do usuário autenticado (auth.uid) de forma idempotente, validando os ids contra o catálogo. Retorna id + unlocked_at dos ids pedidos.';
