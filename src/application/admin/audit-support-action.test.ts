import { describe, it } from "node:test"
import assert from "node:assert/strict"

import { auditSupportAction } from "./admin-audit"

/**
 * Fase G2.6.1 — correção de segurança (achado ALTO da auditoria
 * "Auditoria de Segurança — RLS / Supabase / Dependências — 2026-10-01"):
 * a trilha de auditoria do modo suporte existia como mecanismo
 * (auditSupportAction) mas tinha um único ponto de chamada em todo o app
 * (deleteCycleAction), porque cada Server Action precisava reimplementar
 * manualmente a leitura de cookie/sessão de suporte antes de chamá-la.
 *
 * Este teste verifica o comportamento real (não apenas o texto do arquivo)
 * do mecanismo de auditoria em si: o shape do registro gravado em
 * audit_logs e, desde a A0 item 3, a garantia de que uma falha na
 * auditoria PROPAGA e bloqueia a ação principal (sem trilha, sem
 * suporte). A nova forma de chamar isso automaticamente — via
 * getEffectiveUserId(supabase, auditContext) — é coberta por
 * effective-user-mutation-audit.wiring.test.ts (verificação estática de que
 * cada mutação relevante passa o contexto certo).
 */

interface FakeSupabase {
  rpc(
    name: string,
    args: { p_entries: unknown[] },
  ): Promise<{ error: null }>
  inserts: { table: string; payload: unknown }[]
}

// Banco vivo: escrita só pela RPC record_audit_logs (ator = auth.uid()
// no banco); o fake captura as entradas do lote.
function fakeSupabase(onInsert?: () => never): FakeSupabase {
  const inserts: { table: string; payload: unknown }[] = []
  return {
    inserts,
    async rpc(name: string, args: { p_entries: unknown[] }) {
      assert.equal(name, "record_audit_logs")
      if (onInsert) onInsert()
      for (const payload of args.p_entries) {
        inserts.push({ table: "audit_logs", payload })
      }
      return { error: null }
    },
  }
}

describe("Fase G2.6.1 — auditSupportAction grava o registro correto em audit_logs", () => {
  it("grava target (usuário efetivo), action prefixada e metadata com a sessão/recurso (ator vem de auth.uid() na RPC)", async () => {
    const supabase = fakeSupabase()
    await auditSupportAction(supabase as never, {
      supportSessionId: "sess-1",
      moderatorId: "mod-1",
      targetUserId: "target-1",
      action: "DELETE_CYCLE",
      resource: "cycle-123",
      result: "success",
    })

    assert.equal(supabase.inserts.length, 1)
    const inserted = supabase.inserts[0]
    assert.ok(inserted)
    const { table, payload } = inserted
    assert.equal(table, "audit_logs")
    assert.deepEqual(payload, {
      target_user_id: "target-1",
      action: "SUPPORT_DELETE_CYCLE",
      metadata: { supportSessionId: "sess-1", resource: "cycle-123", result: "success" },
    })
  })

  it("nunca grava senha/token — metadata só contém identificadores e resultado", async () => {
    const supabase = fakeSupabase()
    await auditSupportAction(supabase as never, {
      supportSessionId: "sess-2",
      moderatorId: "mod-2",
      targetUserId: "target-2",
      action: "DELETE_SIMULADO",
      resource: "sim-9",
      result: "success",
    })
    const inserted = supabase.inserts[0]
    assert.ok(inserted)
    const keys = Object.keys((inserted.payload as { metadata: Record<string, unknown> }).metadata)
    assert.deepEqual(keys.sort(), ["resource", "result", "supportSessionId"])
  })

  it("A0 item 3: uma falha ao gravar a auditoria propaga e bloqueia (sem trilha, sem suporte)", async () => {
    const supabase = fakeSupabase(() => {
      throw new Error("audit_logs indisponível")
    })
    await assert.rejects(
      auditSupportAction(supabase as never, {
        supportSessionId: "sess-3",
        moderatorId: "mod-3",
        targetUserId: "target-3",
        action: "UPDATE_CYCLE",
        resource: "cycle-9",
        result: "success",
      }),
    )
  })
})
