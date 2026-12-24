import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Banco vivo (24/12/2026) — único caminho de escrita em `audit_logs`.
 *
 * Antes, cada action fazia INSERT direto com `actor_user_id` vindo do
 * cliente: qualquer usuário logado podia forjar log com o próprio id
 * (ação e metadata arbitrários) chamando a API direto. Agora a escrita
 * passa pela RPC `record_audit_logs` (SECURITY DEFINER), que deriva o
 * ator de `auth.uid()`, só aceita ações da allowlist do app e limita
 * lote/metadata. A migration correspondente revoga o INSERT direto.
 *
 * Este módulo NÃO tem "use server": é helper interno, não vira endpoint.
 * Retorna `{ error }` no mesmo formato do insert do Supabase para os
 * chamadores manterem o tratamento atual (bloqueante ou best-effort).
 */

export interface AuditLogEntry {
  action: string
  targetUserId: string | null
  metadata?: Record<string, unknown>
}

export async function recordAuditLogs(
  supabase: SupabaseClient,
  entries: AuditLogEntry[],
): Promise<{ error: { message: string } | null }> {
  if (entries.length === 0) return { error: null }
  // A RPC limita o lote a 500; import grande vai em pedaços.
  for (let i = 0; i < entries.length; i += 500) {
    const { error } = await supabase.rpc("record_audit_logs", {
      p_entries: entries.slice(i, i + 500).map((entry) => ({
        action: entry.action,
        target_user_id: entry.targetUserId,
        metadata: entry.metadata ?? {},
      })),
    })
    if (error) return { error: { message: error.message } }
  }
  return { error: null }
}

export async function recordAuditLog(
  supabase: SupabaseClient,
  entry: AuditLogEntry,
): Promise<{ error: { message: string } | null }> {
  return recordAuditLogs(supabase, [entry])
}
