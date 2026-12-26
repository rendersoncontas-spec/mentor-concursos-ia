"use server"

import { revalidatePath } from "next/cache"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"
import { invalidateStatisticsCenterCache } from "@/application/study-analytics/statistics-center.action"

import { pickNextDisciplineColor } from "@/application/disciplines/discipline-color.service"
import {
  buildImportFingerprint,
  fingerprintField,
} from "@/domain/study-history/import-fingerprint"
import type { StudySource, StudyType } from "@/domain/study-history/study-history.types"
import type { OriginSource } from "@/domain/study-history/study-history.types"
import {
  type CompactRecord,
  type SubjectImportConfig,
  type SubjectImportMap,
  compactToRecords,
} from "@/features/importacao/lib/import-contract"
import { type ImportOrigin, LEGACY_EXTERNAL_ORIGIN_SLUG, normalizeOrigin, originDisplayName } from "@/features/importacao/lib/origin"
import { detectStudyType, studyTypeToSource } from "@/features/importacao/lib/study-map"
import { normalizeText } from "@/features/importacao/lib/subject-matcher"
import type {
  ImportChunkResult,
  ImportPreviewResult,
  ImportedStudyRecord,
} from "@/features/importacao/lib/types"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"
import { registerStudiesToCycleBatch } from "@/application/study-cycle/cycle-study-registration.service"
import { hideCatalogAliases, loadCatalogAliasIds } from "@/application/disciplines/discipline-aliases"

type Supabase = Awaited<ReturnType<typeof createClient>>

const MAX_RECORDS_PER_CHUNK = 400
const MAX_HISTORY_ROWS_FOR_DEDUPE = 50_000

function fingerprint(
  epochSeconds: string,
  disciplineId: string,
  durationMinutes: string,
  questions: string,
  correct: string,
  origin: string,
): string {
  // G1.3 (G-38): identidade única TS = SQL (COALESCE '~null~').
  return buildImportFingerprint({
    epochSeconds,
    disciplineId,
    durationMinutes,
    questions,
    correct,
    origin,
  })
}

function recordFingerprint(
  record: ImportedStudyRecord,
  disciplineId: string | null,
  origin: string,
): string | null {
  if (!record.startAt) return null
  const epoch = Math.floor(new Date(record.startAt).getTime() / 1000)
  const minutes = record.durationSeconds !== null ? Math.round(record.durationSeconds / 60) : null
  return fingerprint(
    String(epoch),
    disciplineId ?? "",
    minutes !== null ? String(minutes) : fingerprintField(null),
    record.questions !== null ? String(record.questions) : fingerprintField(null),
    record.correctAnswers !== null ? String(record.correctAnswers) : fingerprintField(null),
    fingerprintField(origin),
  )
}

async function loadExistingFingerprints(supabase: Supabase, userId: string): Promise<Set<string>> {
  const set = new Set<string>()
  let offset = 0
  const pageSize = 1000
  while (offset < MAX_HISTORY_ROWS_FOR_DEDUPE) {
    const { data, error } = await supabase
      .from("study_history")
      .select("started_at, discipline_id, duration_minutes, metadata, origin_source")
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1)

    if (error) break
    if (!data || data.length === 0) break

    for (const row of data) {
      const metadata = row.metadata as Record<string, unknown> | null
      const epoch = row.started_at ? Math.floor(new Date(row.started_at).getTime() / 1000) : null
      if (epoch === null) continue
      set.add(
        fingerprint(
          String(epoch),
          row.discipline_id ?? "",
          row.duration_minutes !== null && row.duration_minutes !== undefined
            ? String(row.duration_minutes)
            : fingerprintField(null),
          metadata?.["questions_answered"] !== undefined &&
            metadata?.["questions_answered"] !== null
            ? String(metadata["questions_answered"])
            : fingerprintField(null),
          metadata?.["questions_correct"] !== undefined && metadata?.["questions_correct"] !== null
            ? String(metadata["questions_correct"])
            : fingerprintField(null),
          fingerprintField(row.origin_source),
        ),
      )
    }

    if (data.length < pageSize) break
    offset += pageSize
  }
  return set
}

async function findDisciplineByNormalizedName(
  supabase: Supabase,
  name: string,
): Promise<{ id: string } | null> {
  const normalized = normalizeText(name)
  if (!normalized) return null
  const { data } = await supabase.from("disciplines").select("id, name").limit(500)
  for (const row of data ?? []) {
    if (normalizeText(String(row.name)) === normalized) return { id: row.id }
  }
  return null
}

async function resolveSubjectDisciplineId(
  supabase: Supabase,
  subjectName: string,
  config: SubjectImportConfig,
  createIfMissing: boolean,
): Promise<{ disciplineId: string | null; created: boolean; error: string | null }> {
  if (config.mode === "ignore") return { disciplineId: null, created: false, error: null }

  if (config.mode === "existing" && config.disciplineId) {
    const { data, error } = await supabase
      .from("disciplines")
      .select("id")
      .eq("id", config.disciplineId)
      .maybeSingle()
    if (error || !data) {
      return {
        disciplineId: null,
        created: false,
        error: `Disciplina não encontrada: ${subjectName}`,
      }
    }
    return { disciplineId: data.id, created: false, error: null }
  }

  // NOTA ARQUITETURAL (auditoria): `disciplines` é catálogo global compartilhado;
  // o vínculo pessoal é via `user_disciplines`. O INSERT aberto a autenticados é
  // intencional aqui: o import precisa materializar matérias novas do Aprovado.
  // Dedupe em 2 níveis (ilike + nome normalizado) evita poluição por duplicatas.
  if (config.mode === "create" && createIfMissing) {
    const trimmed = subjectName.trim()
    const { data: existing } = await supabase
      .from("disciplines")
      .select("id")
      .ilike("name", trimmed)
      .order("name")
      .order("id")
      .limit(1)
      .maybeSingle()
    if (existing) return { disciplineId: existing.id, created: false, error: null }

    const normalizedMatch = await findDisciplineByNormalizedName(supabase, trimmed)
    if (normalizedMatch) return { disciplineId: normalizedMatch.id, created: false, error: null }

    const color = await pickNextDisciplineColor(supabase)
    const { data: inserted, error } = await supabase
      .from("disciplines")
      .insert({ name: trimmed, area: "Geral", ...(color ? { color_hex: color } : {}) })
      .select("id")
      .single()
    if (!error && inserted) return { disciplineId: inserted.id, created: true, error: null }

    const { data: retry } = await supabase
      .from("disciplines")
      .select("id")
      .ilike("name", trimmed)
      .order("name")
      .order("id")
      .limit(1)
      .maybeSingle()
    if (retry) return { disciplineId: retry.id, created: false, error: null }
    return {
      disciplineId: null,
      created: false,
      error: `Não foi possível criar a disciplina "${subjectName}": ${error?.message ?? "erro desconhecido"}`,
    }
  }

  if (config.mode === "create" && !createIfMissing) {
    const trimmed = subjectName.trim()
    const { data: existing } = await supabase
      .from("disciplines")
      .select("id")
      .ilike("name", trimmed)
      .order("name")
      .order("id")
      .limit(1)
      .maybeSingle()
    if (existing) return { disciplineId: existing.id, created: false, error: null }
    const normalizedMatch = await findDisciplineByNormalizedName(supabase, trimmed)
    if (normalizedMatch) return { disciplineId: normalizedMatch.id, created: false, error: null }
    return { disciplineId: `__new__:${trimmed}`, created: true, error: null }
  }

  return { disciplineId: null, created: false, error: null }
}

export async function listDisciplinesForImportAction() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { data: null, error: "Usuário não autenticado" }

    // G2.14: aliases comprovados saem das opções/sugestões de mapeamento — a
    // matéria do arquivo vai para a canônica em vez de criar dado no alias.
    const [{ data, error }, aliasIds] = await Promise.all([
      supabase
        .from("disciplines")
        .select("id, name, area")
        .order("name")
        .limit(500),
      loadCatalogAliasIds(supabase),
    ])
    if (error) return { data: null, error: error.message }
    return { data: hideCatalogAliases(data ?? [], aliasIds), error: null }
  } catch (err) {
    return { data: null, error: (err as { message?: string }).message }
  }
}

// O slug legado continua aceito só para um cliente antigo não quebrar:
// normalizeOrigin o converte para "outra" / "Plataforma anterior".
const ALLOWED_ORIGIN_SOURCES: OriginSource[] = [
  "aprovado",
  LEGACY_EXTERNAL_ORIGIN_SLUG,
  "outra",
  "gran",
  "tec",
  "qconcursos",
]

function validateOriginPayload(origin: ImportOrigin | null): ImportOrigin | null {
  if (!origin || typeof origin !== "object") return null
  if (!ALLOWED_ORIGIN_SOURCES.includes(origin.source as OriginSource)) return null
  const normalized = normalizeOrigin(origin.source as OriginSource, origin.sourceName ?? "")
  return normalized
}

/**
 * Abre um lote de importação e persiste a origem da plataforma.
 * Retorna o id do lote, que identifica a importação nas sessões gravadas.
 */
export async function beginImportAction(
  origin: ImportOrigin,
  fileName: string | null,
  totalRows: number,
): Promise<{ success: boolean; importId?: string; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const normalized = validateOriginPayload(origin)
    if (!normalized) return { success: false, error: "Selecione a plataforma de origem." }

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const { data: batch, error } = await supabase
      .from("study_imports")
      .insert({
        user_id: user.id,
        source: normalized.source,
        source_name: normalized.sourceName,
        file_name: fileName ? fileName.slice(0, 200) : null,
        total_rows: Number.isFinite(totalRows) ? Math.max(0, Math.floor(totalRows)) : 0,
      })
      .select("id")
      .single()

    if (error || !batch)
      return {
        success: false,
        error: `Erro ao registrar origem: ${error?.message ?? "desconhecido"}`,
      }
    return { success: true, importId: batch.id }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro desconhecido." }
  }
}

/**
 * Prévia: calcula quantos registros serão novos, duplicados ou inválidos,
 * resolvendo disciplinas (sem criar nada).
 */
export async function previewImportAction(
  records: CompactRecord[],
  subjectMap: SubjectImportMap,
  origin: ImportOrigin,
): Promise<{ success: boolean; result?: ImportPreviewResult; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const normalized = validateOriginPayload(origin)
    if (!normalized) return { success: false, error: "Selecione a plataforma de origem." }

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const parsed = compactToRecords(records)
    const existingSet = await loadExistingFingerprints(supabase, user.id)

    const resolutionCache = new Map<string, string | null>()
    const seenInRun = new Set<string>()
    let newCount = 0
    let duplicateCount = 0
    let errorCount = 0
    let ignoredCount = 0
    const errors: string[] = []

    for (const record of parsed) {
      if (!record.startAt) {
        errorCount++
        continue
      }

      if (!record.subjectName) {
        errorCount++
        errors.push(`Registro sem disciplina em ${record.startAt} — será ignorado.`)
        continue
      }

      const config = subjectMap[record.subjectName] ?? { mode: "ignore" }
      if (config.mode === "ignore") {
        ignoredCount++
        continue
      }

      let disciplineId = resolutionCache.get(record.subjectName)
      if (disciplineId === undefined) {
        const resolved = await resolveSubjectDisciplineId(
          supabase,
          record.subjectName,
          config,
          false,
        )
        if (resolved.error) {
          errors.push(resolved.error)
          disciplineId = null
        } else {
          disciplineId = resolved.disciplineId
        }
        resolutionCache.set(record.subjectName, disciplineId)
      }
      if (disciplineId === null) {
        errorCount++
        continue
      }

      const finalFp = recordFingerprint(record, disciplineId, normalized.source)
      if (!finalFp) {
        errorCount++
        continue
      }

      if (existingSet.has(finalFp) || seenInRun.has(finalFp)) {
        duplicateCount++
        seenInRun.add(finalFp)
      } else {
        newCount++
        seenInRun.add(finalFp)
      }
    }

    return { success: true, result: { newCount, duplicateCount, errorCount, ignoredCount, errors } }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro desconhecido." }
  }
}

/**
 * Importa um lote de registros (<= MAX_RECORDS_PER_CHUNK). Cria disciplinas
 * pendentes ("create"), deduplica contra o histórico existente e o próprio lote,
 * e vincula as disciplinas ao usuário. A origem vem do lote (study_imports).
 */
export async function importHistoryChunkAction(
  records: CompactRecord[],
  subjectMap: SubjectImportMap,
  importId: string,
): Promise<{
  success: boolean
  result?: ImportChunkResult
  error?: string
  /** Fase A2: sucesso parcial — sessões gravadas, falha posterior como aviso. */
  warning?: string | null
}> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    if (typeof importId !== "string" || !importId) {
      return { success: false, error: "Importação não identificada." }
    }

    const { data: batch, error: batchError } = await supabase
      .from("study_imports")
      .select("id, source, source_name, created_at")
      .eq("id", importId)
      .eq("user_id", user.id)
      .maybeSingle()
    if (batchError || !batch) {
      return { success: false, error: "Importação não encontrada ou não pertence ao usuário." }
    }

    const parsed = compactToRecords(records).slice(0, MAX_RECORDS_PER_CHUNK)
    const existingSet = await loadExistingFingerprints(supabase, user.id)
    const seenInRun = new Set<string>()
    const resolutionCache = new Map<string, { disciplineId: string | null; created: boolean }>()

    const rows: Record<string, unknown>[] = []
    const usedDisciplineIds = new Set<string>()
    const createdSubjects = new Set<string>()
    const errorDetails: string[] = []
    let duplicates = 0

    for (const record of parsed) {
      if (!record.startAt || !record.subjectName) {
        errorDetails.push(record.startAt ? "Registro sem disciplina" : "Registro sem data")
        continue
      }

      let resolution = resolutionCache.get(record.subjectName)
      if (!resolution) {
        const config = subjectMap[record.subjectName] ?? { mode: "ignore" }
        const resolved = await resolveSubjectDisciplineId(
          supabase,
          record.subjectName,
          config,
          true,
        )
        resolution = { disciplineId: resolved.disciplineId, created: resolved.created }
        if (resolved.error) {
          errorDetails.push(resolved.error)
          continue
        }
        resolutionCache.set(record.subjectName, resolution)
      }

      const disciplineId = resolution.disciplineId
      if (disciplineId === null) {
        continue
      }

      const realDisciplineId = disciplineId.startsWith("__new__:")
        ? disciplineId.slice("__new__:".length)
        : disciplineId

      const finalFp = recordFingerprint(record, realDisciplineId, batch.source)
      if (!finalFp) {
        errorDetails.push("Fingerprint inválido")
        continue
      }
      if (existingSet.has(finalFp) || seenInRun.has(finalFp)) {
        duplicates++
        continue
      }
      seenInRun.add(finalFp)

      const durationMinutes =
        record.durationSeconds !== null ? Math.round(record.durationSeconds / 60) : null
      const detectedType: StudyType | null = detectStudyType(record.studyType)
      const studySource: StudySource = studyTypeToSource(detectedType)

      rows.push({
        user_id: user.id,
        discipline_id: realDisciplineId,
        study_source: studySource,
        study_type: detectedType,
        technique: null,
        started_at: record.startAt,
        finished_at: null,
        duration_minutes: durationMinutes,
        active_minutes: durationMinutes,
        paused_minutes: null,
        planned_minutes: null,
        completed: true,
        interrupted: false,
        notes: record.notes,
        origin_source: batch.source,
        origin_source_name: batch.source_name,
        origin_imported_at: batch.created_at,
        import_batch_id: importId,
        metadata: {
          importer: "1.0",
          imported_seconds: record.durationSeconds,
          imported_topic: record.topicName,
          questions_answered: record.questions,
          questions_correct: record.correctAnswers,
        },
      })

      usedDisciplineIds.add(realDisciplineId)
      if (resolution.created) createdSubjects.add(record.subjectName.trim())
    }

    let insertedHistoryIds: string[] = []
    let concurrentDuplicates = 0

    if (rows.length > 0) {
      const { data: inserted, error } = await supabase
        .from("study_history")
        .insert(rows)
        .select("id, discipline_id, duration_minutes, study_source")

      if (error) {
        // BUG CORRIGIDO (Fase 14): o dedupe em memoria acima (existingSet/
        // seenInRun) so enxerga o snapshot carregado no inicio desta
        // requisicao via loadExistingFingerprints — duas abas importando o
        // mesmo arquivo ao mesmo tempo podem ambas decidir "isto e novo" e
        // tentar inserir a mesma linha. Agora existe um indice unico parcial
        // no banco (study_history_import_fingerprint_idx, WHERE
        // import_batch_id IS NOT NULL, ver supabase/migrations/
        // 20260921_2_study_history_import_fingerprint_unique_idx.sql) que
        // rejeita essa segunda gravacao com erro 23505 (unique_violation).
        // Em vez de falhar a importacao inteira (que pode ter, no mesmo
        // lote, outras linhas legitimas e novas), refaz a gravacao linha a
        // linha quando o insert em lote esbarra nesse conflito, tratando
        // cada violacao de unicidade como duplicata (nao como erro) e
        // seguindo com as demais.
        if (error.code === "23505") {
          for (const row of rows) {
            const { data: singleInserted, error: singleError } = await supabase
              .from("study_history")
              .insert(row)
              .select("id, discipline_id, duration_minutes, study_source")
              .single()

            if (singleError) {
              if (singleError.code === "23505") {
                concurrentDuplicates++
                continue
              }
              // Fase A2: se linhas anteriores deste lote JÁ foram gravadas,
              // falhar a ação inteira faria repetir a importação; o erro
              // entra nos detalhes e o lote segue como sucesso parcial.
              // Sem nenhuma linha gravada, continua erro real (retry seguro).
              if (insertedHistoryIds.length === 0) {
                return { success: false, error: `Erro ao gravar histórico: ${singleError.message}` }
              }
              errorDetails.push(
                `Parte do lote não foi importada: ${singleError.message}. As sessões já gravadas foram mantidas; importe de novo só para tentar as restantes (as já gravadas são reconhecidas como duplicadas).`,
              )
              break
            }
            if (singleInserted) insertedHistoryIds.push(singleInserted.id)
          }
        } else {
          return { success: false, error: `Erro ao gravar histórico: ${error.message}` }
        }
      } else {
        insertedHistoryIds = (inserted || []).map((r) => r.id)
        // Sucesso só com linhas afetadas conferidas (Fase A2): se o banco
        // gravou menos linhas do que o lote tentado sem devolver erro, isso
        // aparece nos detalhes em vez de fingir importação completa.
        if (insertedHistoryIds.length !== rows.length) {
          errorDetails.push(
            `O banco confirmou ${insertedHistoryIds.length} de ${rows.length} sessões deste lote.`,
          )
        }
      }
    }

    // Fase A2: as sessões deste lote JÁ foram gravadas (ou eram todas
    // duplicadas) — falha posterior (ciclo, vínculo de disciplinas,
    // revalidação, cache) é aviso, nunca erro que faça reimportar o arquivo.
    const warnings: string[] = []

    // Um rebuild ao fim de cada chunk considera inclusive imports menores que um minuto.
    // A duração canônica vem de metadata.imported_seconds, não de duration_minutes.
    if (insertedHistoryIds.length > 0) {
      try {
        const cycleResult = await registerStudiesToCycleBatch()
        if (!cycleResult.success) {
          errorDetails.push(
            `Ciclo não atualizado neste lote: ${cycleResult.errors.join("; ") || "erro desconhecido"}`,
          )
        }
      } catch {
        errorDetails.push("Ciclo não atualizado neste lote.")
      }
    }

    if (usedDisciplineIds.size > 0) {
      try {
        const { error: linkError } = await supabase.from("user_disciplines").upsert(
          [...usedDisciplineIds].map((disciplineId) => ({
            user_id: user.id,
            target_id: null,
            discipline_id: disciplineId,
            status: "NOT_STARTED",
          })),
          { onConflict: "user_id,target_id,discipline_id", ignoreDuplicates: true },
        )
        if (linkError) {
          warnings.push(
            `Sessões importadas, mas as disciplinas não foram vinculadas: ${linkError.message}`,
          )
        }
      } catch {
        warnings.push("Sessões importadas, mas as disciplinas não foram vinculadas.")
      }
    }

    // Usa a mesma lista completa que a exclusão de importação já usava
    // (IMPORT_REVALIDATE_PATHS) — antes desta correção, o COMMIT de um
    // import (este fluxo) revalidava só 3 rotas, enquanto excluir um import
    // já revalidava 7 (incluindo /estatisticas, /planejamento, /ranking; a
    // antiga /dashboard/analytics saiu da lista na Fase G.1). Ou seja, importar um arquivo do Aprovado
    // podia deixar Estatísticas desatualizada, mas apagar a importação
    // corrigia — o caminho mais comum (importar) era o menos revalidado.
    try {
      for (const path of IMPORT_REVALIDATE_PATHS) revalidatePath(path)
      // Estatísticas também tem um cache de servidor de 5 min próprio (ver
      // statistics-center.action.ts) que revalidatePath não invalida.
      await invalidateStatisticsCenterCache(user.id)
    } catch {
      warnings.push("Sessões importadas, mas algumas telas podem demorar a atualizar.")
    }

    return {
      success: true,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
      result: {
        imported: insertedHistoryIds.length,
        duplicates: duplicates + concurrentDuplicates,
        errors: errorDetails.length,
        createdSubjects: [...createdSubjects],
        errorDetails,
      },
    }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro desconhecido." }
  }
}

export interface ImportBatchItem {
  id: string
  source: string
  sourceName: string
  fileName: string | null
  totalRows: number
  sessionCount: number
  createdAt: string
}

/**
 * Lista as importações do usuário autenticado com a contagem real de sessões
 * de cada lote (somente sessões importadas do próprio usuário).
 */
export async function listImportsAction(): Promise<{
  success: boolean
  data?: ImportBatchItem[]
  error?: string
}> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const { data: batches, error } = await supabase
      .from("study_imports")
      .select("id, source, source_name, file_name, total_rows, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(100)
    if (error) return { success: false, error: error.message }

    // Evita N+1: em vez de uma query de contagem por lote (até 100 round-trips
    // sequenciais), busca de uma só vez o import_batch_id de todas as sessões
    // do usuário pertencentes a algum desses lotes e conta em memória.
    const batchIds = (batches ?? []).map((batch) => batch.id)
    const countByBatch = new Map<string, number>()
    if (batchIds.length > 0) {
      // Fase F.1: paginado (antes 1 requisição cortada em 1.000 linhas → a
      // contagem de sessões por lote saía menor, e de forma arbitrária).
      // Erro → contagens zeradas, como antes.
      const { data: historyRows, error: countError } = await fetchAllRowsPaged<{ import_batch_id: string }>(
        (withCount) =>
          supabase
            .from("study_history")
            .select("import_batch_id", countOption(withCount))
            .eq("user_id", user.id)
            .in("import_batch_id", batchIds),
        [{ column: "id", ascending: true }],
      )
      for (const row of countError ? [] : historyRows) {
        const key = String(row.import_batch_id)
        countByBatch.set(key, (countByBatch.get(key) ?? 0) + 1)
      }
    }

    const items: ImportBatchItem[] = (batches ?? []).map((batch) => ({
      id: batch.id,
      source: batch.source === LEGACY_EXTERNAL_ORIGIN_SLUG ? "outra" : batch.source,
      sourceName: originDisplayName(batch.source as OriginSource, batch.source_name),
      fileName: batch.file_name,
      totalRows: batch.total_rows,
      sessionCount: countByBatch.get(String(batch.id)) ?? 0,
      createdAt: batch.created_at,
    }))
    return { success: true, data: items }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro desconhecido." }
  }
}

// Fase G.1: sem "/dashboard/analytics" (redireciona para /estatisticas).
const IMPORT_REVALIDATE_PATHS = [
  "/dashboard/history",
  "/dashboard",
  "/estatisticas",
  "/ranking",
  "/planejamento",
  "/ciclos",
]

/**
 * Exclui UM lote de importação e todas as suas sessões do usuário autenticado.
 * Sessões criadas manualmente ou de outros usuários nunca são tocadas (RLS).
 */
export async function deleteImportBatchAction(
  importId: string,
): Promise<{ success: boolean; deleted?: number; error?: string; warning?: string | null }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }
    if (typeof importId !== "string" || !importId) {
      return { success: false, error: "Importação não identificada." }
    }

    const { data: batch } = await supabase
      .from("study_imports")
      .select("id")
      .eq("id", importId)
      .eq("user_id", user.id)
      .maybeSingle()
    if (!batch) return { success: false, error: "Importação não encontrada." }

    const { count: existing } = await supabase
      .from("study_history")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("import_batch_id", importId)

    const { count, error: deleteError } = await supabase
      .from("study_history")
      .delete({ count: "exact" })
      .eq("user_id", user.id)
      .eq("import_batch_id", importId)
    if (deleteError) return { success: false, error: deleteError.message }

    // RLS bloqueia DELETE silenciosamente: se havia sessões e nenhuma foi apagada,
    // algo está errado (policy de DELETE ausente) — avisar em vez de fingir sucesso.
    if ((existing ?? 0) > 0 && (count ?? 0) === 0) {
      return {
        success: false,
        error:
          "A exclusão foi bloqueada pelo banco (permissão ausente). Execute a migration docs/ensure-import-delete.sql.",
      }
    }

    // Fase A2: as sessões do lote já foram apagadas acima. Se o registro do
    // lote não sair (erro ou nenhuma linha afetada), isso é sucesso parcial
    // com aviso quando havia sessões; sem sessões, nada foi excluído e o
    // erro continua honesto.
    const warnings: string[] = []
    const { data: deletedBatch, error: batchError } = await supabase
      .from("study_imports")
      .delete()
      .eq("id", importId)
      .eq("user_id", user.id)
      .select("id")
    if (batchError || !Array.isArray(deletedBatch) || deletedBatch.length === 0) {
      if ((count ?? 0) === 0) {
        return {
          success: false,
          deleted: 0,
          error: batchError?.message ?? "Importação não encontrada ou exclusão bloqueada pelo banco.",
        }
      }
      warnings.push(
        "Sessões da importação excluídas, mas o registro da importação não foi removido.",
      )
    }

    // BUG CRÍTICO CORRIGIDO: excluir um lote de importação apaga linhas reais de
    // study_history e, sem isto, o progresso/extra do ciclo continuava contando
    // estudos que não existem mais — o usuário precisava clicar em "Recalcular"
    // manualmente. Reconciliar aqui torna a exclusão de importações automaticamente
    // consistente, do mesmo jeito que a exclusão manual no Histórico.
    if ((count ?? 0) > 0) {
      try {
        const cycleResult = await registerStudiesToCycleBatch()
        if (!cycleResult.success) {
          warnings.push(
            `Importação excluída, mas o ciclo não foi atualizado: ${cycleResult.errors.join("; ") || "erro desconhecido"}`,
          )
        }
      } catch {
        warnings.push("Importação excluída, mas o ciclo não foi atualizado.")
      }
    }

    try {
      for (const path of IMPORT_REVALIDATE_PATHS) revalidatePath(path)
      await invalidateStatisticsCenterCache(user.id)
    } catch {
      warnings.push("Importação excluída, mas algumas telas podem demorar a atualizar.")
    }
    return {
      success: true,
      deleted: count ?? 0,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro desconhecido." }
  }
}

/**
 * Exclui TODAS as sessões importadas do usuário autenticado (e os lotes),
 * preservando estudos manuais, do cronômetro, planejamento e outros usuários.
 */
export async function deleteAllImportedAction(): Promise<{
  success: boolean
  deleted?: number
  error?: string
  warning?: string | null
}> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const { count: existing } = await supabase
      .from("study_history")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id)
      .not("import_batch_id", "is", null)

    const { count: existingBatches } = await supabase
      .from("study_imports")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id)

    const { count, error: deleteError } = await supabase
      .from("study_history")
      .delete({ count: "exact" })
      .eq("user_id", user.id)
      .not("import_batch_id", "is", null)
    if (deleteError) return { success: false, error: deleteError.message }

    if ((existing ?? 0) > 0 && (count ?? 0) === 0) {
      return {
        success: false,
        error:
          "A exclusão foi bloqueada pelo banco (permissão ausente). Execute a migration docs/ensure-import-delete.sql.",
      }
    }

    // Fase A2: as sessões importadas já foram apagadas acima. Falha ao
    // remover os registros dos lotes (erro ou menos linhas do que o
    // contado antes) é sucesso parcial com aviso quando havia sessões;
    // sem sessões e sem lotes removidos, nada foi excluído: erro honesto.
    const warnings: string[] = []
    const { data: deletedBatches, error: batchError } = await supabase
      .from("study_imports")
      .delete()
      .eq("user_id", user.id)
      .select("id")
    const deletedBatchCount = Array.isArray(deletedBatches) ? deletedBatches.length : 0
    if (batchError || deletedBatchCount < (existingBatches ?? 0)) {
      if ((count ?? 0) === 0 && deletedBatchCount === 0 && (existingBatches ?? 0) > 0) {
        return {
          success: false,
          deleted: 0,
          error: batchError?.message ?? "A exclusão das importações foi bloqueada pelo banco.",
        }
      }
      if ((existingBatches ?? 0) > 0) {
        warnings.push(
          "Dados importados excluídos, mas nem todos os registros de importação foram removidos.",
        )
      }
    }

    // Mesmo raciocínio de deleteImportBatchAction: apagar todas as sessões
    // importadas exige reconciliar o ciclo automaticamente, sem depender de
    // "Recalcular".
    if ((count ?? 0) > 0) {
      try {
        const cycleResult = await registerStudiesToCycleBatch()
        if (!cycleResult.success) {
          warnings.push(
            `Dados importados excluídos, mas o ciclo não foi atualizado: ${cycleResult.errors.join("; ") || "erro desconhecido"}`,
          )
        }
      } catch {
        warnings.push("Dados importados excluídos, mas o ciclo não foi atualizado.")
      }
    }

    try {
      for (const path of IMPORT_REVALIDATE_PATHS) revalidatePath(path)
      await invalidateStatisticsCenterCache(user.id)
    } catch {
      warnings.push("Dados importados excluídos, mas algumas telas podem demorar a atualizar.")
    }
    return {
      success: true,
      deleted: count ?? 0,
      warning: warnings.length > 0 ? warnings.join(" ") : null,
    }
  } catch (err) {
    return { success: false, error: (err as { message?: string }).message ?? "Erro desconhecido." }
  }
}
