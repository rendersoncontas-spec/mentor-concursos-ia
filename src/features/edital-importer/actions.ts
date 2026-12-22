"use server"

import { createHash } from "node:crypto"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"

import { revalidatePath } from "next/cache"
import * as Sentry from "@sentry/nextjs"
import { z } from "zod"

import { createClient } from "@/infrastructure/supabase/server"
import {
  isMainStudySourceCorrupted,
  MAIN_STUDY_SOURCE_CORRUPTED_ERROR,
} from "@/application/edital/main-study-source-cas"
import { getUserRole } from "@/application/admin/auth-guard"
import { CatalogQuotaError } from "@/application/topic-catalog/catalog-quota.service"
import { isCatalogModerator } from "@/domain/topic-catalog/catalog-quota"
import { matchDraftToCatalog } from "@/features/edital-importer/lib/matcher"
import { buildConfirmEditalPayload, ensureEditalCatalogRows } from "@/features/edital-importer/lib/persist"
import { structureEditalText } from "@/features/edital-importer/lib/structurer"
import {
  extractTextFromFile,
  extensionOf,
  isAcceptedExtension,
  isAcceptedMime,
  MAX_UPLOAD_BYTES,
} from "@/features/edital-importer/lib/text-extract"
import type { CatalogDiscipline, CatalogSubTopic, CatalogTopic, EditalImportConfirmPayload, EditalImportConfirmResult, EditalImportResult } from "@/features/edital-importer/lib/types"

const FEATURE = "edital-import"

export async function parseEditalFileAction(
  formData: FormData,
): Promise<{ success: boolean; data?: EditalImportResult; error?: string }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const file = formData.get("file")
    if (!(file instanceof File)) return { success: false, error: "Nenhum arquivo enviado." }
    if (file.size === 0) return { success: false, error: "O arquivo está vazio." }
    if (file.size > MAX_UPLOAD_BYTES) {
      return { success: false, error: "O arquivo excede o limite de 10 MB." }
    }

    const ext = extensionOf(file.name)
    if (!ext || !isAcceptedExtension(ext)) {
      return { success: false, error: "Formato não suportado. Envie um arquivo PDF, DOCX ou TXT." }
    }
    if (!isAcceptedMime(ext, file.type)) {
      return { success: false, error: "Tipo do arquivo inválido." }
    }

    const buffer = await file.arrayBuffer()
    const fileHash = createHash("sha256").update(Buffer.from(buffer)).digest("hex")

    const extraction = await extractTextFromFile(buffer, ext)
    if (extraction.text.trim().length < 10) {
      return {
        success: false,
        error:
          extraction.warning ??
          "Não foi possível extrair texto do arquivo. Verifique se o arquivo não está corrompido.",
      }
    }

    const draft = structureEditalText(extraction.text)
    if (draft.disciplines.length === 0) {
      return {
        success: false,
        error:
          "Não foi possível identificar o conteúdo programático no arquivo. Verifique se o arquivo contém as disciplinas e tópicos do edital.",
      }
    }

    // Fase F.1: os `.limit(5000/10000/20000)` nunca passavam de 1.000 (corte do
    // PostgREST) — e o catálogo de subtópicos já tem 1.136 linhas, então parte
    // deles não era encontrada e aparecia como "novo" na prévia. Agora cada
    // catálogo é lido por completo (paginado) até o mesmo teto pretendido.
    const readCatalog = <T,>(table: string, columns: string, maxRows: number) =>
      fetchAllRowsPaged<T>(
        (withCount) => supabase.from(table).select(columns, countOption(withCount)),
        [{ column: "id", ascending: true }],
        { maxRows },
      ).then(({ data, error }) => ({ data: error ? null : data }))
    const [{ data: discRows }, { data: topicRows }, { data: subRows }] = await Promise.all([
      readCatalog<{ id: string; name: string }>("disciplines", "id, name", 5000),
      readCatalog<{ id: string; discipline_id: string; name: string }>("topics", "id, discipline_id, name", 10000),
      readCatalog<{ id: string; topic_id: string; name: string }>("subtopics", "id, topic_id, name", 20000),
    ])

    const catalogDisciplines: CatalogDiscipline[] = (discRows ?? []).map((d) => ({
      id: d.id,
      name: d.name,
    }))
    const catalogTopics: CatalogTopic[] = (topicRows ?? []).map((t) => ({
      id: t.id,
      disciplineId: t.discipline_id,
      name: t.name,
    }))
    const catalogSubtopics: CatalogSubTopic[] = (subRows ?? []).map((s) => ({
      id: s.id,
      topicId: s.topic_id,
      name: s.name,
    }))

    const matched = matchDraftToCatalog(draft, catalogDisciplines, catalogTopics, catalogSubtopics)

    const stats = {
      disciplines: matched.disciplines.length,
      topics: matched.disciplines.reduce((acc, d) => acc + d.topics.length, 0),
      subtopics: matched.disciplines.reduce(
        (acc, d) => acc + d.topics.reduce((a, t) => a + t.subtopics.length, 0),
        0,
      ),
      newDisciplines: matched.disciplines.filter((d) => d.isNew).length,
      newTopics: matched.disciplines.reduce(
        (acc, d) => acc + d.topics.filter((t) => t.isNew).length,
        0,
      ),
      newSubtopics: matched.disciplines.reduce(
        (acc, d) => acc + d.topics.reduce((a, t) => a + t.subtopics.filter((s) => s.isNew).length, 0),
        0,
      ),
      lowConfidence: matched.lowConfidenceCount,
    }

    Sentry.captureMessage("Edital: arquivo analisado", {
      extra: { feature: FEATURE, step: "parse", stats, method: extraction.method },
    })

    return { success: true, data: { draft: matched, fileName: file.name, fileHash, stats } }
  } catch (error) {
    Sentry.captureException(error, { extra: { feature: FEATURE, step: "parse" } })
    return { success: false, error: "Erro inesperado ao analisar o arquivo." }
  }
}

const metadataSchema = z.object({
  name: z.string().max(160).optional(),
  organizer: z.string().max(120).optional(),
  positionName: z.string().max(120).optional(),
  banca: z.string().max(120).optional(),
  examDate: z.string().max(10).optional(),
  publicationDate: z.string().max(10).optional(),
  registrationDate: z.string().max(10).optional(),
})

const confirmPayloadSchema = z.object({
  fileName: z.string().min(1).max(255),
  fileHash: z.string().regex(/^[a-f0-9]{64}$/),
  targetId: z.string().uuid(),
  metadata: metadataSchema,
  structure: z
    .array(
      z.object({
        name: z.string().min(1).max(320),
        topics: z.array(
          z.object({
            title: z.string().min(1).max(320),
            subtopics: z
              .array(z.object({ title: z.string().min(1).max(320) }))
              .max(300)
              .optional(),
          }),
        ),
      }),
    )
    .min(1)
    .max(200),
})

export async function confirmEditalImportAction(
  payload: EditalImportConfirmPayload & { targetId: string },
): Promise<EditalImportConfirmResult> {
  try {
    const parsed = confirmPayloadSchema.safeParse(payload)
    if (!parsed.success) {
      return { success: false, error: "Dados inválidos para importação." }
    }
    const valid = parsed.data

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const { data: target } = await supabase
      .from("user_targets")
      .select("id, main_study_source")
      .eq("id", valid.targetId)
      .eq("user_id", user.id)
      .maybeSingle()
    if (!target) return { success: false, error: "Concurso alvo não encontrado." }

    // A2: a RPC mescla os tópicos no customEdital do mesmo JSON. Se ele
    // estiver corrompido, importar sobrescreveria meta + tópicos com {}
    // — bloqueia antes de qualquer escrita (a RPC reforça com trava de
    // linha + exceção na migration 20261222_a2_edital_import_cas.sql).
    if (isMainStudySourceCorrupted(target.main_study_source)) {
      return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
    }

    // G1.2 (G-26) — Fase 1 (idempotente, só catálogo global): resolve/cria
    // disciplines/topics/subtopics sem escrever dado de usuário.
    // A3: autor real para cota/autoria das linhas globais novas.
    const operatorRole = await getUserRole(supabase, user.id)
    const catalog = await ensureEditalCatalogRows(supabase, valid.structure, {
      userId: user.id,
      exempt: isCatalogModerator(operatorRole),
    })
    if (catalog.structure.length === 0) {
      return { success: false, error: "Nenhuma disciplina válida para importar." }
    }

    // G1.2 (G-26) — Fase 2 (atômica): links + user_editais + merge no target
    // dentro de UMA transação na RPC. Falha → rollback total, sem meio-import.
    const rpcPayload = buildConfirmEditalPayload({
      fileName: valid.fileName,
      fileHash: valid.fileHash,
      metadata: valid.metadata,
      structure: catalog.structure,
    })

    const { data: result, error: rpcError } = await supabase.rpc("confirm_edital_import", {
      p_target_id: valid.targetId,
      p_payload: rpcPayload as unknown as Record<string, never>,
    })

    if (rpcError) {
      const message = rpcError.message || ""
      if (message.includes("g12_target_not_found")) {
        return { success: false, error: "Concurso alvo não encontrado." }
      }
      if (message.includes("g12_invalid_payload")) {
        return { success: false, error: "Dados inválidos para importação." }
      }
      if (message.includes("a2_main_study_source_corrupted")) {
        return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
      }
      throw new Error(message || "Falha na confirmação do edital.")
    }

    const outcome = result as { ok: boolean; code?: string; edital_id?: string } | null
    if (outcome && outcome.ok === false && outcome.code === "duplicate") {
      return {
        success: false,
        alreadyImported: true,
        ...(outcome.edital_id ? { editalId: outcome.edital_id } : {}),
        error: "Este edital já foi importado anteriormente.",
      }
    }
    if (!outcome || outcome.ok !== true || !outcome.edital_id) {
      throw new Error("Resposta inesperada da confirmação do edital.")
    }

    const stats = {
      disciplines: catalog.structure.length,
      topics: catalog.structure.reduce((acc, d) => acc + d.topics.length, 0),
      newDisciplines: catalog.newDisciplines,
    }

    revalidatePath("/edital")
    revalidatePath("/planejamento")
    revalidatePath("/dashboard")

    Sentry.captureMessage("Edital importado", {
      extra: { feature: FEATURE, step: "confirm", stats },
    })

    return {
      success: true,
      editalId: outcome.edital_id,
      stats,
    }
  } catch (error) {
    // A3: cota do catálogo estourada é recusa explicada, não erro genérico.
    // Nada do concurso foi gravado (a RPC nem foi chamada); linhas globais
    // já criadas são reaproveitadas no retry.
    if (error instanceof CatalogQuotaError) {
      return { success: false, error: error.message }
    }
    Sentry.captureException(error, { extra: { feature: FEATURE, step: "confirm" } })
    return { success: false, error: "Erro ao importar o edital. Tente novamente." }
  }
}
