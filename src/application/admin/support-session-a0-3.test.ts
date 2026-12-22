import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { auditSupportAction } from "./admin-audit.ts"
import {
  endOwnActiveSupportSessions,
  getActiveSupportSession,
} from "./auth-guard.ts"

/**
 * A0 item 3 — modo suporte: token do cookie obrigatório, auditoria
 * bloqueante e encerramento no banco mesmo sem cookie.
 *
 * Comportamental com um fake do Supabase que aplica os filtros eq() sobre
 * linhas em memória (o mesmo contrato que o PostgREST aplica), mais
 * wiring onde a action exige next/headers (cookies) e não roda aqui.
 */

interface SupportRow {
  id: string
  moderator_id: string
  target_user_id: string
  session_token: string
  started_at: string
  expires_at: string
  status: string
  ended_at?: string
}

const FUTURE = new Date(Date.now() + 25 * 60 * 1000).toISOString()
const PAST = new Date(Date.now() - 60 * 1000).toISOString()
const NOW = new Date().toISOString()

function row(overrides: Partial<SupportRow> = {}): SupportRow {
  return {
    id: "sess-1",
    moderator_id: "mod-1",
    target_user_id: "target-1",
    session_token: "token-valido",
    started_at: NOW,
    expires_at: FUTURE,
    status: "ACTIVE",
    ...overrides,
  }
}

interface FakeResult {
  data: unknown
  error: { message: string } | null
}

interface FakeBuilder {
  select: (columns?: string) => FakeBuilder | Promise<FakeResult>
  eq: (column: string, value: unknown) => FakeBuilder
  order: () => FakeBuilder
  limit: () => FakeBuilder
  maybeSingle: () => Promise<FakeResult>
  update: (payload: Record<string, unknown>) => FakeBuilder
  then: (
    onFulfilled: (value: FakeResult) => unknown,
  ) => Promise<unknown>
}

function fakeDb(rows: SupportRow[], options: { failUpdate?: boolean } = {}) {
  const fromCalls: string[] = []

  function from(table: string): FakeBuilder {
    fromCalls.push(table)
    const filters: Record<string, unknown> = {}
    let updatePayload: Record<string, unknown> | null = null
    let applied = false

    const matching = () =>
      rows.filter((r) =>
        Object.entries(filters).every(
          ([column, value]) =>
            (r as unknown as Record<string, unknown>)[column] === value,
        ),
      )

    const applyUpdate = (): FakeResult => {
      if (options.failUpdate) {
        return { data: null, error: { message: "db fora" } }
      }
      const matched = matching()
      if (!applied && updatePayload) {
        for (const r of matched) Object.assign(r, updatePayload)
        applied = true
      }
      return {
        data: matched.map((r) => ({ id: r.id, target_user_id: r.target_user_id })),
        error: null,
      }
    }

    const builder: FakeBuilder = {
      select: () => (updatePayload ? Promise.resolve(applyUpdate()) : builder),
      eq: (column, value) => {
        filters[column] = value
        return builder
      },
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        if (table === "profiles") {
          return {
            data: { name: "Alvo", full_name: null, email: "alvo@exemplo.com" },
            error: null,
          }
        }
        return { data: matching()[0] ?? null, error: null }
      },
      update: (payload) => {
        updatePayload = payload
        return builder
      },
      then: (onFulfilled) =>
        Promise.resolve(
          updatePayload
            ? applyUpdate()
            : {
                data: matching().map((r) => ({ id: r.id, target_user_id: r.target_user_id })),
                error: null,
              },
        ).then(onFulfilled),
    }
    return builder
  }

  return { from, fromCalls, rows }
}

describe("A0-3 token obrigatório para usar a sessão de suporte", () => {
  it("sem token (ausente/vazio/espaços) é recusado mesmo com sessão ACTIVE do operador", async () => {
    for (const token of [undefined, null, "", "   "]) {
      const db = fakeDb([row()])
      const session = await getActiveSupportSession(db as never, "mod-1", token)
      assert.equal(session, null)
      // Nem consulta o banco: não existe fallback para a ACTIVE mais recente.
      assert.deepEqual(db.fromCalls, [])
      assert.equal(db.rows[0]?.status, "ACTIVE")
    }
  })

  it("token inválido é recusado", async () => {
    const db = fakeDb([row()])
    const session = await getActiveSupportSession(db as never, "mod-1", "token-errado")
    assert.equal(session, null)
  })

  it("token válido de outro operador é recusado", async () => {
    const db = fakeDb([row()])
    const session = await getActiveSupportSession(db as never, "mod-2", "token-valido")
    assert.equal(session, null)
  })

  it("token de sessão encerrada/revogada (ENDED) é recusado", async () => {
    const db = fakeDb([row({ status: "ENDED" })])
    const session = await getActiveSupportSession(db as never, "mod-1", "token-valido")
    assert.equal(session, null)
  })

  it("token de sessão expirada é recusado e a sessão vira EXPIRED no banco", async () => {
    const db = fakeDb([row({ expires_at: PAST })])
    const session = await getActiveSupportSession(db as never, "mod-1", "token-valido")
    assert.equal(session, null)
    assert.equal(db.rows[0]?.status, "EXPIRED")
  })

  it("fluxo legítimo: token válido, do próprio operador, ACTIVE e vigente é aceito", async () => {
    const db = fakeDb([row()])
    const session = await getActiveSupportSession(db as never, "mod-1", "token-valido")
    assert.equal(session?.id, "sess-1")
    assert.equal(session?.targetUserId, "target-1")
    assert.equal(session?.moderatorId, "mod-1")
  })
})

describe("A0-3 auditoria bloqueante (sem trilha, sem suporte)", () => {
  it("erro retornado pelo Supabase no insert de audit_logs bloqueia", async () => {
    const fake = {
      from: (_table: string) => ({
        insert: async () => ({ data: null, error: { message: "rls negou" } }),
      }),
    } as never
    await assert.rejects(
      auditSupportAction(fake, {
        supportSessionId: "sess-1",
        moderatorId: "mod-1",
        targetUserId: "target-1",
        action: "DELETE_CYCLE",
        resource: "cycle-1",
        result: "success",
      }),
      /auditoria da sessão de suporte/,
    )
  })

  it("wiring: getEffectiveUserId aguarda a auditoria antes de devolver o id do alvo", () => {
    const authGuard = readFileSync("src/application/admin/auth-guard.ts", "utf8")
    const start = authGuard.indexOf("export async function getEffectiveUserId")
    const body = authGuard.slice(start, authGuard.indexOf("export async function getUserRole", start))
    const auditIdx = body.indexOf("await auditSupportAction")
    const returnIdx = body.indexOf("return effectiveUser.id")
    assert.ok(auditIdx > 0 && returnIdx > auditIdx)
    assert.doesNotMatch(body, /catch/)
  })

  it("wiring: iniciar só entrega o cookie depois da auditoria e faz rollback se ela falhar", () => {
    const actions = readFileSync("src/application/admin/admin.actions.ts", "utf8")
    const start = actions.indexOf("export async function startSupportSessionAction")
    const body = actions.slice(start, actions.indexOf("export async function endSupportSessionAction", start))
    const auditIdx = body.indexOf('action: "SUPPORT_SESSION_STARTED"')
    const rollbackIdx = body.indexOf("start_support_audit_rollback")
    const cookieIdx = body.indexOf("cookieStore.set(SUPPORT_SESSION_COOKIE_NAME, sessionToken")
    assert.ok(auditIdx > 0 && rollbackIdx > auditIdx && cookieIdx > rollbackIdx)
    assert.match(body, /\.eq\("session_token", sessionToken\)/)
  })
})

describe("A0-3 encerrar sem cookie encerra no banco", () => {
  it("encerra as ACTIVE do próprio operador sem receber token e não toca nas de outro", async () => {
    const db = fakeDb([
      row({ id: "sess-1" }),
      row({ id: "sess-2", session_token: "outro-token" }),
      row({ id: "sess-3", moderator_id: "mod-2", session_token: "token-alheio" }),
      row({ id: "sess-4", status: "ENDED", session_token: "token-antigo" }),
    ])
    const ended = await endOwnActiveSupportSessions(db as never, "mod-1")
    assert.deepEqual(ended, [
      { id: "sess-1", targetUserId: "target-1" },
      { id: "sess-2", targetUserId: "target-1" },
    ])
    assert.equal(db.rows[0]?.status, "ENDED")
    assert.equal(db.rows[1]?.status, "ENDED")
    assert.equal(db.rows[2]?.status, "ACTIVE")
    assert.equal(db.rows[3]?.status, "ENDED")
    // Idempotente: encerrar de novo (ainda sem cookie) não quebra.
    assert.deepEqual(await endOwnActiveSupportSessions(db as never, "mod-1"), [])
  })

  it("erro no banco ao encerrar propaga (sem sucesso falso)", async () => {
    const db = fakeDb([row()], { failUpdate: true })
    await assert.rejects(
      endOwnActiveSupportSessions(db as never, "mod-1"),
      /encerrar a sessão de suporte no banco/,
    )
  })

  it("wiring: endSupportSessionAction não condiciona o encerramento ao cookie", () => {
    const actions = readFileSync("src/application/admin/admin.actions.ts", "utf8")
    const start = actions.indexOf("export async function endSupportSessionAction")
    const body = actions.slice(start, actions.indexOf("export async function updateUserRoleAdminAction", start))
    assert.doesNotMatch(body, /if \(sessionToken\)/)
    assert.match(body, /endOwnActiveSupportSessions\(supabase, operator\.id\)/)
    const endIdx = body.indexOf("endOwnActiveSupportSessions")
    const clearCookieIdx = body.indexOf('cookieStore.set(SUPPORT_SESSION_COOKIE_NAME, ""')
    assert.ok(endIdx > 0 && clearCookieIdx > endIdx)
  })
})
