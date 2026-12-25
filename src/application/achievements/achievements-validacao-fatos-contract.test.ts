// Ideia 7 (conquistas validando fato no banco) — contrato da migração.
//
// O SQL não executa na suíte (sem Postgres real, mesmo padrão dos testes
// vizinhos): isto trava textualmente que a RPC só grava id com fato,
// espelha as fórmulas do app por categoria, nunca grava REPLAN_*, devolve
// já persistido sem revalidar e mantém trilha honesta. Comportamento puro
// da avaliação continua em achievements-evaluation.test.ts.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

import { ACHIEVEMENTS_LIST } from "@/domain/achievements/achievements.types"

function read(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), "utf-8")
}

const MIGRATION = "supabase/migrations/20261224_conquistas_validacao_fatos.sql"
const BANCO_VIVO = "20261224_banco_vivo_altos.sql"
// Fase 3 (fechamento): a média de simulados da RPC foi alinhada à definição
// única do app (acertos ÷ questões) nesta migração posterior — é ela que
// vale para a fórmula; o resto da função continua o da migração acima.
const FASE3_MEDIA = "supabase/migrations/20261225_fase3_conquistas_media_simulados.sql"
const fase3Sql = read(FASE3_MEDIA)
const fase3Code = fase3Sql.replace(/--.*$/gm, "")

const sql = read(MIGRATION)
// Sem comentários: as travas valem para o código, não para o cabeçalho.
const code = sql.replace(/--.*$/gm, "")

function eligibilityCase(id: string): string {
  const match = code.match(new RegExp(`WHEN '${id}' THEN ([^\\n]+(?:\\n\\s+AND [^\\n]+)?)`))
  assert.ok(match, `elegibilidade sem ${id}`)
  return match[1] ?? ""
}

describe("Ideia 7 — ordem, segurança e allowlist", () => {
  it("migração ordena depois da banco_vivo e declara a dependência", () => {
    assert.ok(
      "20261224_conquistas_validacao_fatos.sql" > BANCO_VIVO,
      "nome precisa ordenar depois da banco_vivo num push ordenado",
    )
    assert.match(sql, /DEPOIS de 20261224_banco_vivo_altos\.sql/)
    assert.match(sql, /NÃO aplicada automaticamente/)
    assert.doesNotMatch(code, /DROP TABLE|TRUNCATE|DELETE FROM public\.achievement_unlocks/i)
  })

  it("RPC security definer, search_path vazio, auth.uid e grants fechados", () => {
    assert.match(
      code,
      /CREATE OR REPLACE FUNCTION public\.record_achievement_unlocks\(p_achievement_ids text\[\]\)/,
    )
    assert.match(code, /SECURITY DEFINER/)
    assert.match(code, /SET search_path = ''/)
    assert.match(code, /v_user_id uuid := auth\.uid\(\)/)
    assert.match(code, /cardinality\(p_achievement_ids\) > 70/)
    assert.match(code, /count\(DISTINCT x\)/)
    assert.match(code, /Conquista desconhecida/)
    assert.match(
      code,
      /REVOKE ALL ON FUNCTION public\.record_achievement_unlocks\(text\[\]\)\s+FROM PUBLIC, anon/,
    )
    assert.match(
      code,
      /GRANT EXECUTE ON FUNCTION public\.record_achievement_unlocks\(text\[\]\)\s+TO authenticated/,
    )
  })

  it("allowlist é exatamente o catálogo de 70 conquistas", () => {
    const block = code.match(/v_allowed_ids text\[\] := ARRAY\[([\s\S]*?)\];/)
    assert.ok(block, "bloco da allowlist não encontrado")
    const inSql = [...(block[1] ?? "").matchAll(/'([A-Z][A-Z0-9_]+)'/g)].map((m) => m[1])
    assert.equal(inSql.length, 70)
    assert.deepEqual(new Set(inSql), new Set(ACHIEVEMENTS_LIST.map((def) => def.id)))
  })

  it("elegibilidade cobre cada id do catálogo exatamente uma vez", () => {
    const whens = [...code.matchAll(/WHEN '([A-Z][A-Z0-9_]+)' THEN/g)].map((m) => m[1])
    assert.equal(whens.length, 70)
    assert.deepEqual(new Set(whens), new Set(ACHIEVEMENTS_LIST.map((def) => def.id)))
  })
})

describe("Ideia 7 — já persistido retorna, sem fato filtra", () => {
  it("persistido é separado antes de recalcular fato e retorna sem trilha", () => {
    const persistedAt = code.indexOf("v_persisted_ids")
    const factsAt = code.indexOf("WITH raw_sessions AS")
    assert.ok(persistedAt > 0 && factsAt > persistedAt, "persistido antes dos fatos")
    assert.match(code, /NOT \(req\.id = ANY \(v_persisted_ids\)\)/)
    assert.match(code, /IF cardinality\(v_pending_ids\) = 0 THEN/)
  })

  it("insert só do elegível; retorno só do persistido (rejeitado some)", () => {
    assert.match(
      code,
      /INSERT INTO public\.achievement_unlocks \(user_id, achievement_id\)\s+SELECT v_user_id, req\.id\s+FROM unnest\(v_eligible_ids\)/,
    )
    assert.doesNotMatch(
      code,
      /FROM unnest\(p_achievement_ids\) AS req \(id\)\s+ON CONFLICT/,
      "insert não pode ser do lote pedido, só do elegível",
    )
    assert.match(code, /ON CONFLICT \(user_id, achievement_id\) DO NOTHING/)
    assert.match(sql, /FILTRAR silenciosamente/)
  })

  it("trilha: gravado de novo via RETURNING e rejeitado com dedup de 24h", () => {
    assert.match(code, /RETURNING achievement_id/)
    assert.match(code, /IF cardinality\(v_newly_ids\) > 0 THEN/)
    assert.match(code, /'ACHIEVEMENT_UNLOCK_RECORDED'/)
    assert.match(code, /jsonb_build_object\('achievementIds', to_jsonb\(v_newly_ids\)\)/)
    assert.match(code, /'ACHIEVEMENT_UNLOCK_REJECTED'/)
    assert.match(code, /a\.metadata -> 'achievementIds' = to_jsonb\(v_rejected_ids\)/)
    assert.match(code, /a\.created_at >= now\(\) - interval '24 hours'/)
    // Nada de trilha com o lote inteiro pedido, como na banco_vivo.
    assert.doesNotMatch(code, /to_jsonb\(p_achievement_ids\)/)
  })
})

describe("Ideia 7 — fórmulas por categoria", () => {
  it("primeiras conquistas e onboarding", () => {
    assert.match(eligibilityCase("FIRST_ACCOUNT"), /^true$/)
    assert.match(eligibilityCase("FIRST_ONBOARDING"), /v_onboarding/)
    assert.match(code, /pr\.onboarding_completed IS TRUE/)
    assert.match(eligibilityCase("FIRST_PLAN"), /v_plans >= 1/)
    assert.match(eligibilityCase("PLAN_CREATED"), /v_plans >= 1/)
    assert.match(eligibilityCase("FIRST_SESSION"), /v_sessions >= 1/)
    assert.match(eligibilityCase("FIRST_QUESTION"), /v_total_questions >= 1/)
    assert.match(eligibilityCase("FIRST_REVIEW"), /v_reviews >= 1/)
  })

  it("horas: minutos clampados por sessão, floor/60, limiares do catálogo", () => {
    assert.match(
      code,
      /greatest\(round\(coalesce\(sh\.duration_minutes, 0\)::numeric\), 0\) AS minutes/,
    )
    assert.match(code, /v_total_hours := floor\(v_total_minutes \/ 60\)/)
    for (const target of [10, 50, 100, 250, 500, 750, 1000, 2000, 3000, 5000]) {
      assert.match(eligibilityCase(`HOURS_${target}`), new RegExp(`v_total_hours >= ${target}$`))
    }
  })

  it("questões e acurácia: metadata seguro, attempts condicional, amostras", () => {
    // Cast seguro: número ou string numérica simples, teto 1e9, acertos
    // limitados às respondidas da sessão.
    assert.match(code, /jsonb_typeof\(sh\.metadata -> 'questions_answered'\) = 'number'/)
    assert.match(code, /jsonb_typeof\(sh\.metadata -> 'questions_correct'\) = 'string'/)
    assert.match(code, /1000000000/)
    assert.match(code, /least\(q_correct_raw, q_answered\) AS q_correct/)
    assert.match(code, /FROM public\.question_attempts a/)
    assert.match(code, /IF v_meta_questions < v_attempts_count THEN/)
    assert.match(
      code,
      /v_total_correct := greatest\(v_meta_correct, v_attempts_correct::numeric\)/,
    )
    assert.match(code, /round\(v_total_correct \/ v_total_questions \* 100\)/)
    for (const target of [1, 50, 250, 500, 1000, 2500, 5000, 10000, 25000]) {
      assert.match(
        eligibilityCase(`QUESTIONS_${target}`),
        new RegExp(`v_total_questions >= ${target}$`),
      )
    }
    const samples: Array<[number, number]> = [
      [70, 30],
      [80, 50],
      [85, 100],
      [90, 250],
      [95, 500],
    ]
    for (const [target, sample] of samples) {
      assert.match(
        eligibilityCase(`ACCURACY_${target}`),
        new RegExp(`v_total_questions >= ${sample} AND v_accuracy >= ${target}$`),
      )
    }
  })

  it("sequência-recorde: dia SP, minutos > 0, sem futuro, maior corrida", () => {
    assert.match(code, /\(now\(\) AT TIME ZONE 'America\/Sao_Paulo'\)::date/)
    assert.match(code, /\(sh\.started_at AT TIME ZONE 'America\/Sao_Paulo'\) AS started_sp/)
    assert.match(code, /SELECT DISTINCT started_sp::date AS day/)
    assert.match(code, /WHERE minutes > 0\s+AND started_sp::date <= v_today_sp/)
    assert.match(code, /row_number\(\) OVER \(ORDER BY day\)/)
    for (const target of [3, 7, 14, 30, 90, 180, 365]) {
      assert.match(
        eligibilityCase(`STREAK_${target}_DAYS`),
        new RegExp(`v_streak_record >= ${target}$`),
      )
    }
  })

  it("revisões e simulados: fontes canônicas e fallback só de simulado", () => {
    assert.match(code, /FROM public\.review_history r/)
    for (const target of [1, 10, 50, 100, 250, 500, 1000]) {
      assert.match(eligibilityCase(`REVIEWS_${target}`), new RegExp(`v_reviews >= ${target}$`))
    }
    assert.match(code, /s\.status = 'FINISHED'/)
    assert.match(code, /count\(\*\) FILTER \(WHERE study_type = 'SIMULADO'\)/)
    assert.match(
      code,
      /v_simulados := v_simulados_finished\s+\+ CASE WHEN v_simulados_finished = 0 THEN v_simulado_sessions ELSE 0 END/,
    )
    // Fase 3 (fechamento): média ÚNICA acertos ÷ questões na migração
    // posterior, igual ao app (simuladoAverageScore) — sem média simples
    // dos percentuais e sem score_percentage solto na soma.
    assert.ok(
      "20261225_fase3_conquistas_media_simulados.sql" >
        "20261224_conquistas_validacao_fatos.sql",
      "nome precisa ordenar depois da validação de fatos num push ordenado",
    )
    assert.match(fase3Sql, /DEPOIS de 20261224_conquistas_validacao_fatos\.sql/)
    assert.match(fase3Sql, /NÃO aplicada automaticamente/)
    assert.doesNotMatch(fase3Code, /DROP TABLE|TRUNCATE|DELETE FROM public\.achievement_unlocks/i)
    assert.match(
      fase3Code,
      /CREATE OR REPLACE FUNCTION public\.record_achievement_unlocks\(p_achievement_ids text\[\]\)/,
    )
    assert.doesNotMatch(fase3Code, /avg\(pct\)/)
    assert.doesNotMatch(fase3Code, /s\.score_percentage/)
    assert.match(fase3Code, /sum\(least\(greatest\(coalesce\(s\.total_correct, 0\), 0\),/)
    assert.match(fase3Code, /FILTER \(WHERE coalesce\(s\.total_questions, 0\) > 0\)::numeric/)
    assert.match(fase3Code, /INTO v_simulados_finished, v_simulado_avg/)
    for (const target of [1, 5, 10, 25, 50, 100]) {
      assert.match(
        eligibilityCase(`SIMULADOS_${target}`),
        new RegExp(`v_simulados >= ${target}$`),
      )
    }
    assert.match(
      eligibilityCase("PERFORMANCE_APPROVAL_RANGE"),
      /v_simulados >= 3\s+AND v_simulado_avg >= 90/,
    )
  })

  it("plano: semana de domingo, planejado até hoje, aderência e master", () => {
    assert.match(code, /v_today_dow := extract\(dow FROM v_today_sp\)::integer/)
    assert.match(code, /v_week_start_sp := v_today_sp - v_today_dow/)
    assert.match(code, /started_sp::date BETWEEN v_week_start_sp AND v_today_sp/)
    assert.match(code, /p\.active IS TRUE/)
    assert.match(code, /FROM public\.study_plan_items i/)
    assert.match(code, /i\.day_of_week BETWEEN 0 AND v_today_dow/)
    assert.match(code, /round\(v_plan_days_done::numeric \/ v_plan_days_total \* 100\)/)
    assert.match(eligibilityCase("PLAN_DAY_DONE"), /v_plan_days_done >= 1/)
    assert.match(
      eligibilityCase("PLAN_WEEK_DONE"),
      /v_plan_days_total > 0\s+AND v_plan_days_done >= v_plan_days_total/,
    )
    assert.match(eligibilityCase("PLAN_ADHERENCE_80"), /v_adherence >= 80/)
    assert.match(eligibilityCase("PLAN_ADHERENCE_90"), /v_adherence >= 90/)
    assert.match(
      eligibilityCase("PLAN_MASTER_4_WEEKS"),
      /v_adherence >= 90\s+AND v_streak_record >= 28/,
    )
  })

  it("REPLAN nunca grava: fato 0 no app, false no SQL", () => {
    assert.match(eligibilityCase("REPLAN_FAST_RECOVERY"), /^false$/)
    assert.match(eligibilityCase("REPLAN_ROUTE_TURN"), /^false$/)
    assert.match(sql, /REPLAN_\*: fato é 0 no app/)
  })

  it("horários SP e disciplina forte/especialista", () => {
    assert.match(code, /extract\(hour FROM started_sp\) >= 6/)
    assert.match(code, /extract\(hour FROM started_sp\) >= 12/)
    assert.match(code, /extract\(hour FROM started_sp\) >= 18/)
    assert.match(code, /extract\(hour FROM started_sp\) <= 22/)
    assert.match(eligibilityCase("TIME_MORNING"), /v_morning >= 5/)
    assert.match(eligibilityCase("TIME_AFTERNOON"), /v_afternoon >= 5/)
    assert.match(eligibilityCase("TIME_NIGHT"), /v_night >= 5/)
    assert.match(code, /GROUP BY discipline_id\s+HAVING sum\(q_answered\) >= 30/)
    assert.match(code, /GROUP BY discipline_id\s+HAVING sum\(q_answered\) >= 50/)
    assert.match(eligibilityCase("DISCIPLINE_STRONG_POINT"), /v_best_disc_30 >= 85/)
    assert.match(eligibilityCase("DISCIPLINE_SPECIALIST"), /v_best_disc_50 >= 90/)
  })

  it("cobertura: tópico distinto e PCT customEdital + progresso + fallback", () => {
    assert.match(code, /jsonb_typeof\(sh\.metadata -> 'topic_name'\) = 'string'/)
    assert.match(code, /lower\(btrim\(sh\.metadata ->> 'topic_name'/)
    assert.match(code, /count\(DISTINCT topic_key\)/)
    assert.match(eligibilityCase("COVERAGE_FIRST_TOPIC"), /v_distinct_topics >= 1/)

    assert.match(code, /FROM public\.user_targets t/)
    assert.match(code, /t\.is_active IS TRUE/)
    assert.match(code, /v_source_json -> 'customEdital'/)
    assert.match(code, /FROM public\.user_disciplines ud/)
    assert.match(code, /ud\.target_id = v_target_id/)
    // Chave ausente não pode virar NULL e matar o fallback.
    assert.match(code, /coalesce\(jsonb_typeof\(v_custom_edital -> ud\.discipline_id::text\)/)
    assert.match(code, /jsonb_array_elements\(/)
    assert.match(code, /DISTINCT ON \(normalized\.topic_id\)/)
    assert.match(code, /FROM public\.edital_topic_progress p/)
    assert.match(code, /p\.checked IS TRUE/)
    assert.match(code, /p\.topic_key = topics\.topic_id/)
    assert.match(code, /JOIN public\.exam_subjects es/)
    assert.match(code, /'subject-' \|\| es\.subject_id::text/)
    assert.match(code, /es\.discipline_id = l\.discipline_id/)
    assert.match(code, /least\(100::numeric,/)
    for (const target of [25, 50, 75, 90, 100]) {
      assert.match(
        eligibilityCase(`COVERAGE_${target}_PCT`),
        new RegExp(`v_coverage_pct >= ${target}$`),
      )
    }
  })

  it("resíduo honesto declarado: fato gravável pelo dono não vira verdade", () => {
    assert.match(sql, /RESÍDUO que esta migração NÃO fecha/)
    assert.match(sql, /tabelas de fato continuam\s*\n-- graváveis pelo próprio usuário/)
  })
})
