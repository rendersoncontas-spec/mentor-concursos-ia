import type { SupabaseClient } from "@supabase/supabase-js"

import {
  recordAuditLog,
  recordAuditLogs,
  type AuditLogEntry,
} from "@/application/audit/record-audit-logs"
import {
  CATALOG_QUOTA_WINDOW_MS,
  decideCatalogQuota,
  type CatalogKind,
} from "@/domain/topic-catalog/catalog-quota"

/**
 * A3 (item 7) — cota/autoria do catálogo global no servidor.
 *
 * Livro de contagem: `audit_logs` (append-only; escrita só pela RPC
 * `record_audit_logs`, ator = auth.uid(), e SELECT do próprio autor).
 * Cada linha global NOVA grava uma reserva ANTES da escrita no
 * catálogo — cota estourada ou livro indisponível recusam sem escrever
 * nada (fail-closed para usuário comum). Se a escrita no catálogo
 * falhar depois da reserva (corrida de dedupe etc.), a reserva fica e
 * conta contra a cota: conservador e raro, nunca libera spam.
 *
 * `actorId` é sempre o operador REAL autenticado (auth.uid()), nunca o
 * aluno em modo suporte: em suporte quem cria é o moderador (isento,
 * registrado com `effectiveUserId` no metadata). Moderador/admin são
 * isentos da cota, mas a reserva de autoria continua sendo gravada
 * (best-effort: falha do livro não trava a equipe).
 *
 * A migration A3 (`20261222_a3_catalog_quota_moderation.sql`) adiciona
 * o backstop no banco (trigger + `catalog_contributions`) e `created_by`
 * nas linhas; este serviço já vale antes dela ser aplicada.
 */

export const CATALOG_AUDIT_ACTIONS: Record<CatalogKind, string> = {
  discipline: "CATALOG_DISCIPLINE_CREATED",
  topic: "CATALOG_TOPIC_CREATED",
  subtopic: "CATALOG_SUBTOPIC_CREATED",
}

export type CatalogCreationSource = "manual" | "custom-topic" | "edital-import"

export interface CatalogUsage {
  usedToday: number
  usedTotal: number
}

/**
 * Uso atual do autor para um tipo. `null` = não foi possível contar
 * (livro indisponível) — quem chama decide fail-closed/open conforme o
 * papel; nunca tratar como zero.
 */
export async function getCatalogUsage(
  supabase: SupabaseClient,
  actorId: string,
  kind: CatalogKind,
  now: Date = new Date(),
): Promise<CatalogUsage | null> {
  const since = new Date(now.getTime() - CATALOG_QUOTA_WINDOW_MS).toISOString()
  const action = CATALOG_AUDIT_ACTIONS[kind]
  const [todayRes, totalRes] = await Promise.all([
    supabase
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .eq("actor_user_id", actorId)
      .eq("action", action)
      .gte("created_at", since),
    supabase
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .eq("actor_user_id", actorId)
      .eq("action", action),
  ])
  if (todayRes.error || totalRes.error) {
    console.error("[catalog-quota] contagem indisponível:", todayRes.error ?? totalRes.error)
    return null
  }
  return { usedToday: todayRes.count ?? 0, usedTotal: totalRes.count ?? 0 }
}

function auditRow(input: {
  actorId: string
  kind: CatalogKind
  name: string
  source: CatalogCreationSource
  effectiveUserId?: string | null
}): AuditLogEntry {
  return {
    targetUserId: input.effectiveUserId ?? input.actorId,
    action: CATALOG_AUDIT_ACTIONS[input.kind],
    metadata: {
      kind: input.kind,
      name: input.name,
      source: input.source,
      ...(input.effectiveUserId && input.effectiveUserId !== input.actorId
        ? { effectiveUserId: input.effectiveUserId }
        : {}),
    },
  }
}

export interface CatalogReservation {
  allowed: boolean
  error: string | null
}

/**
 * Reserva 1 criação nova (caminho manual, 1 linha por vez): confere a
 * cota e grava a autoria ANTES de quem chama escrever no catálogo.
 * Recusado aqui = nada foi escrito em lugar nenhum.
 */
export async function reserveCatalogCreation(
  supabase: SupabaseClient,
  input: {
    actorId: string
    kind: CatalogKind
    name: string
    source: CatalogCreationSource
    exempt?: boolean
    effectiveUserId?: string | null
  },
): Promise<CatalogReservation> {
  if (!input.exempt) {
    const usage = await getCatalogUsage(supabase, input.actorId, input.kind)
    if (!usage) {
      return {
        allowed: false,
        error: "Não foi possível verificar o limite do catálogo agora. Nada foi criado; tente novamente.",
      }
    }
    const decision = decideCatalogQuota({ kind: input.kind, ...usage })
    if (!decision.allowed) return { allowed: false, error: decision.error }
  }
  const { error } = await recordAuditLog(supabase, auditRow(input))
  if (error) {
    console.error("[catalog-quota] reserva de autoria falhou:", error)
    if (input.exempt) return { allowed: true, error: null }
    return {
      allowed: false,
      error: "Não foi possível registrar a criação no catálogo agora. Nada foi criado; tente novamente.",
    }
  }
  return { allowed: true, error: null }
}

/** Erro de cota do import em massa (mensagem pronta para o aluno). */
export class CatalogQuotaError extends Error {
  readonly kind: CatalogKind
  constructor(kind: CatalogKind, message: string) {
    super(message)
    this.name = "CatalogQuotaError"
    this.kind = kind
  }
}

/**
 * Rastreador do import de edital: carrega o uso uma vez, confere a cota
 * a cada linha genuinamente nova (antes do insert dela) e acumula as
 * reservas de autoria para gravar em lote no fim (inclusive no caminho
 * de erro, para o parcial já criado contar). Linhas reaproveitadas pelo
 * dedupe nunca passam por aqui.
 */
export class CatalogQuotaTracker {
  private readonly usage = new Map<CatalogKind, CatalogUsage>()
  private readonly pending: AuditLogEntry[] = []
  private readonly exempt: boolean

  private constructor(
    private readonly supabase: SupabaseClient,
    private readonly actorId: string,
    exempt: boolean,
  ) {
    this.exempt = exempt
  }

  /** `null` quando a contagem está indisponível e o autor não é isento. */
  static async load(
    supabase: SupabaseClient,
    actorId: string,
    exempt: boolean,
  ): Promise<CatalogQuotaTracker | null> {
    const tracker = new CatalogQuotaTracker(supabase, actorId, exempt)
    if (exempt) return tracker
    const kinds: CatalogKind[] = ["discipline", "topic", "subtopic"]
    const usages = await Promise.all(kinds.map((kind) => getCatalogUsage(supabase, actorId, kind)))
    for (const [index, kind] of kinds.entries()) {
      const usage = usages[index]
      if (!usage) return null
      tracker.usage.set(kind, { ...usage })
    }
    return tracker
  }

  /** Chamar ANTES de inserir uma linha nova; lança se estourar a cota. */
  beforeCreate(kind: CatalogKind, name: string): void {
    if (!this.exempt) {
      const usage = this.usage.get(kind) ?? { usedToday: 0, usedTotal: 0 }
      const decision = decideCatalogQuota({ kind, ...usage })
      if (!decision.allowed) {
        throw new CatalogQuotaError(kind, decision.error ?? "Limite do catálogo atingido.")
      }
      usage.usedToday += 1
      usage.usedTotal += 1
      this.usage.set(kind, usage)
    }
    this.pending.push(
      auditRow({ actorId: this.actorId, kind, name, source: "edital-import" }),
    )
  }

  /** Grava as reservas acumuladas. Falha é logada, não desfaz o import. */
  async flush(): Promise<void> {
    if (this.pending.length === 0) return
    const rows = this.pending.splice(0, this.pending.length)
    const { error } = await recordAuditLogs(this.supabase, rows)
    if (error) {
      console.error("[catalog-quota] reservas do import não gravadas:", error)
    }
  }
}
