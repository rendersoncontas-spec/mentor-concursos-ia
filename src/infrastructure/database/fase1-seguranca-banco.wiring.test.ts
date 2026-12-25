import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Fase 1 seguranca (25/12/2026) — Parte A: trava textual da migration
 * de banco. O SQL nao executa na suite (sem Postgres real); isto impede
 * regressao silenciosa nas travas e trava o acoplamento com o app
 * (hierarquia, 30 min, token 64 hex, formas dos 4 escritores de
 * auditoria). Se o app mudar uma dessas formas, este teste quebra de
 * proposito: migration nova acompanha.
 */

function read(...parts: string[]): string {
  return fs.readFileSync(path.join(process.cwd(), ...parts), "utf-8")
}

const sqlRaw = read(
  "supabase",
  "migrations",
  "20261225_fase1_seguranca_banco.sql",
)
const sql = sqlRaw.replace(/--.*$/gm, "")

describe("Fase1 banco — suporte: hierarquia, teto, token, imutabilidade", () => {
  it("matriz do banco e a mesma de canOperatorAccessTarget", () => {
    assert.match(
      sql,
      /p_operator_role = 'moderator' AND p_target_role = 'user'/,
    )
    assert.match(
      sql,
      /p_operator_role = 'admin'\s+AND p_target_role IN \('user', 'moderator'\)/,
    )
    const guard = read("src", "application", "admin", "auth-guard.ts")
    assert.match(guard, /operatorRole === "moderator"\) \{\s+return targetRole === "user"/)
    assert.match(
      guard,
      /operatorRole === "admin"\) \{\s+return targetRole === "user" \|\| targetRole === "moderator"/,
    )
    // admin -> admin negado nos dois lados (sem clausula que libere).
    assert.doesNotMatch(sql, /p_target_role IN \('user', 'moderator', 'admin'\)/)
  })

  it("trigger BEFORE INSERT/UPDATE/DELETE valida dono, hierarquia e status", () => {
    assert.match(sql, /CREATE TRIGGER trg_support_sessions_guard/)
    assert.match(sql, /BEFORE INSERT OR UPDATE OR DELETE ON public\.support_sessions/)
    assert.match(sql, /NEW\.moderator_id IS DISTINCT FROM v_actor/)
    assert.match(
      sql,
      /fase1_can_support\(\s+public\.fase1_role_of\(v_actor\),\s+public\.fase1_role_of\(NEW\.target_user_id\)/,
    )
    assert.match(sql, /NEW\.status IS DISTINCT FROM 'ACTIVE'/)
    assert.match(sql, /support_sessions nao pode ser apagada pela API/)
  })

  it("token 64 hex e teto de expiracao acoplados ao app (30 min)", () => {
    assert.match(sql, /NEW\.session_token !~ '\^\[0-9a-f\]\{64\}\$'/)
    assert.match(sql, /NEW\.expires_at > v_now \+ interval '31 minutes'/)
    const guard = read("src", "application", "admin", "auth-guard.ts")
    assert.match(guard, /SUPPORT_SESSION_MAX_AGE_SECONDS = 30 \* 60/)
    const actions = read("src", "application", "admin", "admin.actions.ts")
    assert.match(actions, /crypto\.randomBytes\(32\)\.toString\("hex"\)/)
  })

  it("update so encerra/expira a propria sessao, campos imutaveis", () => {
    assert.match(sql, /OLD\.moderator_id IS DISTINCT FROM v_actor/)
    assert.match(sql, /OLD\.status IS DISTINCT FROM 'ACTIVE'/)
    for (const field of [
      "target_user_id",
      "session_token",
      "started_at",
      "expires_at",
      "created_at",
    ]) {
      assert.ok(
        sql.includes(`NEW.${field} IS DISTINCT FROM OLD.${field}`),
        `imutabilidade sem ${field}`,
      )
    }
    assert.match(sql, /NEW\.status NOT IN \('ENDED', 'EXPIRED'\)/)
  })

  it("trilha de inicio/fim pelo trigger e policies estreitas", () => {
    assert.match(sql, /CREATE TRIGGER trg_support_sessions_audit/)
    assert.match(sql, /AFTER INSERT OR UPDATE ON public\.support_sessions/)
    assert.match(sql, /'SUPPORT_SESSION_STARTED',\s+jsonb_build_object\(\s+'sessionId', NEW\.id/)
    assert.match(sql, /'SUPPORT_SESSION_ENDED',\s+jsonb_build_object\(\s+'sessionId', NEW\.id/)
    assert.match(sql, /CREATE POLICY "Suporte: ler as proprias sessoes"/)
    assert.match(sql, /CREATE POLICY "Suporte: criar a propria sessao"/)
    assert.match(sql, /CREATE POLICY "Suporte: encerrar as proprias sessoes"/)
    assert.match(
      sql,
      /REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER\s+ON public\.support_sessions FROM authenticated/,
    )
    assert.doesNotMatch(sql, /GRANT[^;]*DELETE[^;]*support_sessions/)
  })

  it("uso recheca papel atual: has_active_support confere hierarquia", () => {
    assert.match(
      sql,
      /fase1_has_active_support[\s\S]*?fase1_can_support\(\s+public\.fase1_role_of\(p_moderator_id\),\s+public\.fase1_role_of\(p_target_user_id\)/,
    )
    assert.match(sql, /s\.status = 'ACTIVE'\s+AND s\.expires_at > now\(\)/)
  })
})

describe("Fase1 banco — leitura da equipe no minimo", () => {
  it("varredura so derruba SELECT permissivo de papel de equipe", () => {
    assert.match(sql, /cmd = 'SELECT'\s+AND permissive = 'PERMISSIVE'/)
    assert.match(sql, /qual ~\* 'get_user_role'/)
    assert.match(sql, /qual ~\* 'user_roles' AND qual ~\* '\(admin\|moderator\)'/)
    // Nunca varre escrita nem ALL nessas tabelas.
    assert.doesNotMatch(sql, /cmd IN \('INSERT', 'UPDATE', 'DELETE', 'ALL'\)/)
  })

  it("derruba os nomes conhecidos de fix-admin-rls-and-whitelist", () => {
    for (const name of [
      "Usuários podem ver seu próprio perfil ou moderador/admin vê todos",
      "Admin/Moderador pode ver histórico para diagnóstico",
      "Admin/Moderador pode ver tentativas para diagnóstico",
      "Admin/Moderador pode ver planos para diagnóstico",
    ]) {
      assert.ok(sql.includes(`DROP POLICY IF EXISTS "${name}"`), name)
    }
  })

  it("profiles: dono, admin, moderator sem ver admin, suporte ativo", () => {
    assert.match(sql, /CREATE POLICY "Profiles: dono, equipe ou suporte ativo"/)
    assert.match(sql, /auth\.uid\(\) = id/)
    assert.match(
      sql,
      /fase1_role_of\(auth\.uid\(\)\) = 'moderator'\s+AND public\.fase1_role_of\(id\) IS DISTINCT FROM 'admin'/,
    )
    assert.match(sql, /fase1_has_active_support\(auth\.uid\(\), id\)/)
  })

  it("historico/tentativas/planos: dono, admin ou suporte ativo (sem moderator solto)", () => {
    for (const [policy, table] of [
      ["Historico: dono, admin ou suporte ativo", "study_history"],
      ["Tentativas: dono, admin ou suporte ativo", "question_attempts"],
      ["Planos: dono, admin ou suporte ativo", "study_plans"],
    ] as const) {
      const start = sql.indexOf(`CREATE POLICY "${policy}"`)
      assert.ok(start >= 0, policy)
      const block = sql.slice(start, sql.indexOf(";", start))
      assert.ok(block.includes(`ON public.${table}`), table)
      assert.match(block, /auth\.uid\(\) = user_id/)
      assert.match(block, /fase1_role_of\(auth\.uid\(\)\) = 'admin'/)
      assert.match(block, /fase1_has_active_support\(auth\.uid\(\), user_id\)/)
      assert.doesNotMatch(block, /'moderator'/)
    }
  })
})

describe("Fase1 banco — record_audit_logs por categoria", () => {
  it("allowlist identica a da migration de 24/12", () => {
    const previous = read(
      "supabase",
      "migrations",
      "20261224_banco_vivo_altos.sql",
    ).replace(/--.*$/gm, "")
    const actionsOf = (text: string) =>
      new Set(
        [...text.matchAll(/'((?:SUPPORT|CATALOG|ROLE)_[A-Z_]+)'/g)].map(
          (m) => m[1],
        ),
      )
    const before = actionsOf(previous)
    const now = actionsOf(sql)
    assert.ok(before.size >= 50, "allowlist anterior nao encontrada")
    for (const action of before) {
      assert.ok(now.has(action), `allowlist perdeu ${action}`)
    }
  })

  it("ROLE_CHANGED so admin; moderacao e sessao de suporte so equipe", () => {
    assert.match(sql, /v_action = 'ROLE_CHANGED'[\s\S]*?v_actor_role <> 'admin'/)
    assert.match(
      sql,
      /v_action = 'CATALOG_MODERATION_DELETE'[\s\S]*?IF NOT v_is_team/,
    )
    assert.match(
      sql,
      /v_action = 'SUPPORT_SESSION_STARTED'[\s\S]*?IF NOT v_is_team/,
    )
    assert.match(
      sql,
      /v_action = 'SUPPORT_SESSION_ENDED'[\s\S]*?IF NOT v_is_team/,
    )
  })

  it("inicio/fim conferem sessao real e deduplicam a trilha do trigger", () => {
    assert.match(sql, /s\.status = 'ACTIVE'\s+AND s\.expires_at > now\(\)\s+ORDER BY s\.started_at DESC/)
    assert.match(sql, /s\.status IN \('ENDED', 'EXPIRED'\)\s+AND s\.ended_at >= now\(\) - interval '24 hours'/)
    assert.match(
      sql,
      /a\.metadata ->> 'sessionId' = v_active_session_id::text/,
    )
    assert.match(sql, /a\.metadata ->> 'sessionId' = v_session_id/)
  })

  it("mutacao SUPPORT_* exige sessao ativa valida amarrada ao supportSessionId", () => {
    assert.match(sql, /ELSIF v_action LIKE 'SUPPORT\\_%'/)
    assert.match(sql, /v_session_id := v_metadata ->> 'supportSessionId'/)
    assert.match(
      sql,
      /fase1_has_active_support\(\s+v_actor, v_target_id, v_session_id::uuid\)/,
    )
    const audit = read("src", "application", "admin", "admin-audit.ts")
    assert.match(audit, /supportSessionId: params\.supportSessionId/)
    assert.match(audit, /action: `SUPPORT_\$\{params\.action\}`/)
  })

  it("reserva do catalogo: autor ou equipe, kind/name/source coerentes", () => {
    assert.match(sql, /v_target_id <> v_actor AND NOT v_is_team/)
    assert.match(sql, /WHEN 'CATALOG_DISCIPLINE_CREATED' THEN 'discipline'/)
    assert.match(sql, /WHEN 'CATALOG_TOPIC_CREATED' THEN 'topic'/)
    assert.match(sql, /char_length\(v_metadata ->> 'name'\) > 320/)
    assert.match(
      sql,
      /coalesce\(v_metadata ->> 'source', ''\) NOT IN\s+\('manual', 'custom-topic', 'edital-import'\)/,
    )
    const quota = read(
      "src",
      "application",
      "topic-catalog",
      "catalog-quota.service.ts",
    )
    assert.match(quota, /targetUserId: input\.effectiveUserId \?\? input\.actorId/)
    assert.match(
      quota,
      /type CatalogCreationSource = "manual" \| "custom-topic" \| "edital-import"/,
    )
  })

  it("teto por ator/hora sem quebrar lote 500 nem import legitimo", () => {
    assert.match(sql, /jsonb_array_length\(p_entries\) > 500/)
    assert.match(
      sql,
      /v_recent_count \+ jsonb_array_length\(p_entries\) > 3500/,
    )
    assert.match(sql, /pg_advisory_xact_lock\(\s+hashtextextended\('record_audit_logs:'/)
    assert.match(sql, /created_at >= now\(\) - interval '1 hour'/)
  })

  it("RPC continua SECURITY DEFINER, ator de auth.uid(), sem EXECUTE anon", () => {
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.record_audit_logs\(p_entries jsonb\)/,
    )
    assert.match(sql, /v_actor uuid := auth\.uid\(\)/)
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.record_audit_logs\(jsonb\) FROM PUBLIC, anon/,
    )
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.record_audit_logs\(jsonb\) TO authenticated/,
    )
    assert.doesNotMatch(sql, /DROP TABLE|TRUNCATE TABLE/i)
  })
})
