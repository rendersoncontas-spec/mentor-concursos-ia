-- ============================================================================
-- A2 frente Revisões — origem CUSTOM_TOPIC em review_items.
--
-- Tópicos criados/importados pelo aluno vivem no customEdital do concurso
-- ativo (user_targets.main_study_source), não no catálogo global
-- (topics/subtopics). Sem esta origem:
--   • "Adicionar tópico" nas Revisões não listava os tópicos do aluno;
--   • sessão pelo plano nomeando um tópico do customEdital não casava com
--     nada no catálogo global e caía (na melhor hipótese) no item da
--     disciplina, perdendo a especificidade do conteúdo estudado.
--
-- source_type = 'CUSTOM_TOPIC', source_id = id do tópico no customEdital
-- (texto livre, ex.: 'custom-1730000000000' — por isso source_id precisa ser
-- text; se já for text, o ALTER abaixo é apenas uma reafirmação do tipo).
-- A unicidade existente (user_id, source_type, source_id) continua impedindo
-- duplicar. Nenhuma linha é criada, alterada ou apagada.
--
-- Idempotente (DROP IF EXISTS + ADD; ALTER TYPE para o mesmo tipo é seguro).
-- NÃO APLICAR automaticamente: revisar e aplicar pelo pipeline usual.
-- Enquanto não aplicada, a geração automática cai para o item da disciplina
-- (auto-review.ts) e a adição manual de tópico do aluno devolve erro
-- controlado — nada some em silêncio.
-- ============================================================================

alter table public.review_items
  alter column source_id type text using source_id::text;

alter table public.review_items
  drop constraint if exists review_items_source_type_check;
alter table public.review_items
  add constraint review_items_source_type_check
  check (source_type in ('EDITAL_TOPIC', 'EDITAL_SUBTOPIC', 'DISCIPLINE', 'CUSTOM_TOPIC'));
