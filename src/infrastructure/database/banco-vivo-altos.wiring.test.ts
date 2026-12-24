import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Banco vivo (24/12/2026) — trava textual da migration dos altos.
 * O SQL não executa na suíte (sem Postgres real); isto impede regressão
 * silenciosa nos revokes, tetos e policies escritos na migration.
 */

function read(...parts: string[]): string {
  return fs.readFileSync(path.join(process.cwd(), ...parts), "utf-8")
}

const sqlRaw = read("supabase", "migrations", "20261224_banco_vivo_altos.sql")
const sql = sqlRaw.replace(/--.*$/gm, "")

describe("Banco vivo — EXECUTE das funções", () => {
  it("revoga anon/PUBLIC das RPCs do app e mantém authenticated", () => {
    for (const sig of [
      "apply_review_answer(uuid, uuid, uuid, integer, text, timestamptz, jsonb, jsonb)",
      "get_user_role(uuid)",
      "normalize_text(text)",
      "activate_study_cycle(uuid)",
      "generate_study_plan_atomic(jsonb)",
    ]) {
      assert.ok(sql.includes(`'${sig}'`), `migração sem ${sig}`)
    }
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.%s FROM PUBLIC, anon/)
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.%s TO authenticated/)
  })

  it("funções de trigger sem EXECUTE para cliente", () => {
    for (const sig of [
      "enforce_catalog_quota()",
      "record_catalog_contribution()",
      "handle_new_user()",
      "handle_new_user_role()",
      "handle_study_cycle_updated()",
      "check_profiles_study_days_distinct()",
    ]) {
      assert.ok(sql.includes(`'${sig}'`), `migração sem ${sig}`)
    }
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.%s FROM PUBLIC, anon, authenticated/,
    )
  })
})

describe("Banco vivo — teto duro da IA e conquistas", () => {
  it("mentor_ai_take_call corta parâmetro em 10/30/60", () => {
    assert.match(sql, /least\(10, greatest\(1, coalesce\(p_max_per_hour, 4\)\)\)/)
    assert.match(sql, /least\(30, greatest\(1, coalesce\(p_max_per_day, 12\)\)\)/)
    assert.match(sql, /least\(60, greatest\(1, coalesce\(p_max_per_day_global, 60\)\)\)/)
    assert.doesNotMatch(sql, /least\(2000/)
    assert.match(sql, /v_user_id uuid := auth\.uid\(\)/)
  })

  it("conquistas: lote do catálogo, sem repetido e com trilha", () => {
    assert.match(sql, /cardinality\(p_achievement_ids\) > 70/)
    assert.match(sql, /count\(DISTINCT x\)/)
    assert.match(sql, /'ACHIEVEMENT_UNLOCK_RECORDED'/)
    assert.doesNotMatch(sql, /cardinality\(p_achievement_ids\) > 200/)
  })
})

describe("Banco vivo — audit_logs só pela RPC", () => {
  it("RPC deriva ator de auth.uid() e valida allowlist/lote/metadata", () => {
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.record_audit_logs\(p_entries jsonb\)/)
    assert.match(sql, /SECURITY DEFINER/)
    assert.match(sql, /v_actor uuid := auth\.uid\(\)/)
    assert.match(sql, /jsonb_array_length\(p_entries\) > 500/)
    assert.match(sql, /pg_column_size\(v_metadata\) > 8192/)
    for (const action of [
      "SUPPORT_SESSION_STARTED",
      "ROLE_CHANGED",
      "CATALOG_MODERATION_DELETE",
      "CATALOG_DISCIPLINE_CREATED",
      "CATALOG_SUBTOPIC_CREATED",
    ]) {
      assert.ok(sql.includes(`'${action}'`), `allowlist sem ${action}`)
    }
  })

  it("allowlist cobre todas as ações de suporte do inventário", () => {
    const inventory = read(
      "src",
      "application",
      "admin",
      "effective-user-mutation-audit.wiring.test.ts",
    )
    // Inventário guarda o sufixo; a action gravada é SUPPORT_<sufixo>.
    const suffixes = new Set(
      [...inventory.matchAll(/"([A-Z][A-Z_]{3,})"/g)].map((m) => m[1]),
    )
    assert.ok(suffixes.size >= 40, "inventário de suporte não encontrado")
    for (const suffix of suffixes) {
      assert.ok(
        sql.includes(`'SUPPORT_${suffix}'`),
        `allowlist sem SUPPORT_${suffix}`,
      )
    }
  })

  it("INSERT direto fechado e código sem insert em audit_logs", () => {
    assert.match(
      sql,
      /REVOKE INSERT, UPDATE, DELETE ON public\.audit_logs\s+FROM PUBLIC, anon, authenticated/,
    )
    for (const file of [
      ["src", "application", "admin", "admin-audit.ts"],
      ["src", "application", "admin", "admin.actions.ts"],
      ["src", "application", "admin", "catalog-moderation.actions.ts"],
      ["src", "application", "topic-catalog", "catalog-quota.service.ts"],
    ]) {
      const code = read(...file)
      assert.doesNotMatch(
        code,
        /from\("audit_logs"\)\.insert/,
        `${file.join("/")} ainda insere direto em audit_logs`,
      )
      assert.match(code, /recordAuditLog/, `${file.join("/")} sem helper da RPC`)
    }
    const helper = read("src", "application", "audit", "record-audit-logs.ts")
    assert.match(helper, /rpc\("record_audit_logs"/)
    assert.doesNotMatch(helper, /^"use server"/m)
  })
})

describe("Banco vivo — exams, questions, subtopics, bucket e profiles", () => {
  it("exams com autoria; questions só equipe; subtopics autoria+cota", () => {
    assert.match(sql, /ALTER TABLE public\.exams\s+ADD COLUMN IF NOT EXISTS created_by/)
    assert.match(sql, /ALTER COLUMN created_by SET DEFAULT auth\.uid\(\)/)
    assert.match(sql, /CREATE POLICY "Exams: criar com autoria"/)
    assert.match(sql, /CREATE POLICY "Questions: criar so equipe"/)
    assert.match(sql, /CREATE POLICY "Subtopics: criar com autoria"/)
    assert.match(sql, /enforce_catalog_quota\('subtopic', '2500'\)/)
  })

  it("bucket avatars com teto e MIME do servidor", () => {
    assert.match(sql, /UPDATE storage\.buckets/)
    assert.match(sql, /file_size_limit = 524288/)
    assert.match(sql, /ARRAY\['image\/jpeg', 'image\/png', 'image\/webp'\]/)
  })

  it("profiles guarda campos privilegiados sem barrar edição legítima", () => {
    assert.match(sql, /CREATE TRIGGER trg_profiles_guard_privileged/)
    assert.match(sql, /BEFORE UPDATE ON public\.profiles/)
    assert.match(sql, /profiles\.email nao pode ser alterado direto/)
    assert.match(sql, /onboarding_completed nao pode regredir/)
    assert.doesNotMatch(sql, /weekly_study_hours|work_scale/)
  })

  it("anon sem escrita e sem TRUNCATE via API; nada de DROP TABLE", () => {
    assert.match(sql, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER/)
    assert.doesNotMatch(sql, /DROP TABLE|TRUNCATE TABLE/i)
  })
})
