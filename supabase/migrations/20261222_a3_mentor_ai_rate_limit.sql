-- ============================================================================
-- A3 frente IA — limites do Mentor com IA persistentes (contador no banco).
--
-- Problema: os tetos por aluno/hora, aluno/dia e global/dia viviam só na
-- memória do processo (MentorAnalysisMemoryStore.takeCall). Cada instância
-- serverless tinha o próprio contador e um restart zerava tudo: o teto
-- global de custo valia "por instância", não de verdade.
--
-- Correção: tabela de contadores por janela + RPC atômica
-- mentor_ai_take_call(...):
--   • janelas FIXAS: hora cheia, dia do aluno e dia global em
--     America/Sao_Paulo (a memória usa janela deslizante; aqui o teto vale
--     por janela — na virada da janela uma nova cota começa);
--   • a RPC confere as três janelas e só incrementa se TODAS permitirem
--     (negar não consome cota), numa transação só, serializada por trava
--     consultiva — duas instâncias simultâneas não furam o teto;
--   • a identidade vem de auth.uid() (JWT da sessão), nunca de parâmetro:
--     ninguém consome a cota de outro aluno nem forja o contador global;
--   • os tetos vêm do servidor (configuração MENTOR_AI_*) e são limitados
--     aqui também (hora 1–30, dia 1–100, global 1–2000), como no código;
--   • só contagem por janela é gravada: nenhum conteúdo, pergunta, resposta
--     ou dado de estudo. Linhas de janelas antigas são limpas na própria RPC.
--
-- Segurança: RLS ligada; o aluno só LÊ os próprios contadores (ownership
-- por user_id = auth.uid(); a linha global tem user_id nulo e não é visível
-- para ninguém). Não há policy de INSERT/UPDATE/DELETE para authenticated:
-- a única escrita é a RPC SECURITY DEFINER (search_path vazio, nomes
-- qualificados). EXECUTE só para authenticated (PUBLIC/anon revogados).
-- A chave do provedor continua só no servidor; esta migration não a toca.
--
-- NÃO APLICAR automaticamente: revisar e aplicar pelo pipeline usual.
-- Enquanto NÃO aplicada, o código detecta a RPC ausente (PGRST202) e usa o
-- fallback documentado: o contador em memória atual, por instância — a IA
-- não quebra nem fica sem teto, mas o teto global continua valendo por
-- instância até a migration ser aplicada. Ao aplicar, o contador
-- persistente passa a valer sozinho, sem deploy novo. Idempotente.
-- Reverter = DROP FUNCTION + DROP TABLE (o código volta ao fallback).
-- ============================================================================

create table if not exists public.mentor_ai_rate_limit_counters (
  -- 'global' para o teto total; o uuid do aluno (em texto) nos demais casos.
  -- Existe para a PK cobrir também a linha global (user_id nulo não entra
  -- em PK/unicidade no Postgres).
  subject_key text not null,
  user_id uuid references auth.users(id) on delete cascade,
  window_kind text not null check (window_kind in ('hour', 'day', 'global_day')),
  window_start timestamptz not null,
  call_count integer not null default 0 check (call_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (subject_key, window_kind, window_start),
  constraint mentor_ai_rate_limit_counters_subject_check check (
    (window_kind = 'global_day' and user_id is null and subject_key = 'global')
    or (window_kind <> 'global_day' and user_id is not null and subject_key = user_id::text)
  )
);

create index if not exists idx_mentor_ai_rate_limit_counters_window_start
  on public.mentor_ai_rate_limit_counters (window_start);

-- RLS ligada (sem FORCE: a RPC SECURITY DEFINER, dona da tabela, precisa
-- escrever; authenticated continua preso às policies abaixo).
alter table public.mentor_ai_rate_limit_counters enable row level security;

drop policy if exists "Aluno ve os proprios contadores da IA" on public.mentor_ai_rate_limit_counters;
create policy "Aluno ve os proprios contadores da IA" on public.mentor_ai_rate_limit_counters
  for select using (user_id = auth.uid());

-- Sem policy de escrita para authenticated de propósito: só a RPC escreve.
revoke all on public.mentor_ai_rate_limit_counters from public, anon, authenticated;
grant select on public.mentor_ai_rate_limit_counters to authenticated;

create or replace function public.mentor_ai_take_call(
  p_max_per_hour integer,
  p_max_per_day integer,
  p_max_per_day_global integer
)
returns table (allowed boolean, retry_after_seconds integer, scope text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_hour_start timestamptz := (date_trunc('hour', timezone('utc', v_now)) at time zone 'utc');
  v_day_start timestamptz := (date_trunc('day', timezone('America/Sao_Paulo', v_now)) at time zone 'America/Sao_Paulo');
  v_max_hour integer := least(30, greatest(1, coalesce(p_max_per_hour, 4)));
  v_max_day integer := least(100, greatest(1, coalesce(p_max_per_day, 12)));
  v_max_global integer := least(2000, greatest(1, coalesce(p_max_per_day_global, 60)));
  v_hour_count integer;
  v_day_count integer;
  v_global_count integer;
begin
  if v_user_id is null then
    raise exception 'mentor_ai_take_call exige sessao autenticada.' using errcode = '42501';
  end if;

  -- Serializa conferir+incrementar entre instâncias: o volume é o teto
  -- global (dezenas/dia no piloto), então uma trava só é suficiente e
  -- garante que negar não consome cota em nenhuma janela.
  perform pg_advisory_xact_lock(hashtextextended('mentor_ai_take_call', 0));

  -- Limpeza oportunista: janelas encerradas há mais de um dia não servem
  -- para nenhum teto e não devem acumular.
  delete from public.mentor_ai_rate_limit_counters
  where window_start < v_day_start - interval '1 day';

  select coalesce((
    select call_count from public.mentor_ai_rate_limit_counters
    where subject_key = v_user_id::text and window_kind = 'hour' and window_start = v_hour_start
  ), 0) into v_hour_count;
  select coalesce((
    select call_count from public.mentor_ai_rate_limit_counters
    where subject_key = v_user_id::text and window_kind = 'day' and window_start = v_day_start
  ), 0) into v_day_count;
  select coalesce((
    select call_count from public.mentor_ai_rate_limit_counters
    where subject_key = 'global' and window_kind = 'global_day' and window_start = v_day_start
  ), 0) into v_global_count;

  if v_hour_count >= v_max_hour then
    return query select false,
      greatest(1, ceil(extract(epoch from (v_hour_start + interval '1 hour' - v_now)))::integer),
      'HOUR'::text;
    return;
  end if;
  if v_day_count >= v_max_day then
    return query select false,
      greatest(1, ceil(extract(epoch from (v_day_start + interval '1 day' - v_now)))::integer),
      'DAY'::text;
    return;
  end if;
  if v_global_count >= v_max_global then
    return query select false,
      greatest(1, ceil(extract(epoch from (v_day_start + interval '1 day' - v_now)))::integer),
      'GLOBAL'::text;
    return;
  end if;

  insert into public.mentor_ai_rate_limit_counters
    (subject_key, user_id, window_kind, window_start, call_count, updated_at)
  values
    (v_user_id::text, v_user_id, 'hour', v_hour_start, 1, v_now),
    (v_user_id::text, v_user_id, 'day', v_day_start, 1, v_now),
    ('global', null, 'global_day', v_day_start, 1, v_now)
  on conflict (subject_key, window_kind, window_start) do update
    set call_count = public.mentor_ai_rate_limit_counters.call_count + 1,
        updated_at = excluded.updated_at;

  return query select true, 0, null::text;
end;
$$;

revoke all on function public.mentor_ai_take_call(integer, integer, integer) from public, anon;
grant execute on function public.mentor_ai_take_call(integer, integer, integer) to authenticated;
