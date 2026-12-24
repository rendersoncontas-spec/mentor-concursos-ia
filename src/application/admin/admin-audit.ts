import type { SupabaseClient } from "@supabase/supabase-js"

import { recordAuditLog } from "@/application/audit/record-audit-logs"
import type { createClient } from "@/infrastructure/supabase/server"

/**
 * A1.1 — helper INTERNO de auditoria (NÃO é server action: este módulo não
 * tem a diretiva de servidor, então nada aqui vira endpoint público). Movido
 * de admin.actions.ts, onde o `export` o expunha como action chamável.
 *
 * A0 item 3 — auditoria BLOQUEANTE: sem trilha, sem suporte. Se o insert
 * em `audit_logs` falhar (erro retornado pelo Supabase ou exceção), esta
 * função LANÇA e o chamador não prossegue com a ação em modo suporte.
 * Antes o erro era engolido (catch vazio e `{ error }` ignorado), o que
 * permitia usar a sessão sem nenhum registro.
 */
export async function auditSupportAction(
  supabase: SupabaseClient | Awaited<ReturnType<typeof createClient>>,
  params: {
    supportSessionId: string
    moderatorId: string
    targetUserId: string
    action: string
    resource: string
    result: "success" | "failure"
  },
): Promise<void> {
  // Ator derivado de auth.uid() na RPC; moderatorId continua sendo o
  // operador real conferido por quem chama (auth-guard).
  const { error } = await recordAuditLog(supabase, {
    targetUserId: params.targetUserId,
    action: `SUPPORT_${params.action}`,
    metadata: {
      supportSessionId: params.supportSessionId,
      resource: params.resource,
      result: params.result,
    },
  })

  if (error) {
    throw new Error(
      "Não foi possível registrar a auditoria da sessão de suporte. Ação bloqueada.",
    )
  }
}
