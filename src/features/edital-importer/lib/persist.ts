import type { SupabaseClient } from "@supabase/supabase-js"

import { pickNextDisciplineColor } from "@/application/disciplines/discipline-color.service"
import { CatalogQuotaError, CatalogQuotaTracker } from "@/application/topic-catalog/catalog-quota.service"
import { canonicalDisciplineKey } from "@/domain/disciplines/discipline-naming"
import { validateCatalogName, type CatalogKind } from "@/domain/topic-catalog/catalog-quota"
import { sameNormalized } from "@/features/edital-importer/lib/normalize"

import type { EditalImportConfirmPayload } from "./types"

const MAX_DISCIPLINES = 200
const MAX_TOPICS_PER_DISCIPLINE = 500
const MAX_SUBTOPICS_PER_TOPIC = 300

/**
 * A3 (item 7): autor do import para cota/autoria do catálogo global.
 * Sem autor (chamadas legadas/testes) o comportamento é o anterior;
 * a action de import sempre passa o usuário real.
 */
export interface CatalogImportAuthor {
  userId: string
  /** Moderador/admin: isento da cota, autoria registrada mesmo assim. */
  exempt?: boolean
}

interface CatalogWriteContext {
  tracker: CatalogQuotaTracker | null
  authorId: string | null
}

/**
 * Antes de inserir linha global NOVA: valida conteúdo e confere a cota
 * (lança `CatalogQuotaError` se estourar — nada daquela linha é escrito;
 * o parcial anterior já criado é idempotente no retry). Nome de
 * disciplina do import usa o teto de 320 do payload (o teto de 120 é
 * da criação manual), por isso valida como "topic".
 */
function beforeCatalogCreate(
  ctx: CatalogWriteContext | undefined,
  kind: CatalogKind,
  name: string,
): void {
  const validation = validateCatalogName(kind === "discipline" ? "topic" : kind, name)
  if (!validation.ok) throw new Error(validation.error)
  ctx?.tracker?.beforeCreate(kind, validation.name)
}

function isMissingCreatedByError(error: { message?: string } | null): boolean {
  return !!error && /created_by|column|schema cache/.test(error.message ?? "")
}

/**
 * Backstop do banco (trigger A3): se a cota estourar no insert mesmo
 * após a conferência do tracker (corrida entre imports), o erro vira
 * `CatalogQuotaError` com mensagem para o aluno — nunca o genérico
 * "Falha ao resolver tópico global".
 */
function throwIfCatalogQuotaExceeded(
  error: { message?: string } | null,
  kind: CatalogKind,
): void {
  if (error && /catalog_quota_exceeded/.test(error.message ?? "")) {
    throw new CatalogQuotaError(
      kind,
      "Limite de criação no catálogo atingido. Nada mais foi importado; tente novamente mais tarde.",
    )
  }
}

function dateBRToISO(dateBR: string | undefined): string | null {
  if (!dateBR) return null
  const m = dateBR.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (!m) return null
  return `${m[3]}-${m[2]}-${m[1]}`
}

async function resolveDiscipline(
  supabase: SupabaseClient,
  name: string,
  known: { id: string; name: string }[],
  ctx?: CatalogWriteContext,
): Promise<{ id: string; isNew: boolean }> {
  const exact = known.find((d) => sameNormalized(d.name, name))
  if (exact) return { id: exact.id, isNew: false }

  // G1.1 (G-27): igualdade em `name_key` primeiro (indexada, sem limite de
  // página — elimina o teto de 500 do dedupe). `sameNormalized` delega à
  // mesma chave canônica do resto do sistema.
  const key = canonicalDisciplineKey(name.trim())
  try {
    const { data, error } = await supabase
      .from("disciplines")
      .select("id, name")
      .eq("name_key", key)
      .maybeSingle()
    if (!error && data) {
      known.push(data)
      return { id: data.id, isNew: false }
    }
  } catch {
    // Coluna ainda não existe → legado abaixo.
  }

  const { data: existing } = await supabase
    .from("disciplines")
    .select("id, name")
    .order("name")
    .limit(500)
  const found = existing?.find((d) => sameNormalized(d.name, name)) ?? null
  if (found) {
    known.push(found)
    return { id: found.id, isNew: false }
  }

  // A3: só linha genuinamente nova consome cota (dedupe acima não).
  beforeCatalogCreate(ctx, "discipline", name)
  const color = await pickNextDisciplineColor(supabase)
  const base: Record<string, unknown> = {
    name: name.trim(),
    area: "Geral",
    ...(color ? { color_hex: color } : {}),
  }
  const author = ctx?.authorId ? { created_by: ctx.authorId } : {}
  // Variantes: completa → sem created_by → legada sem name_key. Só desce
  // em erro de coluna ausente (migration pendente).
  const variants: Record<string, unknown>[] = [
    { ...base, name_key: key, ...author },
    { ...base, name_key: key },
    { ...base, ...author },
    base,
  ]
  for (const [index, payload] of variants.entries()) {
    const attempt = await supabase.from("disciplines").insert(payload).select("id, name").maybeSingle()
    if (!attempt.error && attempt.data) {
      known.push(attempt.data)
      return { id: attempt.data.id, isNew: true }
    }
    throwIfCatalogQuotaExceeded(attempt.error, "discipline")
    const missingColumn =
      attempt.error &&
      (isMissingCreatedByError(attempt.error) || /name_key|column|schema cache/.test(attempt.error.message ?? ""))
    if (!missingColumn || index === variants.length - 1) break
  }

  const { data: retry } = await supabase
    .from("disciplines")
    .select("id, name")
    .ilike("name", name)
    .order("name")
    .order("id")
    .limit(1)
    .maybeSingle()
  if (retry) {
    known.push(retry)
    return { id: retry.id, isNew: false }
  }

  throw new Error("Falha ao resolver disciplina global")
}

async function ensureTopic(
  supabase: SupabaseClient,
  disciplineId: string,
  title: string,
  known: { id: string; disciplineId: string; name: string }[],
  ctx?: CatalogWriteContext,
): Promise<string> {
  const exact = known.find(
    (t) => t.disciplineId === disciplineId && sameNormalized(t.name, title),
  )
  if (exact) return exact.id

  const { data: existing } = await supabase
    .from("topics")
    .select("id, discipline_id, name")
    .eq("discipline_id", disciplineId)
  const found = existing?.find((t) => sameNormalized(t.name, title)) ?? null
  if (found) {
    known.push({ id: found.id, disciplineId, name: found.name })
    return found.id
  }

  beforeCatalogCreate(ctx, "topic", title)
  const topicPayload: Record<string, unknown> = {
    discipline_id: disciplineId,
    name: title,
    ...(ctx?.authorId ? { created_by: ctx.authorId } : {}),
  }
  let { data: inserted, error: insertError } = await supabase
    .from("topics")
    .insert(topicPayload)
    .select("id, discipline_id, name")
    .maybeSingle()
  if (insertError && isMissingCreatedByError(insertError) && ctx?.authorId) {
    delete topicPayload["created_by"]
    ;({ data: inserted, error: insertError } = await supabase
      .from("topics")
      .insert(topicPayload)
      .select("id, discipline_id, name")
      .maybeSingle())
  }
  throwIfCatalogQuotaExceeded(insertError, "topic")
  if (inserted) {
    known.push({ id: inserted.id, disciplineId, name: inserted.name })
    return inserted.id
  }

  const { data: retry } = await supabase
    .from("topics")
    .select("id, discipline_id, name")
    .eq("discipline_id", disciplineId)
    .ilike("name", title)
    .order("name")
    .order("id")
    .limit(1)
    .maybeSingle()
  if (retry) {
    known.push({ id: retry.id, disciplineId, name: retry.name })
    return retry.id
  }

  throw new Error("Falha ao resolver tópico global")
}

async function ensureSubTopic(
  supabase: SupabaseClient,
  topicId: string,
  title: string,
  known: { id: string; topicId: string; name: string }[],
  ctx?: CatalogWriteContext,
): Promise<string> {
  const exact = known.find((s) => s.topicId === topicId && sameNormalized(s.name, title))
  if (exact) return exact.id

  const { data: existing } = await supabase
    .from("subtopics")
    .select("id, topic_id, name")
    .eq("topic_id", topicId)
  const found = existing?.find((s) => sameNormalized(s.name, title)) ?? null
  if (found) {
    known.push({ id: found.id, topicId, name: found.name })
    return found.id
  }

  beforeCatalogCreate(ctx, "subtopic", title)
  const subtopicPayload: Record<string, unknown> = {
    topic_id: topicId,
    name: title,
    ...(ctx?.authorId ? { created_by: ctx.authorId } : {}),
  }
  let { data: inserted, error: insertError } = await supabase
    .from("subtopics")
    .insert(subtopicPayload)
    .select("id, topic_id, name")
    .maybeSingle()
  if (insertError && isMissingCreatedByError(insertError) && ctx?.authorId) {
    delete subtopicPayload["created_by"]
    ;({ data: inserted, error: insertError } = await supabase
      .from("subtopics")
      .insert(subtopicPayload)
      .select("id, topic_id, name")
      .maybeSingle())
  }
  throwIfCatalogQuotaExceeded(insertError, "subtopic")
  if (inserted) {
    known.push({ id: inserted.id, topicId, name: inserted.name })
    return inserted.id
  }

  const { data: retry } = await supabase
    .from("subtopics")
    .select("id, topic_id, name")
    .eq("topic_id", topicId)
    .ilike("name", title)
    .order("name")
    .order("id")
    .limit(1)
    .maybeSingle()
  if (retry) {
    known.push({ id: retry.id, topicId, name: retry.name })
    return retry.id
  }

  throw new Error("Falha ao resolver subtópico global")
}

export interface ResolvedEditalStructure {
  name: string
  disciplineId: string
  topics: { title: string; topicId: string; subtopics: { title: string; subtopicId: string }[] }[]
}

/**
 * G1.2 (G-26) — Fase 1 do import: garante as linhas GLOBAIS de catálogo
 * (disciplines/topics/subtopics, dedupe-safe) SEM escrever dado de usuário.
 * Os writes de usuário vão na RPC `confirm_edital_import` (atômica).
 * Reutilizável e segura para retry: só cria o que ainda não existe.
 */
export async function ensureEditalCatalogRows(
  supabase: SupabaseClient,
  structure: EditalImportConfirmPayload["structure"],
  author?: CatalogImportAuthor,
): Promise<{ structure: ResolvedEditalStructure[]; newDisciplines: number }> {
  // A3: cota/autoria do catálogo global. Contagem indisponível para
  // usuário comum = recusa antes de escrever qualquer linha (fail-closed);
  // moderador/admin segue isento com autoria registrada.
  let ctx: CatalogWriteContext | undefined
  if (author) {
    const tracker = await CatalogQuotaTracker.load(supabase, author.userId, author.exempt ?? false)
    if (!tracker) {
      throw new Error(
        "Não foi possível verificar o limite do catálogo agora. Nada foi importado; tente novamente.",
      )
    }
    ctx = { tracker, authorId: author.userId }
  }
  try {
    return await ensureEditalCatalogRowsInner(supabase, structure, ctx)
  } finally {
    // Reservas do parcial já criado contam mesmo se a cota barrar no meio.
    await ctx?.tracker?.flush()
  }
}

async function ensureEditalCatalogRowsInner(
  supabase: SupabaseClient,
  structure: EditalImportConfirmPayload["structure"],
  ctx?: CatalogWriteContext,
): Promise<{ structure: ResolvedEditalStructure[]; newDisciplines: number }> {
  const disciplines = structure.slice(0, MAX_DISCIPLINES)
  const knownDisciplines: { id: string; name: string }[] = []
  const knownTopics: { id: string; disciplineId: string; name: string }[] = []
  const knownSubtopics: { id: string; topicId: string; name: string }[] = []
  let newDisciplines = 0

  const resolved: ResolvedEditalStructure[] = []

  for (const discipline of disciplines) {
    const name = discipline.name.trim()
    if (!name) continue
    const { id: disciplineId, isNew } = await resolveDiscipline(supabase, name, knownDisciplines, ctx)
    if (isNew) newDisciplines += 1

    const topics = discipline.topics.slice(0, MAX_TOPICS_PER_DISCIPLINE)
    const topicNodes: ResolvedEditalStructure["topics"] = []

    for (const topic of topics) {
      const title = topic.title.trim()
      if (!title) continue
      // Fase 2C (item 4): ctx também em tópicos/subtópicos — sem ele, a
      // importação criava linhas globais sem cota nem autoria (só a
      // disciplina passava pelo tracker).
      const topicId = await ensureTopic(supabase, disciplineId, title, knownTopics, ctx)
      const subtopics = (topic.subtopics ?? []).slice(0, MAX_SUBTOPICS_PER_TOPIC)
      const subNodes: { title: string; subtopicId: string }[] = []
      for (const sub of subtopics) {
        const subTitle = sub.title.trim()
        if (!subTitle) continue
        const subtopicId = await ensureSubTopic(supabase, topicId, subTitle, knownSubtopics, ctx)
        subNodes.push({ title: subTitle, subtopicId })
      }
      topicNodes.push({ title, topicId, subtopics: subNodes })
    }

    resolved.push({ name, disciplineId, topics: topicNodes })
  }

  return { structure: resolved, newDisciplines }
}

export interface ConfirmEditalRpcPayload {
  file_hash: string
  file_name: string
  edital: {
    name: string
    organizer: string | null
    position_name: string | null
    banca: string | null
    exam_date: string | null
    publication_date: string | null
    registration_date: string | null
    original_filename: string
    structure: unknown
  }
  links: {
    discipline_id: string
    discipline_name: string
    topics: { topic_id: string; title: string }[]
  }[]
}

/**
 * G1.2 (G-26) — monta o payload da RPC com os MESMOS limites do servidor
 * (espelha os caps da função; a RPC revalida e nunca confia no cliente).
 */
export function buildConfirmEditalPayload(input: {
  fileName: string
  fileHash: string
  metadata: EditalImportConfirmPayload["metadata"]
  structure: ResolvedEditalStructure[]
}): ConfirmEditalRpcPayload {
  const editalName =
    input.metadata.name?.trim() || input.fileName.replace(/\.(pdf|docx|txt)$/i, "") || "Edital importado"

  return {
    file_hash: input.fileHash,
    file_name: input.fileName.slice(0, 255),
    edital: {
      name: editalName.slice(0, 255),
      organizer: input.metadata.organizer?.slice(0, 120) ?? null,
      position_name: input.metadata.positionName?.slice(0, 120) ?? null,
      banca: input.metadata.banca?.slice(0, 120) ?? null,
      exam_date: dateBRToISO(input.metadata.examDate),
      publication_date: dateBRToISO(input.metadata.publicationDate),
      registration_date: dateBRToISO(input.metadata.registrationDate),
      original_filename: input.fileName.slice(0, 255),
      structure: input.structure as unknown as object,
    },
    links: input.structure.map((d) => ({
      discipline_id: d.disciplineId,
      discipline_name: d.name,
      topics: d.topics.map((t) => ({ topic_id: t.topicId, title: t.title })),
    })),
  }
}

// G1.2 (G-26): mergeCustomTopics foi absorvido pela RPC `confirm_edital_import`
// (passo 3, transacional). Removido para não manter um caminho paralelo sem
// atomicidade. O merge canônico do JS permanece documentado na RPC.
