"use server"

import { revalidatePath } from "next/cache"

import {
  getEffectiveSessionUser,
  requireModeratorOrAdmin,
} from "@/application/admin/auth-guard"
import {
  decideCatalogDeletion,
  isCatalogKind,
  type CatalogKind,
} from "@/domain/topic-catalog/catalog-quota"
import { recordAuditLog } from "@/application/audit/record-audit-logs"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

/**
 * A3 (item 7) — moderação do catálogo global compartilhado.
 *
 * Quem modera: operador REAL moderator/admin (papel conferido no
 * servidor), FORA do modo suporte — suporte é para ajudar o aluno na
 * conta dele, nunca concede poder sobre o catálogo de todos (mesma
 * regra do rename global em discipline-actions). Não-admin não lista
 * nem remove: a recusa acontece antes de qualquer leitura/escrita.
 *
 * Remoção sem apagar dado de aluno: linha em uso (filhos, edital,
 * histórico, vínculo de outro usuário) é recusada com o motivo — ver
 * `decideCatalogDeletion`. Auditoria bloqueante antes do delete (sem
 * trilha, sem moderação). Sucesso só com linha afetada: se a RLS barrar
 * (migration A3 pendente), o erro diz isso em vez de fingir remoção.
 */

export interface CatalogModerationEntry {
  kind: CatalogKind
  id: string
  name: string
  createdAt: string | null
  /** Autor (created_by, migration A3); null = sistema/legado/sem coluna. */
  createdBy: string | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const TABLE_BY_KIND: Record<CatalogKind, "disciplines" | "topics" | "subtopics"> = {
  discipline: "disciplines",
  topic: "topics",
  subtopic: "subtopics",
}

type Supabase = Awaited<ReturnType<typeof createClient>>

/** Operador real moderador/admin fora de suporte, ou erro pronto. */
async function requireCatalogModerator(
  supabase: Supabase,
): Promise<{ operatorId: string } | { error: string }> {
  const {
    data: { user: operator },
  } = await supabase.auth.getUser()
  if (!operator) return { error: "Não autenticado." }
  try {
    await requireModeratorOrAdmin(supabase, operator.id)
  } catch {
    return { error: "Acesso negado: moderação do catálogo é restrita à equipe." }
  }
  const effective = await getEffectiveSessionUser(supabase)
  if (effective?.isSupportMode) {
    return {
      error: "Encerre o modo suporte para moderar o catálogo: suporte não concede esse poder.",
    }
  }
  return { operatorId: operator.id }
}

async function listRecent(
  supabase: Supabase,
  table: "disciplines" | "topics" | "subtopics",
  kind: CatalogKind,
  limit: number,
): Promise<CatalogModerationEntry[]> {
  const run = (columns: string) => {
    let query = supabase.from(table).select(columns)
    // Tópico personalizado não é catálogo global: fora da moderação.
    if (table === "topics") query = query.is("user_id", null)
    return query.order("created_at", { ascending: false }).limit(limit)
  }
  let { data, error } = await run("id, name, created_at, created_by")
  if (error && /created_by|column|schema cache/.test(error.message)) {
    ;({ data, error } = await run("id, name, created_at"))
  }
  if (error || !data) {
    console.error(`[catalog-moderation] listagem ${table} falhou:`, error)
    return []
  }
  type Row = { id: string; name: string; created_at: string | null; created_by?: string | null }
  return (data as unknown as Row[]).map((row) => ({
    kind,
    id: row.id,
    name: row.name,
    createdAt: row.created_at ?? null,
    createdBy: row.created_by ?? null,
  }))
}

/** Linhas globais mais recentes (onde o spam aparece primeiro). */
export async function listRecentCatalogEntriesAction(
  limit = 30,
): Promise<{ success: boolean; entries: CatalogModerationEntry[]; error?: string }> {
  if (isMaintenanceMode())
    return { success: false, entries: [], error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const gate = await requireCatalogModerator(supabase)
    if ("error" in gate) return { success: false, entries: [], error: gate.error }
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit) || 30))
    const [disciplines, topics, subtopics] = await Promise.all([
      listRecent(supabase, "disciplines", "discipline", safeLimit),
      listRecent(supabase, "topics", "topic", safeLimit),
      listRecent(supabase, "subtopics", "subtopic", safeLimit),
    ])
    const entries = [...disciplines, ...topics, ...subtopics].sort((a, b) =>
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
    )
    return { success: true, entries: entries.slice(0, safeLimit) }
  } catch (err) {
    const message = (err as { message?: string }).message || "Erro desconhecido."
    return { success: false, entries: [], error: message }
  }
}

async function countRows(
  supabase: Supabase,
  table: string,
  column: string,
  value: string,
): Promise<number | null> {
  const { count, error } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq(column, value)
  if (error) {
    console.error(`[catalog-moderation] contagem ${table}.${column} falhou:`, error)
    return null
  }
  return count ?? 0
}

/** Remove uma linha global sem uso (spam), com auditoria bloqueante. */
export async function deleteCatalogEntryAction(
  kind: CatalogKind,
  id: string,
): Promise<{ success: boolean; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  if (!isCatalogKind(kind) || !UUID_RE.test(id)) {
    return { success: false, error: "Item do catálogo inválido." }
  }
  try {
    const supabase = await createClient()
    const gate = await requireCatalogModerator(supabase)
    if ("error" in gate) return { success: false, error: gate.error }

    const table = TABLE_BY_KIND[kind]
    const fetchRow = (columns: string) =>
      supabase.from(table).select(columns).eq("id", id).maybeSingle()
    let { data: row, error: rowError } = await fetchRow(
      kind === "topic" ? "id, name, user_id, created_by" : "id, name, created_by",
    )
    if (rowError && /created_by|column|schema cache/.test(rowError.message)) {
      ;({ data: row, error: rowError } = await fetchRow(
        kind === "topic" ? "id, name, user_id" : "id, name",
      ))
    }
    if (rowError) return { success: false, error: "Não foi possível verificar o item. Nada foi excluído." }
    if (!row) return { success: false, error: "Item não encontrado no catálogo. Nada foi excluído." }
    const entry = row as unknown as {
      id: string
      name: string
      user_id?: string | null
      created_by?: string | null
    }
    const authorId = entry.created_by ?? entry.user_id ?? null

    // Referências: qualquer contagem indisponível recusa (fail-closed) —
    // nunca excluir sem conseguir provar que está sem uso.
    let childTopics = 0
    let childSubtopics = 0
    let examLinks = 0
    let studySessions = 0
    let linksByOthers = 0
    let linksByAuthor = 0
    if (kind === "discipline") {
      const [topicsCount, examCount, historyCount, linksRes] = await Promise.all([
        countRows(supabase, "topics", "discipline_id", id),
        countRows(supabase, "exam_disciplines", "discipline_id", id),
        countRows(supabase, "study_history", "discipline_id", id),
        supabase.from("user_disciplines").select("id, user_id").eq("discipline_id", id),
      ])
      if (topicsCount === null || examCount === null || historyCount === null || linksRes.error) {
        return { success: false, error: "Não foi possível verificar o uso da disciplina. Nada foi excluído." }
      }
      childTopics = topicsCount
      examLinks = examCount
      studySessions = historyCount
      for (const link of (linksRes.data ?? []) as Array<{ user_id: string }>) {
        // Autor desconhecido (legado/pré-migration): todo vínculo é de
        // "outro" — não se apaga vínculo de aluno sem saber de quem é.
        if (authorId && link.user_id === authorId) linksByAuthor += 1
        else linksByOthers += 1
      }
    } else if (kind === "topic") {
      const subCount = await countRows(supabase, "subtopics", "topic_id", id)
      if (subCount === null) {
        return { success: false, error: "Não foi possível verificar o uso do tópico. Nada foi excluído." }
      }
      childSubtopics = subCount
    }

    const decision = decideCatalogDeletion({
      kind,
      childTopics,
      childSubtopics,
      examLinks,
      studySessions,
      linksByOthers,
      linksByAuthor,
      isCustomTopic: kind === "topic" && entry.user_id !== null && entry.user_id !== undefined,
    })
    if (!decision.allowed) return { success: false, error: decision.error ?? "Item em uso." }

    // Auditoria bloqueante ANTES de excluir (sem trilha, sem moderação).
    const { error: auditError } = await recordAuditLog(supabase, {
      targetUserId: authorId,
      action: "CATALOG_MODERATION_DELETE",
      metadata: { kind, id, name: entry.name, createdBy: authorId },
    })
    if (auditError) {
      console.error("[catalog-moderation] auditoria falhou:", auditError)
      return { success: false, error: "Não foi possível registrar a moderação. Nada foi excluído." }
    }

    if (decision.removeAuthorLinksFirst && authorId) {
      const { error: linkError } = await supabase
        .from("user_disciplines")
        .delete()
        .eq("discipline_id", id)
        .eq("user_id", authorId)
      if (linkError) {
        return { success: false, error: "Não foi possível remover o vínculo do autor. Nada foi excluído." }
      }
    }

    const { data: removed, error: deleteError } = await supabase
      .from(table)
      .delete()
      .eq("id", id)
      .select("id")
    if (deleteError) {
      console.error("[catalog-moderation] delete falhou:", deleteError)
      return {
        success: false,
        error: "O banco recusou a exclusão (permissão de moderação pode depender da atualização do banco). Nada foi excluído.",
      }
    }
    if (!removed || removed.length === 0) {
      return {
        success: false,
        error: "Nada foi excluído: sem permissão de moderação no banco ou item já removido.",
      }
    }

    revalidatePath("/admin")
    revalidatePath("/disciplines")
    revalidatePath("/dashboard")
    return { success: true }
  } catch (err) {
    const message = (err as { message?: string }).message || "Erro desconhecido."
    return { success: false, error: message }
  }
}
