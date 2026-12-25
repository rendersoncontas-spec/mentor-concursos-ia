-- ============================================================================
-- Fase 2D item 6 — replan atomico/idempotente (janela diaria, redistribuicao,
-- fechar bloco, desfazer, puxar pendencia).
--
-- Problema: o servico fazia sequencias de escritas soltas e ignorava erros:
--   * janela: prune/insert parciais e duplicacao de BASE em corrida;
--   * redistribuicao: evento sem blocos, blocos sem evento, merge somado de
--     novo em corrida, critico apagava o futuro antes de reconstruir;
--   * fechar: update/insert com erro ignorado retornava ok (sucesso falso);
--   * desfazer: delete + update separados e merge nunca era desfeito;
--   * puxar: apagava o futuro antes de inserir (e o insert nao tinha
--     user_id, entao falhava sempre) retornando sucesso.
--
-- Correcao: RPCs plpgsql (transacao = tudo ou nada), SECURITY INVOKER (a RLS
-- existente continua valendo), trava consultiva por usuario/plano para
-- serializar corridas, fingerprint deterministico no details do evento para
-- a mesma redistribuicao/puxada concorrente nao aplicar duas vezes, e
-- snapshot (merges/deleted_future) no details para o desfazer restaurar
-- exatamente o que foi feito.
--
-- Idempotente: create or replace + indices em bloco com excecao tratada
-- (duplicatas legadas nao derrubam a migration; o indice e criado quando os
-- dados permitem). Nenhuma linha existente e apagada/alterada aqui.
-- NAO aplicar automaticamente. Enquanto nao aplicada, o codigo detecta a
-- RPC ausente (PGRST202) e usa caminho legado com compensacao e erros
-- honestos (critico nao apaga o futuro nesse caminho). Reverter = DROP das
-- funcoes; o codigo volta ao fallback.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Indices de apoio (best-effort: duplicata legada nao pode falhar a migration)
-- ----------------------------------------------------------------------------
do $$
begin
  begin
    create unique index if not exists uq_daily_blocks_base_plan_date_item
      on public.study_plan_daily_blocks (study_plan_id, scheduled_date, item_id)
      where origin = 'BASE' and item_id is not null;
  exception when others then
    raise notice 'fase2d: indice BASE nao criado (duplicatas legadas?): %', sqlerrm;
  end;
  begin
    create unique index if not exists uq_daily_blocks_redist_source_date
      on public.study_plan_daily_blocks (source_block_id, scheduled_date)
      where source_block_id is not null
        and origin in ('REAJUSTE', 'CRITICO')
        and status = 'PENDENTE';
  exception when others then
    raise notice 'fase2d: indice redistribuicao nao criado (duplicatas legadas?): %', sqlerrm;
  end;
  begin
    create unique index if not exists uq_replan_events_operation_fingerprint
      on public.study_plan_replan_events (user_id, (details ->> 'operation_fingerprint'))
      where details ->> 'operation_fingerprint' is not null
        and reverted_at is null;
  exception when others then
    raise notice 'fase2d: indice fingerprint nao criado: %', sqlerrm;
  end;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Janela diaria: prune (so BASE pendente, hoje em diante) + inserts BASE
--    numa transacao. Insert repetido (mesmo plano/data/item) e ignorado;
--    update com CAS por duracao esperada; conflito real desfaz tudo.
-- ----------------------------------------------------------------------------
create or replace function public.replan_apply_window(
  p_user_id uuid,
  p_plan_id uuid,
  p_today date,
  p_from date,
  p_to date,
  p_deletes jsonb,
  p_updates jsonb,
  p_inserts jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row jsonb;
  v_deleted integer := 0;
  v_updated integer := 0;
  v_inserted integer := 0;
  v_skipped integer := 0;
  v_count integer;
begin
  if p_user_id is null or p_plan_id is null or p_today is null
     or p_from is null or p_to is null or p_from > p_to then
    raise exception 'replan_apply_window: parametros invalidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('replan:' || p_user_id::text || ':' || p_plan_id::text, 0)
  );
  if not exists (
    select 1 from public.study_plans
    where id = p_plan_id and user_id = p_user_id
  ) then
    raise exception 'replan_apply_window: plano nao pertence ao usuario.' using errcode = '22023';
  end if;

  -- Prune: somente BASE pendente de hoje em diante. REAJUSTE/CRITICO e
  -- blocos concluidos nunca sao apagados pela janela (pendencia nao some).
  -- Id ja ausente = retry idempotente; id em outro estado = ignorado.
  for v_row in select value from jsonb_array_elements(coalesce(p_deletes, '[]'::jsonb))
  loop
    delete from public.study_plan_daily_blocks
    where id = (v_row ->> 'id')::uuid
      and user_id = p_user_id
      and study_plan_id = p_plan_id
      and origin = 'BASE'
      and status = 'PENDENTE'
      and scheduled_date >= p_today;
    get diagnostics v_count = row_count;
    v_deleted := v_deleted + v_count;
    if v_count = 0 then v_skipped := v_skipped + 1; end if;
  end loop;

  -- Reducao de duracao com CAS: se ja esta no valor alvo, e retry; se esta
  -- em outro valor, alguem mexeu no meio — conflito desfaz a transacao.
  for v_row in select value from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb))
  loop
    update public.study_plan_daily_blocks
    set duration_minutes = (v_row ->> 'duration_minutes')::integer
    where id = (v_row ->> 'id')::uuid
      and user_id = p_user_id
      and study_plan_id = p_plan_id
      and origin = 'BASE'
      and status = 'PENDENTE'
      and scheduled_date >= p_today
      and duration_minutes = (v_row ->> 'expected_duration_minutes')::integer;
    get diagnostics v_count = row_count;
    if v_count = 0 then
      if exists (
        select 1 from public.study_plan_daily_blocks
        where id = (v_row ->> 'id')::uuid
          and user_id = p_user_id
          and study_plan_id = p_plan_id
          and duration_minutes = (v_row ->> 'duration_minutes')::integer
      ) then
        v_skipped := v_skipped + 1;
      else
        raise exception 'replan_apply_window: conflito de duracao no bloco %.', v_row ->> 'id'
          using errcode = '40001';
      end if;
    else
      v_updated := v_updated + v_count;
    end if;
  end loop;

  for v_row in select value from jsonb_array_elements(coalesce(p_inserts, '[]'::jsonb))
  loop
    if (v_row ->> 'scheduled_date')::date < p_from
       or (v_row ->> 'scheduled_date')::date > p_to
       or (v_row ->> 'duration_minutes')::integer <= 0 then
      raise exception 'replan_apply_window: insert fora da janela.' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.study_plan_items
      where id = (v_row ->> 'item_id')::uuid
        and study_plan_id = p_plan_id
        and discipline_id = (v_row ->> 'discipline_id')::uuid
    ) then
      raise exception 'replan_apply_window: item nao pertence ao plano.' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.study_plan_daily_blocks
      where study_plan_id = p_plan_id
        and scheduled_date = (v_row ->> 'scheduled_date')::date
        and item_id = (v_row ->> 'item_id')::uuid
        and origin = 'BASE'
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into public.study_plan_daily_blocks (
      user_id, study_plan_id, item_id, discipline_id, scheduled_date,
      duration_minutes, execution_order, status, origin
    ) values (
      p_user_id, p_plan_id, (v_row ->> 'item_id')::uuid,
      (v_row ->> 'discipline_id')::uuid, (v_row ->> 'scheduled_date')::date,
      (v_row ->> 'duration_minutes')::integer,
      coalesce((v_row ->> 'execution_order')::integer, 0), 'PENDENTE', 'BASE'
    );
    v_inserted := v_inserted + 1;
  end loop;

  return jsonb_build_object(
    'deleted', v_deleted, 'updated', v_updated,
    'inserted', v_inserted, 'skipped', v_skipped
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Redistribuicao: evento + assignments (+ rebuild critico do futuro)
--    numa transacao. Fingerprint repetido (corrida/retry) devolve o evento
--    existente sem somar de novo. Merges sao registrados no details.
-- ----------------------------------------------------------------------------
create or replace function public.replan_apply_redistribution(
  p_user_id uuid,
  p_plan_id uuid,
  p_today date,
  p_critical boolean,
  p_event jsonb,
  p_assignments jsonb,
  p_base_inserts jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row jsonb;
  v_event_id uuid;
  v_existing_event uuid;
  v_fingerprint text := p_event -> 'details' ->> 'operation_fingerprint';
  v_merges jsonb := '[]'::jsonb;
  v_target_id uuid;
  v_count integer;
begin
  if p_user_id is null or p_plan_id is null or p_today is null
     or v_fingerprint is null or btrim(v_fingerprint) = '' then
    raise exception 'replan_apply_redistribution: parametros invalidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('replan:' || p_user_id::text || ':' || p_plan_id::text, 0)
  );
  if not exists (
    select 1 from public.study_plans
    where id = p_plan_id and user_id = p_user_id
  ) then
    raise exception 'replan_apply_redistribution: plano nao pertence ao usuario.'
      using errcode = '22023';
  end if;

  select id into v_existing_event
  from public.study_plan_replan_events
  where user_id = p_user_id
    and details ->> 'operation_fingerprint' = v_fingerprint
    and reverted_at is null
  limit 1;
  if v_existing_event is not null then
    return jsonb_build_object('event_id', v_existing_event, 'duplicate', true);
  end if;

  if coalesce(p_critical, false) then
    -- Rebuild critico sem perder historico: concluidos/manuais ficam.
    delete from public.study_plan_daily_blocks
    where user_id = p_user_id
      and study_plan_id = p_plan_id
      and scheduled_date >= p_today
      and status in ('PENDENTE', 'EM_ANDAMENTO');
    for v_row in select value from jsonb_array_elements(coalesce(p_base_inserts, '[]'::jsonb))
    loop
      if (v_row ->> 'scheduled_date')::date < p_today
         or (v_row ->> 'duration_minutes')::integer <= 0
         or not exists (
           select 1 from public.study_plan_items
           where id = (v_row ->> 'item_id')::uuid
             and study_plan_id = p_plan_id
             and discipline_id = (v_row ->> 'discipline_id')::uuid
         ) then
        raise exception 'replan_apply_redistribution: base invalida no rebuild.'
          using errcode = '22023';
      end if;
      if exists (
        select 1 from public.study_plan_daily_blocks
        where study_plan_id = p_plan_id
          and scheduled_date = (v_row ->> 'scheduled_date')::date
          and item_id = (v_row ->> 'item_id')::uuid
          and origin = 'BASE'
      ) then
        continue;
      end if;
      insert into public.study_plan_daily_blocks (
        user_id, study_plan_id, item_id, discipline_id, scheduled_date,
        duration_minutes, execution_order, status, origin
      ) values (
        p_user_id, p_plan_id, (v_row ->> 'item_id')::uuid,
        (v_row ->> 'discipline_id')::uuid, (v_row ->> 'scheduled_date')::date,
        (v_row ->> 'duration_minutes')::integer,
        coalesce((v_row ->> 'execution_order')::integer, 0), 'PENDENTE', 'BASE'
      );
    end loop;
  end if;

  insert into public.study_plan_replan_events (
    user_id, study_plan_id, trigger, reason, pending_minutes, pending_blocks,
    redistributed_days, unscheduled_minutes, critical, details
  ) values (
    p_user_id, p_plan_id,
    coalesce(p_event ->> 'trigger', 'AUTO'),
    coalesce(p_event ->> 'reason', 'normal_redistribution'),
    coalesce((p_event ->> 'pending_minutes')::integer, 0),
    coalesce((p_event ->> 'pending_blocks')::integer, 0),
    coalesce((p_event ->> 'redistributed_days')::integer, 0),
    coalesce((p_event ->> 'unscheduled_minutes')::integer, 0),
    coalesce(p_critical, false),
    coalesce(p_event -> 'details', '{}'::jsonb)
  )
  returning id into v_event_id;

  for v_row in select value from jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb))
  loop
    if (v_row ->> 'scheduled_date')::date <= p_today
       or (v_row ->> 'minutes')::integer <= 0
       or not exists (
         select 1 from public.study_plan_daily_blocks
         where id = (v_row ->> 'source_block_id')::uuid
           and user_id = p_user_id
           and study_plan_id = p_plan_id
           and discipline_id = (v_row ->> 'discipline_id')::uuid
       ) then
      raise exception 'replan_apply_redistribution: assignment invalido.'
        using errcode = '22023';
    end if;

    select id into v_target_id
    from public.study_plan_daily_blocks
    where source_block_id = (v_row ->> 'source_block_id')::uuid
      and scheduled_date = (v_row ->> 'scheduled_date')::date
      and origin in ('REAJUSTE', 'CRITICO')
      and status = 'PENDENTE'
      and user_id = p_user_id
      and study_plan_id = p_plan_id
    limit 1;

    if v_target_id is not null then
      update public.study_plan_daily_blocks
      set duration_minutes = duration_minutes + (v_row ->> 'minutes')::integer
      where id = v_target_id;
      v_merges := v_merges || jsonb_build_object(
        'block_id', v_target_id, 'minutes', (v_row ->> 'minutes')::integer
      );
    else
      insert into public.study_plan_daily_blocks (
        user_id, study_plan_id, item_id, discipline_id, scheduled_date,
        duration_minutes, execution_order, status, origin,
        source_block_id, replan_event_id
      ) values (
        p_user_id, p_plan_id,
        nullif(v_row ->> 'item_id', '')::uuid,
        (v_row ->> 'discipline_id')::uuid,
        (v_row ->> 'scheduled_date')::date,
        (v_row ->> 'minutes')::integer, 1, 'PENDENTE',
        case when coalesce(p_critical, false) then 'CRITICO' else 'REAJUSTE' end,
        (v_row ->> 'source_block_id')::uuid, v_event_id
      );
    end if;
    v_target_id := null;
  end loop;

  if jsonb_array_length(v_merges) > 0 then
    update public.study_plan_replan_events
    set details = details || jsonb_build_object('merges', v_merges)
    where id = v_event_id;
  end if;

  return jsonb_build_object('event_id', v_event_id, 'duplicate', false);
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Puxar pendencia para hoje: insere blocos de hoje (com source_block_id)
--    e apaga o futuro redistribuido das mesmas origens, numa transacao.
--    Snapshot do futuro apagado vai no details para o desfazer restaurar.
-- ----------------------------------------------------------------------------
create or replace function public.replan_pull_pending(
  p_user_id uuid,
  p_plan_id uuid,
  p_today date,
  p_event jsonb,
  p_targets jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row jsonb;
  v_event_id uuid;
  v_existing_event uuid;
  v_fingerprint text := p_event -> 'details' ->> 'operation_fingerprint';
  v_deleted_future jsonb := '[]'::jsonb;
  v_next_order integer;
  v_pulled integer := 0;
begin
  if p_user_id is null or p_plan_id is null or p_today is null
     or v_fingerprint is null or btrim(v_fingerprint) = ''
     or jsonb_array_length(coalesce(p_targets, '[]'::jsonb)) = 0 then
    raise exception 'replan_pull_pending: parametros invalidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('replan:' || p_user_id::text || ':' || p_plan_id::text, 0)
  );
  if not exists (
    select 1 from public.study_plans
    where id = p_plan_id and user_id = p_user_id
  ) then
    raise exception 'replan_pull_pending: plano nao pertence ao usuario.' using errcode = '22023';
  end if;

  select id into v_existing_event
  from public.study_plan_replan_events
  where user_id = p_user_id
    and details ->> 'operation_fingerprint' = v_fingerprint
    and reverted_at is null
  limit 1;
  if v_existing_event is not null then
    return jsonb_build_object('event_id', v_existing_event, 'duplicate', true, 'pulled_minutes', 0);
  end if;

  -- Snapshot + delete do futuro redistribuido das origens puxadas (so
  -- pendentes; concluido/manual nunca some).
  select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb) into v_deleted_future
  from public.study_plan_daily_blocks b
  where b.user_id = p_user_id
    and b.study_plan_id = p_plan_id
    and b.scheduled_date > p_today
    and b.origin in ('REAJUSTE', 'CRITICO')
    and b.status = 'PENDENTE'
    and b.source_block_id in (
      select (t ->> 'source_block_id')::uuid
      from jsonb_array_elements(p_targets) t
    );

  insert into public.study_plan_replan_events (
    user_id, study_plan_id, trigger, reason, pending_minutes, pending_blocks,
    redistributed_days, unscheduled_minutes, critical, details
  ) values (
    p_user_id, p_plan_id, 'MANUAL', 'manual_pull',
    coalesce((p_event ->> 'pending_minutes')::integer, 0),
    coalesce((p_event ->> 'pending_blocks')::integer, 0),
    1, 0, false,
    coalesce(p_event -> 'details', '{}'::jsonb)
      || jsonb_build_object('deleted_future', v_deleted_future)
  )
  returning id into v_event_id;

  select coalesce(max(execution_order), 0) + 1 into v_next_order
  from public.study_plan_daily_blocks
  where study_plan_id = p_plan_id and scheduled_date = p_today;

  for v_row in select value from jsonb_array_elements(p_targets)
  loop
    if (v_row ->> 'minutes')::integer <= 0
       or not exists (
         select 1 from public.study_plan_daily_blocks
         where id = (v_row ->> 'source_block_id')::uuid
           and user_id = p_user_id
           and study_plan_id = p_plan_id
           and discipline_id = (v_row ->> 'discipline_id')::uuid
       ) then
      raise exception 'replan_pull_pending: alvo invalido.' using errcode = '22023';
    end if;
    -- Ja puxado hoje para a mesma origem: nao duplica.
    if exists (
      select 1 from public.study_plan_daily_blocks
      where source_block_id = (v_row ->> 'source_block_id')::uuid
        and scheduled_date = p_today
        and origin in ('REAJUSTE', 'CRITICO')
        and status = 'PENDENTE'
        and user_id = p_user_id
        and study_plan_id = p_plan_id
    ) then
      continue;
    end if;
    insert into public.study_plan_daily_blocks (
      user_id, study_plan_id, item_id, discipline_id, scheduled_date,
      duration_minutes, execution_order, status, origin,
      source_block_id, replan_event_id
    ) values (
      p_user_id, p_plan_id,
      nullif(v_row ->> 'item_id', '')::uuid,
      (v_row ->> 'discipline_id')::uuid, p_today,
      (v_row ->> 'minutes')::integer, v_next_order, 'PENDENTE', 'REAJUSTE',
      (v_row ->> 'source_block_id')::uuid, v_event_id
    );
    v_next_order := v_next_order + 1;
    v_pulled := v_pulled + (v_row ->> 'minutes')::integer;
  end loop;

  delete from public.study_plan_daily_blocks
  where user_id = p_user_id
    and study_plan_id = p_plan_id
    and scheduled_date > p_today
    and origin in ('REAJUSTE', 'CRITICO')
    and status = 'PENDENTE'
    and source_block_id in (
      select (t ->> 'source_block_id')::uuid
      from jsonb_array_elements(p_targets) t
    );

  return jsonb_build_object(
    'event_id', v_event_id, 'duplicate', false, 'pulled_minutes', v_pulled
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Fechar bloco manualmente: resolve por id ou por item de hoje, preserva
--    o primeiro fechamento (retry idempotente) e so insere com plano/item/
--    disciplina validados. Sem alvo real = not_found (nunca sucesso falso).
-- ----------------------------------------------------------------------------
create or replace function public.replan_close_block(
  p_user_id uuid,
  p_block_id uuid,
  p_plan_id uuid,
  p_item_id uuid,
  p_today date,
  p_planned_minutes integer,
  p_pending_minutes integer
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_block public.study_plan_daily_blocks%rowtype;
  v_discipline_id uuid;
  v_next_order integer;
begin
  if p_user_id is null or p_today is null
     or coalesce(p_planned_minutes, 0) < 0 or coalesce(p_pending_minutes, 0) < 0 then
    raise exception 'replan_close_block: parametros invalidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('replan-close:' || p_user_id::text, 0)
  );

  if p_block_id is not null then
    select * into v_block
    from public.study_plan_daily_blocks
    where id = p_block_id and user_id = p_user_id;
  end if;
  if v_block.id is null and p_item_id is not null then
    select * into v_block
    from public.study_plan_daily_blocks
    where user_id = p_user_id
      and item_id = p_item_id
      and scheduled_date = p_today
    order by execution_order asc, created_at asc
    limit 1;
  end if;

  if v_block.id is not null then
    if v_block.status in ('CONCLUIDO_MANUAL', 'CONCLUIDO') then
      return 'already_closed';
    end if;
    update public.study_plan_daily_blocks
    set status = 'CONCLUIDO_MANUAL',
        manual_pending_minutes = coalesce(p_pending_minutes, 0),
        manual_close_at = now()
    where id = v_block.id and user_id = p_user_id
      and status not in ('CONCLUIDO_MANUAL', 'CONCLUIDO');
    return 'closed';
  end if;

  -- Sem bloco persistido: so insere se item+plano forem reais do usuario.
  if p_plan_id is null or p_item_id is null then
    return 'not_found';
  end if;
  select i.discipline_id into v_discipline_id
  from public.study_plan_items i
  join public.study_plans p on p.id = i.study_plan_id
  where i.id = p_item_id and i.study_plan_id = p_plan_id and p.user_id = p_user_id;
  if v_discipline_id is null then
    return 'not_found';
  end if;

  select coalesce(max(execution_order), 0) + 1 into v_next_order
  from public.study_plan_daily_blocks
  where study_plan_id = p_plan_id and scheduled_date = p_today;

  insert into public.study_plan_daily_blocks (
    user_id, study_plan_id, item_id, discipline_id, scheduled_date,
    duration_minutes, execution_order, status, origin,
    manual_pending_minutes, manual_close_at
  ) values (
    p_user_id, p_plan_id, p_item_id, v_discipline_id, p_today,
    greatest(coalesce(p_planned_minutes, 0), 1), v_next_order,
    'CONCLUIDO_MANUAL', 'BASE', coalesce(p_pending_minutes, 0), now()
  );
  return 'closed';
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Desfazer: apaga blocos pendentes do evento, decrementa merges, restaura
--    futuro apagado pela puxada e marca reverted_at — tudo ou nada.
--    Ja desfeito = already_reverted (retry seguro). Concluido/manual fica.
-- ----------------------------------------------------------------------------
create or replace function public.replan_undo_event(
  p_user_id uuid,
  p_event_id uuid
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_event public.study_plan_replan_events%rowtype;
  v_row jsonb;
begin
  if p_user_id is null or p_event_id is null then
    raise exception 'replan_undo_event: parametros invalidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('replan-undo:' || p_user_id::text || ':' || p_event_id::text, 0)
  );

  select * into v_event
  from public.study_plan_replan_events
  where id = p_event_id and user_id = p_user_id;
  if v_event.id is null then
    return 'not_found';
  end if;
  if v_event.critical then
    return 'critical';
  end if;
  if v_event.reverted_at is not null then
    return 'already_reverted';
  end if;

  delete from public.study_plan_daily_blocks
  where replan_event_id = p_event_id
    and user_id = p_user_id
    and status in ('PENDENTE', 'EM_ANDAMENTO');

  for v_row in
    select value from jsonb_array_elements(coalesce(v_event.details -> 'merges', '[]'::jsonb))
  loop
    delete from public.study_plan_daily_blocks
    where id = (v_row ->> 'block_id')::uuid
      and user_id = p_user_id
      and origin in ('REAJUSTE', 'CRITICO')
      and status = 'PENDENTE'
      and duration_minutes <= (v_row ->> 'minutes')::integer;
    update public.study_plan_daily_blocks
    set duration_minutes = duration_minutes - (v_row ->> 'minutes')::integer
    where id = (v_row ->> 'block_id')::uuid
      and user_id = p_user_id
      and origin in ('REAJUSTE', 'CRITICO')
      and status = 'PENDENTE'
      and duration_minutes > (v_row ->> 'minutes')::integer;
  end loop;

  for v_row in
    select value from jsonb_array_elements(coalesce(v_event.details -> 'deleted_future', '[]'::jsonb))
  loop
    if (v_row ->> 'user_id')::uuid is distinct from p_user_id
       or (v_row ->> 'study_plan_id')::uuid is distinct from v_event.study_plan_id then
      continue;
    end if;
    begin
    insert into public.study_plan_daily_blocks (
      id, user_id, study_plan_id, item_id, discipline_id, scheduled_date,
      duration_minutes, execution_order, status, origin,
      source_block_id, replan_event_id, manual_pending_minutes, manual_close_at
    ) values (
      (v_row ->> 'id')::uuid, p_user_id, v_event.study_plan_id,
      nullif(v_row ->> 'item_id', '')::uuid,
      (v_row ->> 'discipline_id')::uuid,
      (v_row ->> 'scheduled_date')::date,
      (v_row ->> 'duration_minutes')::integer,
      coalesce((v_row ->> 'execution_order')::integer, 0),
      coalesce(v_row ->> 'status', 'PENDENTE'),
      coalesce(v_row ->> 'origin', 'REAJUSTE'),
      nullif(v_row ->> 'source_block_id', '')::uuid,
      nullif(v_row ->> 'replan_event_id', '')::uuid,
      coalesce((v_row ->> 'manual_pending_minutes')::integer, 0),
      nullif(v_row ->> 'manual_close_at', '')::timestamptz
    )
    on conflict (id) do nothing;
    exception when unique_violation then
      -- Ja existe redistribuicao pendente da mesma origem/data: nao duplica.
      null;
    end;
  end loop;

  update public.study_plan_replan_events
  set reverted_at = now()
  where id = p_event_id and user_id = p_user_id and reverted_at is null;

  return 'applied';
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Preferencia auto-replan sem read-modify-write (nao apaga outras chaves
--    de preferences em corrida).
-- ----------------------------------------------------------------------------
create or replace function public.replan_set_auto_preference(
  p_user_id uuid,
  p_enabled boolean
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_user_id is null or p_enabled is null then
    raise exception 'replan_set_auto_preference: parametros invalidos.' using errcode = '22023';
  end if;
  update public.profiles
  set preferences = jsonb_set(
    coalesce(preferences, '{}'::jsonb), '{adaptive_replan}', to_jsonb(p_enabled), true
  )
  where id = p_user_id;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.replan_apply_window(uuid, uuid, date, date, date, jsonb, jsonb, jsonb) from public;
revoke all on function public.replan_apply_redistribution(uuid, uuid, date, boolean, jsonb, jsonb, jsonb) from public;
revoke all on function public.replan_pull_pending(uuid, uuid, date, jsonb, jsonb) from public;
revoke all on function public.replan_close_block(uuid, uuid, uuid, uuid, date, integer, integer) from public;
revoke all on function public.replan_undo_event(uuid, uuid) from public;
revoke all on function public.replan_set_auto_preference(uuid, boolean) from public;

grant execute on function public.replan_apply_window(uuid, uuid, date, date, date, jsonb, jsonb, jsonb) to authenticated, service_role;
grant execute on function public.replan_apply_redistribution(uuid, uuid, date, boolean, jsonb, jsonb, jsonb) to authenticated, service_role;
grant execute on function public.replan_pull_pending(uuid, uuid, date, jsonb, jsonb) to authenticated, service_role;
grant execute on function public.replan_close_block(uuid, uuid, uuid, uuid, date, integer, integer) to authenticated, service_role;
grant execute on function public.replan_undo_event(uuid, uuid) to authenticated, service_role;
grant execute on function public.replan_set_auto_preference(uuid, boolean) to authenticated, service_role;

comment on function public.replan_apply_window(uuid, uuid, date, date, date, jsonb, jsonb, jsonb)
  is 'Fase 2D item 6: janela diaria atomica/idempotente (prune so BASE pendente + inserts BASE sem duplicar).';
comment on function public.replan_apply_redistribution(uuid, uuid, date, boolean, jsonb, jsonb, jsonb)
  is 'Fase 2D item 6: evento + assignments (+rebuild critico) atomicos, fingerprint anti-duplicacao, merges registrados.';
comment on function public.replan_pull_pending(uuid, uuid, date, jsonb, jsonb)
  is 'Fase 2D item 6: puxar pendencia para hoje atomico, com source_block_id e snapshot do futuro apagado.';
comment on function public.replan_close_block(uuid, uuid, uuid, uuid, date, integer, integer)
  is 'Fase 2D item 6: fechar bloco idempotente; not_found nunca vira sucesso.';
comment on function public.replan_undo_event(uuid, uuid)
  is 'Fase 2D item 6: desfazer atomico (blocos + merges + futuro restaurado + reverted_at).';
comment on function public.replan_set_auto_preference(uuid, boolean)
  is 'Fase 2D item 6: preferencia adaptive_replan via jsonb_set, sem apagar outras chaves.';
