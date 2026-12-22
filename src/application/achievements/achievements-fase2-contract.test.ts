// Fase 2 (conquistas confiáveis) — contrato do servidor.
//
// A action depende de Supabase/Sentry em runtime, então este teste é de
// wiring (mesmo padrão dos testes vizinhos): garante estruturalmente que
// falha de fonte vira indisponibilidade explícita (não zero), que a
// sequência vem da fonte única das outras telas e que a persistência
// degrada sem a migração. O comportamento puro está em
// src/domain/achievements/achievements-evaluation.test.ts.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

import { ACHIEVEMENTS_LIST } from "@/domain/achievements/achievements.types"

function read(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), "utf-8")
}

const ACTION = "src/application/achievements/achievements.action.ts"
const MIGRATION =
  "supabase/migrations/20261222_fase2_conquistas_desbloqueios_permanentes.sql"

describe("Fase 2 — falha de fonte é indisponível, nunca zero", () => {
  const src = read(ACTION)

  it("toda fonte é conferida antes de montar os fatos", () => {
    for (const source of [
      "history",
      "attempts",
      "reviews",
      "simulados",
      "plans",
      "profile",
      "editalCoverage",
      "planItems",
    ]) {
      assert.match(src, new RegExp(`unavailableSources\\.push\\("${source}"\\)|unavailableResult\\(\\["${source}"\\]\\)`), source)
    }
    assert.match(src, /if \(unavailableSources\.length > 0\) \{\s*return unavailableResult\(unavailableSources\)/)
  })

  it("indisponibilidade devolve data null + unavailableSources", () => {
    assert.match(src, /data: null,\s*\n\s*error: "Não foi possível carregar suas conquistas agora\./)
    assert.match(src, /unavailableSources: sources/)
    assert.match(src, /return \{ data: facts, error: null, unavailableSources: \[\] \}/)
  })

  it("erro de planItems não vira 0 dias planejados", () => {
    assert.match(src, /const \{ data: planItems, error: planItemsError \}/)
    assert.match(src, /if \(planItemsError \|\| planItems === null\)/)
  })
})

describe("Fase 2 — sequência fonte única + recorde", () => {
  const src = read(ACTION)

  it("usa uniqueDaysStudied + calculateStreaks das outras telas", () => {
    assert.match(src, /computeStudyTimeFromHistory\(historyRes\.data \?\? \[\], now\)\.uniqueDaysStudied/)
    assert.match(src, /const streaks = calculateStreaks\(studiedDays, todayKey\)/)
    assert.match(src, /facts\.streak = streaks\.currentStreak/)
    assert.match(src, /facts\.longestStreak = streaks\.longestStreak/)
  })

  it("não monta conjunto próprio de dias nem usa computeStreak", () => {
    assert.equal(src.includes("computeStreak"), false)
    assert.equal(/days\.set\(key/.test(src), false)
  })

  it("dia futuro não conta e tempo usa a definição única", () => {
    assert.match(src, /dayKey <= todayKey/)
    assert.match(src, /const minutes = sessionMinutes\(row\.duration_minutes\)/)
  })
})

describe("Fase 2 — permanência com degradação honesta", () => {
  const src = read(ACTION)

  it("lê achievement_unlocks e grava novos via RPC idempotente", () => {
    assert.match(src, /from\("achievement_unlocks"\)/)
    assert.match(src, /rpc\(\s*"record_achievement_unlocks"/)
    assert.match(src, /newlyUnlockedAchievementIds\(/)
    assert.match(src, /facts\.unlockedAchievementIds = mergeUnlockedAchievementIds\(/)
  })

  it("sem migração degrada para derivação atual, sem derrubar a tela", () => {
    assert.match(src, /let unlockPersistence: AchievementUnlockPersistence = "unavailable"/)
    assert.match(src, /isUnlockPersistenceMissing/)
    for (const code of ["PGRST205", "PGRST202", "42P01", "42883"]) {
      assert.ok(src.includes(`"${code}"`), code)
    }
    assert.match(src, /facts\.unlockPersistence = unlockPersistence/)
  })
})

describe("Fase 2 — migração dos desbloqueios permanentes", () => {
  const sql = read(MIGRATION)

  it("tabela com chave única user+achievement e RLS de leitura própria", () => {
    assert.match(sql, /create table if not exists public\.achievement_unlocks/)
    assert.match(sql, /primary key \(user_id, achievement_id\)/)
    assert.match(sql, /unlocked_at timestamptz not null default now\(\)/)
    assert.match(sql, /enable row level security/)
    assert.match(sql, /for select\s*\n\s*to authenticated\s*\n\s*using \(auth\.uid\(\) = user_id\)/)
    assert.match(sql, /revoke all on table public\.achievement_unlocks from anon, authenticated/)
    assert.match(sql, /grant select on table public\.achievement_unlocks to authenticated/)
    assert.equal(/grant (insert|update|delete)/.test(sql), false, "cliente não escreve direto")
  })

  it("escrita só via RPC security definer com auth.uid e on conflict do nothing", () => {
    assert.match(sql, /create or replace function public\.record_achievement_unlocks\(p_achievement_ids text\[\]\)/)
    assert.match(sql, /security definer/)
    assert.match(sql, /v_user_id uuid := auth\.uid\(\)/)
    assert.match(sql, /on conflict \(user_id, achievement_id\) do nothing/)
    assert.match(sql, /revoke all on function public\.record_achievement_unlocks\(text\[\]\) from public, anon/)
    assert.match(sql, /grant execute on function public\.record_achievement_unlocks\(text\[\]\) to authenticated/)
  })

  it("allowlist da RPC é exatamente o catálogo de conquistas", () => {
    const inSql = new Set([...sql.matchAll(/'([A-Z][A-Z0-9_]{2,})'/g)].map((match) => match[1]))
    for (const def of ACHIEVEMENTS_LIST) {
      assert.ok(inSql.has(def.id), `migração sem ${def.id}`)
    }
    const catalog = new Set(ACHIEVEMENTS_LIST.map((def) => def.id))
    const extra = [...inSql].filter((id) => id !== undefined && !catalog.has(id))
    assert.deepEqual(extra, [], "migração com id fora do catálogo")
  })
})
