import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * A1 frente ranking — wiring da migração SQL do ranking
 * (supabase/migrations/20261222_a1_ranking_timezone_future_streak.sql,
 * escrita e NÃO aplicada automaticamente).
 *
 * O SQL não roda na suíte; este teste trava as garantias no texto da
 * migração para uma edição futura não reintroduzir:
 * - semana começando domingo 21h SP (date_trunc sem reconverter o fuso);
 * - sessão futura pontuando (sem limite superior em now());
 * - sequência do perfil público fixa em 0;
 * - cast cru de metadata derrubando o ranking ("abc"::int).
 */
// Sem comentários: eles citam de propósito os padrões proibidos ao
// explicar a causa (ex.: "'currentStreak', 0 fixos no SQL"), e a trava
// vale para o SQL executável, não para a explicação.
const sql = fs
  .readFileSync(
    path.join(
      process.cwd(),
      "supabase/migrations/20261222_a1_ranking_timezone_future_streak.sql",
    ),
    "utf-8",
  )
  .replace(/--.*$/gm, "")

describe("migração A1 do ranking: semana SP, sem futuro, sequência real, cast seguro", () => {
  it("limites de semana reconvertem para America/Sao_Paulo depois do date_trunc", () => {
    assert.match(
      sql,
      /date_trunc\('week', v_now AT TIME ZONE 'America\/Sao_Paulo'\) AT TIME ZONE 'America\/Sao_Paulo'/,
    )
    // Padrão antigo: date_trunc(...)::date / atribuição direta sem reconverter.
    assert.doesNotMatch(sql, /date_trunc\('week', now\(\) AT TIME ZONE 'America\/Sao_Paulo'\)::date/)
  })

  it("ranking global termina no máximo em now() (sessão futura fora)", () => {
    assert.match(sql, /ELSE v_now\s+END;\s+WITH base AS/)
    assert.match(sql, /AND sh\.started_at <= v_end_date/)
  })

  it("perfil público, top1 e view pública ignoram started_at futuro", () => {
    const futureFilters = sql.match(/started_at <= v_now/g) ?? []
    assert.ok(futureFilters.length >= 5, `esperava >=5 filtros, achei ${futureFilters.length}`)
    assert.match(sql, /and sh\.started_at <= now\(\)/)
  })

  it("sequência do perfil é calculada (não mais fixa em 0) com dia = duration > 0 em SP", () => {
    assert.match(sql, /'currentStreak', v_current_streak/)
    assert.match(sql, /'longestStreak', v_longest_streak/)
    assert.doesNotMatch(sql, /'currentStreak', 0/)
    assert.match(sql, /COALESCE\(sh\.duration_minutes, 0\) > 0/)
    assert.match(sql, /WHERE last_day >= v_today_sp - 1/)
  })

  it("metadata passa pelo cast seguro, sem ::int cru em questions/pages", () => {
    assert.match(sql, /create or replace function public\.ranking_safe_metadata_number/)
    assert.match(sql, /ranking_safe_metadata_number\(sh\.metadata->'questions_answered'\)/)
    assert.match(sql, /ranking_safe_metadata_number\(sh\.metadata->'pages_read'\)/)
    assert.doesNotMatch(sql, /\(sh\.metadata->>'questions_answered'\)::int/)
    assert.doesNotMatch(sql, /\(sh\.metadata->>'pages_read'\)::int/)
    assert.doesNotMatch(sql, /\(sh\.metadata->>'questions_correct'\)::int/)
  })

  it("identidade vem de auth.uid() e anon não executa as RPCs do ranking", () => {
    assert.match(sql, /v_current_user_id := auth\.uid\(\);/)
    assert.match(sql, /revoke execute on function public\.get_public_study_profile\(uuid, uuid\) from anon;/)
    assert.match(sql, /revoke execute on function public\.get_global_ranking\(text, uuid, integer\) from anon;/)
  })
})
