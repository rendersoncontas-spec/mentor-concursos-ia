"use server"

import { revalidatePath } from "next/cache"

import { deleteSimuladoRecord, saveSimuladoRecord } from "@/application/simulados/simulado-record-persistence"
import {
  readSimuladoRecords,
  readSimuladoSubjects,
  toRecord,
  type SimuladoRecordsFilters,
  type SimuladoRow,
} from "@/application/simulados/simulado-records.read"
import { getEffectiveUserId } from "@/application/admin/auth-guard"
import { ensureAutoReviews } from "@/application/review-engine/auto-review"
import { invalidateStatisticsCenterCache } from "@/application/study-analytics/statistics-center.action"
import { hideCatalogAliases, loadCatalogAliasIds } from "@/application/disciplines/discipline-aliases"
import { loadDisciplineIdentity } from "@/application/disciplines/discipline-identity.loader"
import { EMPTY_DISCIPLINE_IDENTITY, type DisciplineIdentitySnapshot } from "@/domain/disciplines/discipline-identity"
import { todayKeyInSaoPaulo } from "@/lib/sao-paulo"
import { logServerError, safeErrorMessage } from "@/lib/safe-error"
import type { SimuladoRecord, SimuladoRecordInput } from "@/domain/simulados/types"
import { createClient } from "@/infrastructure/supabase/server"

type Supabase = Awaited<ReturnType<typeof createClient>>

async function requireUser(supabase: Supabase, auditContext?: Parameters<typeof getEffectiveUserId>[1]) {
  return await getEffectiveUserId(supabase, auditContext)
}

/**
 * Registra (ou atualiza, quando input.id presente) um simulado feito fora do sistema.
 * NÃO toca em ciclo, planejamento, histórico de estudo ou questões.
 * P1 item 6: ao CRIAR o registro, matéria com erro gera/antecipa revisão
 * automática (24h) — editar um registro antigo não reagenda nada.
 *
 * G2.10: validação completa no servidor, matérias conferidas contra o
 * catálogo, totais derivados das matérias, idempotência por `requestId` e
 * atualização sem janela de perda de dados (simulado-record-persistence.ts).
 */
export async function saveSimuladoRecordAction(input: SimuladoRecordInput): Promise<{
  data: { id: string } | null
  error: string | null
  warning?: string
}> {
  try {
    const supabase = await createClient()
    const userId = await requireUser(supabase, { action: "SAVE_SIMULADO_RECORD", resource: input?.id ?? "" })
    if (!userId) return { data: null, error: "Usuário não autenticado." }
    const result = await saveSimuladoRecord(supabase, userId, input, todayKeyInSaoPaulo())
    if (!result.error) {
      // A2 frente 5: tudo abaixo é pós-escrita. Se falhar, o simulado já
      // está gravado — vira warning, nunca erro que faça salvar de novo
      // (duplicaria o registro/revisões).
      try {
        // P1 item 6 — erros do simulado viram revisão em 24h (best-effort,
        // sem duplicar; só na criação, nunca ao editar registro antigo).
        if (!input.id) {
          const nowIso = new Date().toISOString()
          await ensureAutoReviews(
            supabase,
            userId,
            (input.subjects ?? [])
              .filter((s) => s.disciplineId && Number(s.wrongCount) > 0)
              .map((s) => ({
                disciplineId: String(s.disciplineId),
                wrongCount: Number(s.wrongCount),
                studied: false,
                nowIso,
              })),
          )
          revalidatePath("/dashboard/reviews")
        }
        revalidatePath("/simulados")
        // G2.13: as Estatísticas mostram simulados por matéria — sem cache velho.
        await invalidateStatisticsCenterCache(userId)
        revalidatePath("/estatisticas")
      } catch (postErr) {
        logServerError("saveSimuladoRecordAction.postWrite", postErr)
        return {
          ...result,
          warning:
            result.warning ??
            "Simulado salvo, mas as telas/revisões podem demorar a atualizar.",
        }
      }
    }
    return result
  } catch (e) {
    logServerError("saveSimuladoRecordAction", e)
    return { data: null, error: safeErrorMessage(e, "Erro ao salvar simulado.") }
  }
}

/**
 * Lista os simulados registrados do usuário (novos registros + antigos finalizados),
 * ordenados do mais recente para o mais antigo.
 */
export async function getSimuladoRecordsAction(filters?: SimuladoRecordsFilters & {
  /** G2.12: quem já carrega a identidade por conta própria pula esta leitura. */
  skipIdentity?: boolean
}): Promise<{ data: SimuladoRecord[] | null; error: string | null; identity?: DisciplineIdentitySnapshot }> {
  try {
    const supabase = await createClient()
    const userId = await requireUser(supabase)
    if (!userId) return { data: null, error: "Usuário não autenticado." }

    // G2.10: só registros manuais (mode nulo); leitura única em
    // simulado-records.read.ts (G2.13), compartilhada com as Estatísticas.
    const { data: records, error } = await readSimuladoRecords(supabase, userId, filters)
    if (error || !records) return { data: null, error: error ?? "Erro ao carregar simulados." }

    // G2.12: identidade canônica das matérias (aliases do catálogo + nome
    // pessoal). Só as ANÁLISES usam; a lista/edição seguem com os ids gravados.
    // Falha aqui não derruba a tela: sem identidade, cada id é ele mesmo.
    let identity: DisciplineIdentitySnapshot = EMPTY_DISCIPLINE_IDENTITY
    if (!filters?.skipIdentity) {
      const subjectIds = records.flatMap((r) => r.subjects.map((s) => s.disciplineId).filter((id): id is string => !!id))
      const loaded = await loadDisciplineIdentity(supabase, userId, subjectIds)
      if (!loaded.error) identity = loaded.data
    }

    return { data: records, error: null, identity }
  } catch (e) {
    logServerError("getSimuladoRecordsAction", e)
    return { data: null, error: safeErrorMessage(e, "Erro ao carregar simulados.") }
  }
}

/**
 * Busca um simulado registrado por ID (isolado por usuário).
 */
export async function getSimuladoRecordAction(
  simuladoId: string
): Promise<{ data: SimuladoRecord | null; error: string | null }> {
  try {
    const supabase = await createClient()
    const userId = await requireUser(supabase)
    if (!userId) return { data: null, error: "Usuário não autenticado." }

    const { data: row, error } = await supabase
      .from("simulados")
      .select("*")
      .eq("id", simuladoId)
      .eq("user_id", userId)
      .is("mode", null)
      .maybeSingle()
    if (error || !row) return { data: null, error: "Simulado não encontrado." }

    // G2.13: sem as matérias não há registro íntegro para editar (salvar
    // gravaria o simulado sem elas) — erro, nunca registro vazio.
    const subjects = await readSimuladoSubjects(supabase, userId, [simuladoId])
    if (subjects.error) return { data: null, error: subjects.error }
    return { data: toRecord(row as SimuladoRow, subjects.data.get(simuladoId) ?? []), error: null }
  } catch (e) {
    logServerError("getSimuladoRecordAction", e)
    return { data: null, error: safeErrorMessage(e, "Erro ao carregar simulado.") }
  }
}

/**
 * Exclui um simulado registrado (isolado por usuário).
 */
export async function deleteSimuladoRecordAction(
  simuladoId: string
): Promise<{ error: string | null; warning?: string; alreadyDeleted?: boolean }> {
  try {
    const supabase = await createClient()
    const userId = await requireUser(supabase, { action: "DELETE_SIMULADO_RECORD", resource: simuladoId })
    if (!userId) return { error: "Usuário não autenticado." }
    const result = await deleteSimuladoRecord(supabase, userId, simuladoId)
    // A2 frente 5: já excluído (zero linhas na persistência) é aviso
    // honesto, não erro que faça repetir a exclusão.
    if (result.error === "Simulado não encontrado.") {
      return {
        error: null,
        alreadyDeleted: true,
        warning: "Esse simulado já não estava mais aqui.",
      }
    }
    if (!result.error) {
      try {
        revalidatePath("/simulados")
        await invalidateStatisticsCenterCache(userId)
        revalidatePath("/estatisticas")
      } catch (postErr) {
        logServerError("deleteSimuladoRecordAction.postWrite", postErr)
        return {
          error: null,
          warning: "Simulado excluído, mas as telas podem demorar a atualizar.",
        }
      }
    }
    return result
  } catch (e) {
    logServerError("deleteSimuladoRecordAction", e)
    return { error: safeErrorMessage(e, "Erro ao excluir simulado.") }
  }
}

/**
 * Lista matérias (disciplinas) para o formulário de registro.
 */
export async function getSimuladoFormDisciplinesAction(): Promise<{
  data: { id: string; name: string; area: string | null }[] | null
  error: string | null
}> {
  try {
    const supabase = await createClient()
    const userId = await requireUser(supabase)
    if (!userId) return { data: [], error: null }

    // G2.14: aliases comprovados saem da lista de ESCOLHA (a canônica fica).
    // Matérias já lançadas num simulado não dependem desta lista.
    const [{ data, error }, aliasIds] = await Promise.all([
      supabase
        .from("disciplines")
        .select("id, name, area")
        .order("name", { ascending: true })
        .limit(300),
      loadCatalogAliasIds(supabase),
    ])
    if (error) {
      logServerError("getSimuladoFormDisciplinesAction", error)
      return { data: null, error: safeErrorMessage(error, "Erro ao carregar matérias.") }
    }
    return { data: hideCatalogAliases(data ?? [], aliasIds), error: null }
  } catch (e) {
    logServerError("getSimuladoFormDisciplinesAction", e)
    return { data: null, error: safeErrorMessage(e, "Erro ao carregar matérias.") }
  }
}
