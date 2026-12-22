-- ============================================================================
-- P1 item 6 — revisões automáticas: origem DISCIPLINE em review_items.
--
-- Auditoria 21/12/2026: sessões com erros e simulado registrado não geravam
-- revisão nenhuma (fila vazia; a tela admitia "Nada é agendado
-- automaticamente"). A geração automática (src/application/review-engine/
-- auto-review.ts) cria o item do tópico/subtópico do edital quando ele é
-- identificável; quando só a disciplina é conhecida (matéria de simulado
-- manual com erro, sessão sem tópico), o item é da disciplina:
-- source_type = 'DISCIPLINE', source_id = disciplines.id.
--
-- Esta migration só alarga o CHECK de source_type para aceitar o novo valor.
-- Nenhuma linha é criada, alterada ou apagada; a unicidade existente
-- (user_id, source_type, source_id) continua impedindo duplicar o item da
-- mesma disciplina para o mesmo usuário. Idempotente (DROP IF EXISTS +
-- ADD). NÃO APLICAR automaticamente: revisar e aplicar pelo pipeline usual.
-- Enquanto não aplicada, a geração automática de item de disciplina falha
-- de forma controlada (logada) sem derrubar o salvamento da sessão/simulado;
-- itens de tópico/subtópico já funcionam sem esta migration.
-- ============================================================================

alter table public.review_items
  drop constraint if exists review_items_source_type_check;
alter table public.review_items
  add constraint review_items_source_type_check
  check (source_type in ('EDITAL_TOPIC', 'EDITAL_SUBTOPIC', 'DISCIPLINE'));
