-- A3 (seguranca) — rate limit duravel de e-mail transacional por usuario.
--
-- NAO APLICADA automaticamente: revisar e aplicar manualmente no Supabase.
-- Enquanto nao aplicada, email.action.ts cai para o limitador em memoria
-- (por instancia do servidor; nao soma entre instancias serverless).
--
-- Desenho:
--  - Uma linha por tentativa aceita, sem PII: so user_id, categoria e
--    instante. Nenhum e-mail/nome/conteudo e gravado.
--  - RLS ligada e nenhuma policy: cliente nao le nem escreve direto.
--  - A RPC e security definer e deriva o usuario de auth.uid() — o
--    chamador nao escolhe de quem e a cota, entao nao da para esgotar a
--    cota de outro usuario nem forjar tentativas em nome dele.
--  - Limites espelham EMAIL_ACTION_RATE_LIMITS em
--    src/infrastructure/email/email-rate-limit.ts:
--      test    = 3 envios / 10 minutos
--      welcome = 2 envios / 60 minutos
--    Categoria fora da lista e recusada (retorna false).
--  - Janela deslizante com advisory lock por (usuario, categoria) para
--    nao furar o limite com chamadas concorrentes.
--  - Limpeza oportunista das linhas do proprio usuario com > 1 dia.

create table if not exists public.email_rate_limit_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  category text not null check (category in ('test', 'welcome')),
  created_at timestamptz not null default now()
);

create index if not exists email_rate_limit_attempts_user_category_created_idx
  on public.email_rate_limit_attempts (user_id, category, created_at desc);

alter table public.email_rate_limit_attempts enable row level security;

revoke all on table public.email_rate_limit_attempts from anon, authenticated;

create or replace function public.consume_email_rate_limit(p_category text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_max_attempts integer;
  v_window interval;
  v_recent integer;
begin
  if v_user_id is null then
    return false;
  end if;

  if p_category = 'test' then
    v_max_attempts := 3;
    v_window := interval '10 minutes';
  elsif p_category = 'welcome' then
    v_max_attempts := 2;
    v_window := interval '60 minutes';
  else
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user_id::text || ':' || p_category));

  delete from public.email_rate_limit_attempts
   where user_id = v_user_id
     and created_at < now() - interval '1 day';

  select count(*) into v_recent
    from public.email_rate_limit_attempts
   where user_id = v_user_id
     and category = p_category
     and created_at > now() - v_window;

  if v_recent >= v_max_attempts then
    return false;
  end if;

  insert into public.email_rate_limit_attempts (user_id, category)
  values (v_user_id, p_category);

  return true;
end;
$$;

revoke all on function public.consume_email_rate_limit(text) from public, anon;
grant execute on function public.consume_email_rate_limit(text) to authenticated;

comment on table public.email_rate_limit_attempts is
  'A3: tentativas de e-mail transacional por usuario/categoria (sem PII). Acesso so via RPC consume_email_rate_limit.';
comment on function public.consume_email_rate_limit(text) is
  'A3: consome 1 cota de e-mail do usuario autenticado (auth.uid). Retorna false se o limite da categoria foi atingido.';
