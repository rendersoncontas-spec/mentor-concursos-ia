import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  CATALOG_QUOTA_LIMITS,
  decideCatalogDeletion,
  decideCatalogQuota,
  isCatalogModerator,
  validateCatalogName,
} from "@/domain/topic-catalog/catalog-quota"
import {
  CatalogQuotaError,
  CatalogQuotaTracker,
  reserveCatalogCreation,
} from "@/application/topic-catalog/catalog-quota.service"

// A3 (item 7) — catálogo global com cota e moderação. Comportamental no
// domínio/serviço (fake do livro audit_logs) + fiação das actions/UI/
// migration. Não prova RLS real; a migration é conferida como texto.

function fakeAuditSupabase(input: {
  usedToday: number
  usedTotal: number
  countError?: boolean
  insertError?: boolean
}) {
  const inserts: unknown[] = []
  const supabase = {
    from: (table: string) => {
      assert.equal(table, "audit_logs")
      return {
        select: () => {
          let hasWindow = false
          const builder = {
            eq: () => builder,
            gte: () => {
              hasWindow = true
              return builder
            },
            then: (resolve: (value: unknown) => void) =>
              resolve(
                input.countError
                  ? { count: null, error: { message: "livro indisponível" } }
                  : { count: hasWindow ? input.usedToday : input.usedTotal, error: null },
              ),
          }
          return builder
        },
      }
    },
    // Banco vivo: reserva grava pela RPC record_audit_logs.
    rpc: async (name: string, args: { p_entries: unknown[] }) => {
      assert.equal(name, "record_audit_logs")
      if (!input.insertError) inserts.push(...args.p_entries)
      return input.insertError ? { error: { message: "insert falhou" } } : { error: null }
    },
  }
  return { supabase: supabase as never, inserts }
}

describe("A3 catálogo — cota recusada antes de escrever", () => {
  it("cota diária estourada recusa e não grava reserva", async () => {
    const { supabase, inserts } = fakeAuditSupabase({
      usedToday: CATALOG_QUOTA_LIMITS.discipline.perDay,
      usedTotal: CATALOG_QUOTA_LIMITS.discipline.perDay,
    })
    const res = await reserveCatalogCreation(supabase, {
      actorId: "user-1",
      kind: "discipline",
      name: "Disciplina Spam",
      source: "manual",
    })
    assert.equal(res.allowed, false)
    assert.match(res.error ?? "", /Limite diário/)
    assert.equal(inserts.length, 0, "recusa não pode gravar nada")
  })

  it("teto total de disciplinas recusa mesmo com dia livre", () => {
    const decision = decideCatalogQuota({
      kind: "discipline",
      usedToday: 0,
      usedTotal: CATALOG_QUOTA_LIMITS.discipline.total ?? 0,
    })
    assert.equal(decision.allowed, false)
    assert.match(decision.error ?? "", /Limite total/)
  })

  it("livro indisponível é fail-closed para usuário comum", async () => {
    const { supabase, inserts } = fakeAuditSupabase({ usedToday: 0, usedTotal: 0, countError: true })
    const res = await reserveCatalogCreation(supabase, {
      actorId: "user-1",
      kind: "topic",
      name: "Tópico",
      source: "custom-topic",
    })
    assert.equal(res.allowed, false)
    assert.equal(inserts.length, 0)
  })

  it("import: tracker barra a linha que estoura e conta o parcial", async () => {
    const { supabase, inserts } = fakeAuditSupabase({
      usedToday: CATALOG_QUOTA_LIMITS.topic.perDay - 1,
      usedTotal: 0,
    })
    const tracker = await CatalogQuotaTracker.load(supabase, "user-1", false)
    assert.ok(tracker)
    tracker.beforeCreate("topic", "Último tópico do dia")
    assert.throws(
      () => tracker.beforeCreate("topic", "Um a mais"),
      (err: unknown) => err instanceof CatalogQuotaError,
    )
    await tracker.flush()
    assert.equal(inserts.length, 1, "só a reserva do parcial é gravada")
  })
})

describe("A3 catálogo — conteúdo inválido recusado", () => {
  it("vazio, só pontuação e acima do tamanho não passam", () => {
    assert.equal(validateCatalogName("discipline", "   ").ok, false)
    assert.equal(validateCatalogName("discipline", "!!!").ok, false)
    assert.equal(validateCatalogName("topic", "x".repeat(321)).ok, false)
    assert.equal(validateCatalogName("discipline", "x".repeat(121)).ok, false)
    assert.equal(validateCatalogName("topic", 42).ok, false)
  })

  it("nome legítimo passa normalizado", () => {
    const res = validateCatalogName("discipline", "  Direito   Penal ")
    assert.deepEqual(res, { ok: true, name: "Direito Penal" })
  })
})

describe("A3 catálogo — uso legítimo dentro da cota passa", () => {
  it("reserva dentro da cota grava autoria e libera", async () => {
    const { supabase, inserts } = fakeAuditSupabase({ usedToday: 2, usedTotal: 5 })
    const res = await reserveCatalogCreation(supabase, {
      actorId: "user-1",
      kind: "discipline",
      name: "Direito Penal",
      source: "manual",
    })
    assert.equal(res.allowed, true)
    assert.equal(inserts.length, 1)
    const row = inserts[0] as { target_user_id: string; action: string }
    assert.equal(row.target_user_id, "user-1")
    assert.equal(row.action, "CATALOG_DISCIPLINE_CREATED")
  })

  it("moderador/admin isento da cota, mas com autoria registrada", async () => {
    const { supabase, inserts } = fakeAuditSupabase({ usedToday: 9999, usedTotal: 9999 })
    const res = await reserveCatalogCreation(supabase, {
      actorId: "admin-1",
      kind: "topic",
      name: "Tópico da equipe",
      source: "edital-import",
      exempt: true,
    })
    assert.equal(res.allowed, true)
    assert.equal(inserts.length, 1)
  })

  it("edital grande cabe: 20 disciplinas, 500 tópicos, 1500 subtópicos/dia", () => {
    assert.equal(
      decideCatalogQuota({ kind: "discipline", usedToday: 19, usedTotal: 19 }).allowed,
      true,
    )
    assert.equal(decideCatalogQuota({ kind: "topic", usedToday: 499, usedTotal: 499 }).allowed, true)
    assert.equal(
      decideCatalogQuota({ kind: "subtopic", usedToday: 1499, usedTotal: 1499 }).allowed,
      true,
    )
  })
})

describe("A3 catálogo — moderação só da equipe, sem apagar dado de aluno", () => {
  it("não-admin não modera; moderator/admin moderam", () => {
    assert.equal(isCatalogModerator("user"), false)
    assert.equal(isCatalogModerator(null), false)
    assert.equal(isCatalogModerator("moderator"), true)
    assert.equal(isCatalogModerator("admin"), true)
  })

  it("linha em uso é recusada; spam sem uso sai; vínculo só do autor sai junto", () => {
    assert.equal(decideCatalogDeletion({ kind: "discipline", childTopics: 1 }).allowed, false)
    assert.equal(decideCatalogDeletion({ kind: "discipline", studySessions: 1 }).allowed, false)
    assert.equal(decideCatalogDeletion({ kind: "discipline", linksByOthers: 1 }).allowed, false)
    assert.equal(decideCatalogDeletion({ kind: "topic", childSubtopics: 1 }).allowed, false)
    assert.equal(decideCatalogDeletion({ kind: "topic", isCustomTopic: true }).allowed, false)
    const spam = decideCatalogDeletion({ kind: "discipline", linksByAuthor: 1 })
    assert.equal(spam.allowed, true)
    assert.equal(spam.removeAuthorLinksFirst, true)
    assert.equal(decideCatalogDeletion({ kind: "subtopic" }).allowed, true)
  })

  it("fiação: actions conferem cota antes do insert e moderação exige equipe fora de suporte", () => {
    const disciplineActions = readFileSync(
      "src/application/disciplines/discipline-actions.ts",
      "utf8",
    )
    const reserveAt = disciplineActions.indexOf("reserveCatalogCreation(supabase")
    const insertAt = disciplineActions.indexOf("insertGlobalDiscipline(supabase, displayName, operator.id)")
    assert.ok(reserveAt > 0 && insertAt > reserveAt, "cota antes da escrita global")

    const topicActions = readFileSync("src/application/topic-catalog/topic-catalog.actions.ts", "utf8")
    assert.ok(
      topicActions.indexOf("reserveCatalogCreation(supabase") <
        topicActions.indexOf('.from("topics")\n      .insert('),
      "cota do tópico antes do insert",
    )
    assert.match(topicActions, /validateCatalogName\("topic", name\)/)

    const persist = readFileSync("src/features/edital-importer/lib/persist.ts", "utf8")
    assert.match(persist, /beforeCatalogCreate\(ctx, "discipline"/)
    assert.match(persist, /beforeCatalogCreate\(ctx, "topic"/)
    assert.match(persist, /beforeCatalogCreate\(ctx, "subtopic"/)

    const moderation = readFileSync("src/application/admin/catalog-moderation.actions.ts", "utf8")
    assert.match(moderation, /requireModeratorOrAdmin\(supabase, operator\.id\)/)
    assert.match(moderation, /isSupportMode/)
    assert.match(moderation, /CATALOG_MODERATION_DELETE/)
    assert.ok(
      moderation.indexOf("CATALOG_MODERATION_DELETE") < moderation.indexOf(".delete()"),
      "auditoria antes do delete",
    )

    const dashboard = readFileSync("src/features/admin/components/admin-dashboard-view.tsx", "utf8")
    assert.match(dashboard, /<CatalogModeration \/>/)
  })

  it("migration A3: autoria, livro, trigger de cota e DELETE só da equipe", () => {
    const mig = readFileSync(
      "supabase/migrations/20261222_a3_catalog_quota_moderation.sql",
      "utf8",
    )
    assert.match(mig, /ADD COLUMN IF NOT EXISTS created_by/)
    assert.match(mig, /CREATE TABLE IF NOT EXISTS public\.catalog_contributions/)
    assert.match(mig, /catalog_quota_exceeded/)
    assert.match(mig, /pg_advisory_xact_lock/)
    assert.match(mig, /FOR DELETE/)
    assert.match(mig, /get_user_role\(auth\.uid\(\)\) IN \('admin', 'moderator'\)/)
    assert.doesNotMatch(mig, /DROP TABLE|DELETE FROM|TRUNCATE/i)
  })
})
