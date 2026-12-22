-- ============================================================================
-- Nota ponderada e nota de corte nos Simulados (2026-12-22).
--
-- O que faz:
--   - simulados.max_score: nota máxima da prova/simulado (opcional).
--   - simulados.cutoff_score: nota de corte (opcional; exige max_score).
--   - simulado_disciplines.weight: peso da matéria na nota ponderada.
--     A coluna já existe em produção (numeric, default 1.0, gravada fixa e
--     nunca lida até esta feature); o ADD COLUMN IF NOT EXISTS abaixo só
--     cobre um banco onde ela ainda não exista, e o UPDATE preenche 1 onde
--     estiver NULL. A nota ponderada em si NÃO é gravada: é derivável das
--     matérias (acertos/erros/questões × peso), então nenhuma coluna nova
--     de nota ponderada é criada.
--   - CHECKs guardados no padrão de 20260929_g12_integrity_checks.sql: cada
--     constraint só é criada se NENHUMA linha existente a viola (bloco DO
--     com NOTICE + skip); se alguma linha violar, nada é corrigido nem
--     apagado aqui e o CHECK fica para depois da correção manual.
--     Regras: weight > 0 e <= 10; max_score > 0 e <= 10000;
--     cutoff_score >= 0, exige max_score e <= max_score.
--
-- Aplicação MANUAL no Supabase (SQL Editor / pipeline usual): esta migration
-- não é aplicada automaticamente pelo código. Idempotente: pode rodar de
-- novo sem erro (IF NOT EXISTS, UPDATE só onde NULL, DROP IF EXISTS + ADD
-- dentro dos guards). Nenhum dado é apagado. A RLS existente de simulados e
-- simulado_disciplines já cobre as colunas novas — nenhuma policy nova.
--
-- Consequência de NÃO aplicar: há degradação graciosa — salvar um simulado
-- informando nota máxima e/ou corte grava o simulado sem máxima/corte
-- (as colunas max_score/cutoff_score ainda não existem no banco) e avisa:
-- "Simulado salvo, mas nota máxima/corte não foram gravados — migração pendente",
-- sem duplicar o registro. O peso por matéria funciona sem esta migration,
-- pois a coluna weight já existe; só os CHECKs de faixa (peso/máxima/corte)
-- dependem dela, além da validação no servidor, que recusa valores fora da
-- faixa de qualquer forma.
-- ============================================================================

-- ▸ Nota máxima e nota de corte no cabeçalho do simulado --------------------
ALTER TABLE public.simulados
  ADD COLUMN IF NOT EXISTS max_score numeric,
  ADD COLUMN IF NOT EXISTS cutoff_score numeric;

-- ▸ Peso por matéria (já existe em produção; cobre banco sem a coluna) ------
ALTER TABLE public.simulado_disciplines
  ADD COLUMN IF NOT EXISTS weight numeric DEFAULT 1;

UPDATE public.simulado_disciplines SET weight = 1 WHERE weight IS NULL;

COMMENT ON COLUMN public.simulados.max_score IS 'Nota máxima da prova/simulado (opcional, > 0 e <= 10000). NULL = não informada.';
COMMENT ON COLUMN public.simulados.cutoff_score IS 'Nota de corte na mesma escala de max_score (opcional, >= 0 e <= max_score; exige max_score). NULL = sem corte.';
COMMENT ON COLUMN public.simulado_disciplines.weight IS 'Peso da matéria na nota ponderada (> 0 e <= 10, default 1). A nota ponderada é derivada, não gravada.';

-- ▸ CHECKs guardados (só cria se nenhuma linha existente viola) -------------

-- simulado_disciplines.weight > 0 e <= 10
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.simulado_disciplines
    WHERE weight IS NOT NULL AND (weight <= 0 OR weight > 10)
  ) THEN
    RAISE NOTICE 'simulado_disciplines.weight fora de (0, 10] existente — CHECK NÃO criado.';
  ELSE
    ALTER TABLE public.simulado_disciplines DROP CONSTRAINT IF EXISTS simulado_disciplines_weight_range;
    ALTER TABLE public.simulado_disciplines ADD CONSTRAINT simulado_disciplines_weight_range
      CHECK (weight > 0 AND weight <= 10);
  END IF;
END $$;

-- simulados.max_score > 0 e <= 10000 (NULL = não informada)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.simulados
    WHERE max_score IS NOT NULL AND (max_score <= 0 OR max_score > 10000)
  ) THEN
    RAISE NOTICE 'simulados.max_score fora de (0, 10000] existente — CHECK NÃO criado.';
  ELSE
    ALTER TABLE public.simulados DROP CONSTRAINT IF EXISTS simulados_max_score_range;
    ALTER TABLE public.simulados ADD CONSTRAINT simulados_max_score_range
      CHECK (max_score IS NULL OR (max_score > 0 AND max_score <= 10000));
  END IF;
END $$;

-- simulados.cutoff_score >= 0, exige max_score e <= max_score
-- (NULL = sem corte)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.simulados
    WHERE cutoff_score IS NOT NULL
      AND (max_score IS NULL OR cutoff_score < 0 OR cutoff_score > max_score)
  ) THEN
    RAISE NOTICE 'simulados.cutoff_score inválido existente (sem máxima, negativo ou acima da máxima) — CHECK NÃO criado.';
  ELSE
    ALTER TABLE public.simulados DROP CONSTRAINT IF EXISTS simulados_cutoff_score_range;
    ALTER TABLE public.simulados ADD CONSTRAINT simulados_cutoff_score_range
      CHECK (cutoff_score IS NULL OR (max_score IS NOT NULL AND cutoff_score >= 0 AND cutoff_score <= max_score));
  END IF;
END $$;
