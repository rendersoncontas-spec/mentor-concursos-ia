-- ============================================================================
-- P0-1 (auditoria 21/12/2026) — plano de estudos vinculado ao concurso.
--
-- Problema: `study_plans` não guardava a qual concurso (`user_targets`) o
-- plano pertencia. Ao trocar o concurso ativo, o Planejamento continuava
-- exibindo o plano antigo como se fosse do concurso atual.
--
-- Esta migration é idempotente e não apaga dados: só adiciona a coluna
-- anulável `target_id` e um índice. Planos existentes ficam com NULL
-- (legado sem vínculo) e continuam valendo; planos novos passam a gravar o
-- concurso ativo (ver study-plan.service.ts). ON DELETE SET NULL: excluir um
-- concurso não apaga o plano, só desfaz o vínculo.
--
-- Como aplicar: Supabase Dashboard → SQL Editor → colar este arquivo e
-- executar, ou `supabase db push` com a CLI linkada ao projeto.
-- ============================================================================

ALTER TABLE public.study_plans
  ADD COLUMN IF NOT EXISTS target_id UUID
  REFERENCES public.user_targets (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_study_plans_user_target_active
  ON public.study_plans (user_id, target_id, active);

COMMENT ON COLUMN public.study_plans.target_id IS
  'P0-1: concurso (user_targets) ao qual o plano pertence; NULL = plano legado sem vínculo.';
