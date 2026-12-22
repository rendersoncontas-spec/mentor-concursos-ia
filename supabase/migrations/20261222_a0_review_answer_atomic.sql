-- ============================================================================
-- A0 item 2 — resposta de revisão atômica e idempotente (FSRS).
--
-- Problema: o serviço gravava a memória FSRS (review_items) e só depois o
-- evento (review_history), em duas escritas separadas. Se o insert do
-- evento falhasse, a memória já tinha avançado e o retry com o mesmo
-- client_operation_id agendava de novo sobre o item avançado — a mesma
-- resposta aplicada duas vezes, com um evento só.
--
-- Correção: esta RPC grava memória + evento + contador da sessão numa
-- transação só (função plpgsql = tudo ou nada), com:
--   • trava consultiva por (user_id, client_operation_id): duas chamadas
--     simultâneas da mesma operação serializam, e a segunda devolve
--     'duplicate' sem avançar o FSRS de novo;
--   • CAS por review_count: outra resposta (outra operação) que chegou
--     primeiro devolve 'conflict', sem evento e sem sobrescrever;
--   • o índice único uq_review_history_user_operation continua como
--     última barreira (violação desfaz a transação inteira, memória
--     incluída — nunca sobra memória avançada sem evento).
--
-- Segurança: SECURITY INVOKER — a RLS existente continua valendo para as
-- três tabelas (item/sessão/histórico do próprio usuário); p_user_id é
-- conferido em todas as escritas e nenhum dado de outro usuário é
-- alcançável. EXECUTE só para authenticated/service_role (PUBLIC/anon
-- revogados).
--
-- NÃO APLICAR automaticamente: revisar e aplicar pelo pipeline usual.
-- Enquanto não aplicada, o código detecta a RPC ausente (PGRST202) e usa
-- o caminho legado com compensação (restaura a memória se o evento
-- falhar), sem quebrar. Ao aplicar, o caminho atômico passa a valer
-- sozinho, sem deploy novo. Nenhuma linha é criada/alterada/apagada por
-- esta migration; ela só cria a função. Reverter = DROP FUNCTION, e o
-- código volta ao fallback.
-- ============================================================================

create or replace function public.apply_review_answer(
  p_user_id uuid,
  p_item_id uuid,
  p_session_id uuid,
  p_expected_reps integer,
  p_client_operation_id text,
  p_now timestamptz,
  p_memory jsonb,
  p_event jsonb
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_updated integer;
begin
  if p_client_operation_id is null or btrim(p_client_operation_id) = '' then
    raise exception 'client_operation_id é obrigatório.' using errcode = '22023';
  end if;
  if p_expected_reps is null or p_expected_reps < 0
     or (p_memory ->> 'review_count')::integer <> p_expected_reps + 1 then
    raise exception 'review_count esperado inconsistente.' using errcode = '22023';
  end if;

  -- Serializa a mesma operação: o retry simultâneo espera esta transação
  -- terminar e então enxerga o evento já gravado.
  perform pg_advisory_xact_lock(
    hashtextextended(p_user_id::text || ':' || p_client_operation_id, 0)
  );

  if exists (
    select 1 from public.review_history
    where user_id = p_user_id
      and client_operation_id = p_client_operation_id
  ) then
    return 'duplicate';
  end if;

  if not exists (
    select 1 from public.review_sessions
    where id = p_session_id and user_id = p_user_id and status = 'ACTIVE'
  ) then
    raise exception 'Sessão de revisão não está aberta.' using errcode = '22023';
  end if;

  -- CAS: só avança a memória se ninguém respondeu no meio do caminho e o
  -- item continua ativo (não suspenso/arquivado).
  update public.review_items
  set review_stage = p_memory ->> 'review_stage',
      stability_score = (p_memory ->> 'stability_score')::numeric,
      difficulty = (p_memory ->> 'difficulty')::numeric,
      scheduled_days = (p_memory ->> 'scheduled_days')::numeric,
      learning_steps = (p_memory ->> 'learning_steps')::integer,
      review_count = (p_memory ->> 'review_count')::integer,
      lapses_count = (p_memory ->> 'lapses_count')::integer,
      last_review_at = (p_memory ->> 'last_review_at')::timestamptz,
      next_review_at = (p_memory ->> 'next_review_at')::timestamptz,
      updated_at = p_now
  where id = p_item_id
    and user_id = p_user_id
    and review_count = p_expected_reps
    and suspended_at is null
    and archived_at is null;
  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    -- A mesma operação pode ter comitado pelo caminho legado enquanto esta
    -- chamada esperava a trava da linha: isso é repetição, não conflito.
    if exists (
      select 1 from public.review_history
      where user_id = p_user_id
        and client_operation_id = p_client_operation_id
    ) then
      return 'duplicate';
    end if;
    return 'conflict';
  end if;

  insert into public.review_history (
    user_id, review_item_id, session_id, review_date, grade,
    duration_seconds, elapsed_days, scheduled_days, state_before,
    state_after, stability_before, stability_after, difficulty_before,
    difficulty_after, due_before, due_after, early, client_operation_id
  ) values (
    p_user_id,
    p_item_id,
    p_session_id,
    (p_event ->> 'review_date')::timestamptz,
    (p_event ->> 'grade')::integer,
    (p_event ->> 'duration_seconds')::integer,
    (p_event ->> 'elapsed_days')::numeric,
    (p_event ->> 'scheduled_days')::numeric,
    p_event ->> 'state_before',
    p_event ->> 'state_after',
    (p_event ->> 'stability_before')::numeric,
    (p_event ->> 'stability_after')::numeric,
    (p_event ->> 'difficulty_before')::numeric,
    (p_event ->> 'difficulty_after')::numeric,
    (p_event ->> 'due_before')::timestamptz,
    (p_event ->> 'due_after')::timestamptz,
    (p_event ->> 'early')::boolean,
    p_client_operation_id
  );

  -- Contador da sessão = número real de eventos dela, na mesma transação.
  update public.review_sessions
  set items_answered = (
    select count(*)::integer from public.review_history
    where user_id = p_user_id and session_id = p_session_id
  )
  where id = p_session_id and user_id = p_user_id;

  return 'applied';
end;
$$;

revoke all on function public.apply_review_answer(
  uuid, uuid, uuid, integer, text, timestamptz, jsonb, jsonb
) from public;
grant execute on function public.apply_review_answer(
  uuid, uuid, uuid, integer, text, timestamptz, jsonb, jsonb
) to authenticated, service_role;

comment on function public.apply_review_answer(
  uuid, uuid, uuid, integer, text, timestamptz, jsonb, jsonb
) is 'A0 item 2: grava memória FSRS + evento + contador da sessão numa transação, idempotente por (user_id, client_operation_id), CAS por review_count. Retorna applied/duplicate/conflict.';
