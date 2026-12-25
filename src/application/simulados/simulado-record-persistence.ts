import type { SupabaseClient } from "@supabase/supabase-js"

import type { SimuladoRecordInput } from "@/domain/simulados/types"

import { callFase2aRpc } from "./simulado-finalize"
import { isUuid, normalizeSimuladoRecordInput, type NormalizedSimuladoRecord } from "./simulado-record-validation"
import { computeNetScore, netAccuracyOf } from "./simulado-stats.service"

/**
 * G2.10 + Fase 2A item 1 — persistência dos simulados EXTERNOS (registro
 * manual), separada da Server Action para poder ser testada com um banco em
 * memória. Toda consulta filtra por `user_id` (o do servidor, nunca do
 * cliente) e por `mode` nulo (registro manual); a RLS
 * (`auth.uid() = user_id`) é a segunda barreira.
 *
 * Integridade transacional: o caminho correto é a RPC
 * `save_simulado_record_atomic` (migration 20261225_fase2a): criar grava
 * cabeçalho + matérias numa transação; editar trava a linha (FOR UPDATE),
 * confere o `updated_at` esperado (CAS) e substitui as matérias na mesma
 * transação — duas edições concorrentes não duplicam nem misturam matérias,
 * a segunda recebe conflito. Enquanto a migration não for aplicada, o
 * legado usa o mesmo CAS por `updated_at` no UPDATE do cabeçalho: quem perde
 * a corrida apaga as matérias que inseriu e recebe conflito, sem misturar.
 * Na corrida de criação idempotente (mesmo requestId), o sucesso só é
 * confirmado com o registro existindo E completo (matérias gravadas) — nunca
 * sobre um cabeçalho que o vencedor ainda pode desfazer.
 */

type Supabase = SupabaseClient

const UNIQUE_VIOLATION = "23505"

/**
 * Coluna inexistente: PGRST204 (PostgREST, coluna fora do schema cache) ou
 * 42703 (Postgres, undefined_column). É o erro de gravar max_score/
 * cutoff_score antes de a migração 20261222 ser aplicada.
 */
const MISSING_COLUMN_CODES = new Set(["PGRST204", "42703"])

function isMissingColumnError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "string" && MISSING_COLUMN_CODES.has(code)
}

/** Aviso honesto (padrão A2): gravou, mas máxima/corte ficaram de fora. */
const SCORE_COLUMNS_WARNING =
  "Simulado salvo, mas nota máxima/corte não foram gravados — migração pendente."

function hasScoreColumns(r: NormalizedSimuladoRecord): boolean {
  return (
    (r.maxScore !== null && r.maxScore !== undefined) ||
    (r.cutoffScore !== null && r.cutoffScore !== undefined)
  )
}

function buildPayload(
  userId: string,
  r: NormalizedSimuladoRecord,
  // Sem máxima/corte informados, as colunas são omitidas: salvar não
  // depende da migração. A edição força a inclusão só para LIMPAR valores
  // antigos (null/null sobre um registro que tinha máxima/corte).
  includeScoreColumns: boolean = hasScoreColumns(r),
  updatedAt: string = new Date().toISOString(),
) {
  // Pontuação líquida (regra CEBRASPE): calculada no servidor como fonte de verdade.
  const netScore =
    r.scoringRule === "CEBRASPE"
      ? computeNetScore({
          totalCorrect: r.totalCorrect,
          totalWrong: r.totalWrong,
          scoringRule: r.scoringRule,
          penaltyPerWrong: r.penaltyPerWrong,
        })
      : null
  return {
    user_id: userId,
    name: r.name,
    exam_name: r.examName,
    role_name: r.roleName,
    simulado_date: r.simuladoDate,
    source: r.source,
    source_custom: r.sourceCustom,
    exam_board: r.examBoard,
    total_questions: r.totalQuestions,
    total_correct: r.totalCorrect,
    total_wrong: r.totalWrong,
    total_blank: r.totalBlank,
    score_percentage: r.accuracy,
    time_spent_seconds: r.timeSpentSeconds,
    notes: r.notes,
    scoring_rule: r.scoringRule,
    penalty_per_wrong: r.penaltyPerWrong,
    net_score: netScore,
    net_percentage: netScore !== null ? netAccuracyOf(netScore, r.totalQuestions) : null,
    penalty_score: r.penaltyScore,
    ...(includeScoreColumns ? { max_score: r.maxScore ?? null, cutoff_score: r.cutoffScore ?? null } : {}),
    style: "Múltipla Escolha",
    status: "FINISHED",
    updated_at: updatedAt,
  }
}

function subjectRows(simuladoId: string, userId: string, r: NormalizedSimuladoRecord) {
  return r.subjects.map((s) => ({
    simulado_id: simuladoId,
    user_id: userId,
    discipline_id: s.disciplineId,
    discipline_name: s.disciplineName,
    questions_count: s.questionsCount,
    correct_count: s.correctCount,
    wrong_count: s.wrongCount,
    blank_count: s.blankCount,
    // Peso real informado (normalizado: ausente já virou 1 na validação).
    weight: s.weight ?? 1,
  }))
}

/** Simulado externo (registro manual) do próprio usuário — `mode` nulo. */
async function findOwnRecord(
  supabase: Supabase,
  userId: string,
  simuladoId: string,
): Promise<{ id: string; updated_at: string | null } | null> {
  const { data } = await supabase
    .from("simulados")
    .select("id, updated_at")
    .eq("id", simuladoId)
    .eq("user_id", userId)
    .is("mode", null)
    .maybeSingle()
  if (!data) return null
  const row = data as { id: string; updated_at?: unknown }
  return { id: row.id, updated_at: typeof row.updated_at === "string" ? row.updated_at : null }
}

/**
 * Fase 2A: a corrida idempotente só confirma com o registro existindo E
 * completo. Cabeçalho sem as matérias (vencedor ainda gravando, ou prestes a
 * desfazer o cabeçalho) não é sucesso — quem chamou recebe erro recuperável
 * e o reenvio cai no caminho de atualização, que completa o registro.
 */
async function recordIsComplete(
  supabase: Supabase,
  userId: string,
  simuladoId: string,
  expectedSubjects: number,
): Promise<boolean> {
  if (!(await findOwnRecord(supabase, userId, simuladoId))) return false
  if (expectedSubjects === 0) return true
  const { data, error } = await supabase
    .from("simulado_disciplines")
    .select("id")
    .eq("simulado_id", simuladoId)
    .eq("user_id", userId)
  return !error && Array.isArray(data) && data.length === expectedSubjects
}

/** Nome da RPC transacional criada pela migration da Fase 2A. */
export const SAVE_SIMULADO_RECORD_RPC = "save_simulado_record_atomic"

type SaveRecordAtomicResult =
  | { status: "saved" }
  | { status: "unavailable" }
  | { status: "conflict" }
  | { status: "not_found" }
  | { status: "unique" }
  | { status: "error" }

/**
 * Criar/editar registro manual numa transação só (RPC da Fase 2A).
 * `unavailable` = migration pendente (fallback legado com CAS).
 */
async function saveRecordAtomic(
  supabase: Supabase,
  userId: string,
  simuladoId: string,
  record: NormalizedSimuladoRecord,
  opts: { create: boolean; expectedUpdatedAt: string | null },
): Promise<SaveRecordAtomicResult> {
  const nowIso = new Date().toISOString()
  const rpc = await callFase2aRpc(supabase, SAVE_SIMULADO_RECORD_RPC, {
    p_user_id: userId,
    p_id: simuladoId,
    p_create: opts.create,
    p_expected_updated_at: opts.expectedUpdatedAt,
    // Com a RPC, as colunas max_score/cutoff_score existem (a própria
    // migration as garante): sempre enviar, inclusive para limpar (null).
    p_header: {
      ...buildPayload(userId, record, true, nowIso),
      id: simuladoId,
      ...(opts.create ? { created_at: nowIso } : {}),
    },
    p_subjects: subjectRows(simuladoId, userId, record),
  })
  if (rpc.status === "unavailable") return { status: "unavailable" }
  if (rpc.status === "error") {
    if ((rpc.error as { code?: unknown } | null)?.code === UNIQUE_VIOLATION) return { status: "unique" }
    console.error("[SIMULADO] Erro ao salvar registro manual (RPC):", rpc.error)
    return { status: "error" }
  }
  if (rpc.data === "saved") return { status: "saved" }
  if (rpc.data === "conflict") return { status: "conflict" }
  if (rpc.data === "not_found") return { status: "not_found" }
  return { status: "error" }
}

/**
 * Atualiza um registro existente sem janela de perda de dados: grava as
 * matérias NOVAS primeiro, depois o cabeçalho, e só então apaga as matérias
 * antigas. Antes era "apaga as antigas → insere as novas": se o insert
 * falhasse, o simulado ficava sem nenhuma matéria.
 */
export async function updateRecord(
  supabase: Supabase,
  userId: string,
  simuladoId: string,
  r: NormalizedSimuladoRecord,
): Promise<{ error: string | null; warning?: string; conflict?: boolean }> {
  const { data: oldRows, error: oldErr } = await supabase
    .from("simulado_disciplines")
    .select("id")
    .eq("simulado_id", simuladoId)
    .eq("user_id", userId)
  if (oldErr) return { error: "Não foi possível atualizar o simulado. Tente novamente." }
  const oldIds = (oldRows ?? []).map((row) => (row as { id: string }).id)

  // Máxima/corte: com valores informados, as colunas vão no payload. Sem
  // valores, só vão se o registro antigo TINHA máxima/corte (limpar de
  // verdade, gravando null) — sem isso, salvar nem depende da migração.
  // Coluna inexistente nessa leitura = migração pendente e, portanto,
  // nenhum valor antigo para limpar.
  // Fase 2A: o `updated_at` lido aqui é o CAS da edição — o UPDATE do
  // cabeçalho só grava se ninguém editou no meio do caminho. É o que impede
  // duas edições concorrentes de misturarem as matérias no legado.
  let includeScoreColumns = hasScoreColumns(r)
  let expectedUpdatedAt: string | null = null
  {
    const readHeader = (cols: string) =>
      supabase
        .from("simulados")
        .select(cols)
        .eq("id", simuladoId)
        .eq("user_id", userId)
        .is("mode", null)
        .maybeSingle()
    let { data: oldHeader, error: oldHeaderErr } = await readHeader(
      "updated_at, max_score, cutoff_score",
    )
    if (oldHeaderErr && isMissingColumnError(oldHeaderErr)) {
      // Migração da nota ponderada pendente: sem colunas de máxima/corte,
      // mas o CAS por updated_at continua valendo.
      const retry = await readHeader("updated_at")
      oldHeader = retry.data
      oldHeaderErr = retry.error
    }
    if (oldHeaderErr) {
      return { error: "Não foi possível atualizar o simulado. Nada foi alterado." }
    }
    if (!oldHeader) return { error: "Simulado não encontrado." }
    const old = oldHeader as {
      updated_at?: unknown
      max_score?: unknown
      cutoff_score?: unknown
    }
    expectedUpdatedAt = typeof old.updated_at === "string" ? old.updated_at : null
    if (!includeScoreColumns) {
      includeScoreColumns =
        (old.max_score !== null && old.max_score !== undefined) ||
        (old.cutoff_score !== null && old.cutoff_score !== undefined)
    }
  }
  // O novo updated_at precisa ser diferente do esperado, senão o CAS da
  // edição concorrente (que leu o mesmo valor) também casaria.
  const nowMs = Date.now()
  const expectedMs = expectedUpdatedAt ? new Date(expectedUpdatedAt).getTime() : NaN
  const newUpdatedAt = new Date(
    Number.isNaN(expectedMs) ? nowMs : Math.max(nowMs, expectedMs + 1),
  ).toISOString()

  let newIds: string[] = []
  const rows = subjectRows(simuladoId, userId, r)
  if (rows.length > 0) {
    const { data: inserted, error: insErr } = await supabase.from("simulado_disciplines").insert(rows).select("id")
    newIds = (inserted ?? []).map((row) => (row as { id: string }).id)
    // A2 frente 5: insert parcial das matérias novas não segue como se
    // estivesse tudo gravado — desfaz o que entrou e avisa.
    if (insErr || newIds.length !== rows.length) {
      if (newIds.length > 0) {
        await supabase.from("simulado_disciplines").delete().in("id", newIds).eq("user_id", userId)
      }
      return { error: "Não foi possível salvar as matérias. Nada foi alterado." }
    }
  }

  const updateHeader = (includeScore: boolean) => {
    const query = supabase
      .from("simulados")
      .update(buildPayload(userId, r, includeScore, newUpdatedAt))
      .eq("id", simuladoId)
      .eq("user_id", userId)
      .is("mode", null)
    // CAS: só grava sobre a versão que esta edição leu.
    const cas =
      expectedUpdatedAt === null
        ? query.is("updated_at", null)
        : query.eq("updated_at", expectedUpdatedAt)
    return cas.select("id")
  }
  let { data: updatedHeader, error: updErr } = await updateHeader(includeScoreColumns)
  let scoreWarning: string | undefined
  if (updErr && includeScoreColumns && hasScoreColumns(r) && isMissingColumnError(updErr)) {
    // Migração pendente: repete SEM máxima/corte (as matérias novas já
    // gravadas continuam valendo; nada duplica) e avisa com honestidade.
    const retry = await updateHeader(false)
    updatedHeader = retry.data
    updErr = retry.error
    if (!updErr && updatedHeader && updatedHeader.length > 0) scoreWarning = SCORE_COLUMNS_WARNING
  } else if (updErr && includeScoreColumns && !hasScoreColumns(r) && isMissingColumnError(updErr)) {
    // Limpeza de valores antigos sem as colunas no banco: não há o que
    // limpar (a leitura acima só achou valores se as colunas existem),
    // então repete sem elas, sem aviso.
    const retry = await updateHeader(false)
    updatedHeader = retry.data
    updErr = retry.error
  }
  // Zero linhas: o registro sumiu entre a conferência e a gravação.
  // Sem esta checagem, as matérias antigas eram apagadas e a resposta
  // era sucesso de uma atualização que não aconteceu.
  if (updErr || !updatedHeader || updatedHeader.length === 0) {
    // Desfaz as matérias desta edição: quem venceu a corrida fica com as
    // matérias dele, sem mistura com as nossas.
    if (newIds.length > 0) {
      await supabase.from("simulado_disciplines").delete().in("id", newIds).eq("user_id", userId)
    }
    if (updErr) {
      return { error: "Não foi possível atualizar o simulado. Nada foi alterado." }
    }
    // Zero linhas com o registro existindo = outra edição gravou primeiro
    // (CAS). Sumiu de verdade = não encontrado.
    if (await findOwnRecord(supabase, userId, simuladoId)) {
      return {
        error:
          "Este simulado foi alterado em outra tela enquanto você editava. Recarregue e tente novamente.",
        conflict: true,
      }
    }
    return { error: "Simulado não encontrado." }
  }

  if (oldIds.length > 0) {
    const { data: deletedOld, error: delErr } = await supabase
      .from("simulado_disciplines")
      .delete()
      .in("id", oldIds)
      .eq("user_id", userId)
      .select("id")
    if (delErr || !deletedOld || deletedOld.length !== oldIds.length) {
      // Sucesso parcial pós-escrita: o simulado JÁ foi atualizado, então
      // é warning — erro aqui faria o usuário salvar de novo achando que
      // nada gravou (e duplicar matérias).
      return {
        error: null,
        warning: [
          scoreWarning,
          "Simulado atualizado, mas as matérias antigas não puderam ser removidas e podem aparecer duplicadas.",
        ]
          .filter(Boolean)
          .join(" "),
      }
    }
  }
  return { error: null, ...(scoreWarning !== undefined ? { warning: scoreWarning } : {}) }
}

export async function saveSimuladoRecord(
  supabase: Supabase,
  userId: string,
  input: SimuladoRecordInput,
  todayKey: string,
): Promise<{ data: { id: string } | null; error: string | null; warning?: string }> {
  const normalized = normalizeSimuladoRecordInput(input, todayKey)
  if (!normalized.ok) return { data: null, error: normalized.error }
  const record = normalized.value

  // Matérias com id precisam existir no catálogo visível ao usuário (RLS de
  // `disciplines`); o nome gravado é o do catálogo, não o digitado.
  const ids = record.subjects.map((s) => s.disciplineId).filter((id): id is string => id !== null)
  if (ids.length > 0) {
    const { data: found, error: discErr } = await supabase.from("disciplines").select("id, name").in("id", ids)
    if (discErr) return { data: null, error: "Não foi possível conferir as matérias. Tente novamente." }
    const names = new Map((found ?? []).map((d) => [d.id as string, d.name as string]))
    const missing = record.subjects.find((s) => s.disciplineId !== null && !names.has(s.disciplineId))
    if (missing) return { data: null, error: `A matéria "${missing.disciplineName}" não foi encontrada no catálogo.` }
    record.subjects = record.subjects.map((s) =>
      s.disciplineId !== null ? { ...s, disciplineName: names.get(s.disciplineId) ?? s.disciplineName } : s,
    )
  }

  // Editar um registro existente (edição explícita ou reenvio idempotente):
  // RPC transacional com lock + CAS; legado com CAS por updated_at. Na
  // edição explícita, conflito é erro para o usuário recarregar; no reenvio
  // do mesmo formulário, conflito com o registro completo é confirmação
  // idempotente (o outro envio já gravou este mesmo formulário).
  const updateExisting = async (
    simuladoId: string,
    expectedUpdatedAt: string | null,
    idempotentResend: boolean,
  ): Promise<{ data: { id: string } | null; error: string | null; warning?: string }> => {
    const atomic = await saveRecordAtomic(supabase, userId, simuladoId, record, {
      create: false,
      expectedUpdatedAt,
    })
    if (atomic.status === "saved") return { data: { id: simuladoId }, error: null }
    if (atomic.status === "not_found") return { data: null, error: "Simulado não encontrado." }
    if (atomic.status === "error" || atomic.status === "unique") {
      return { data: null, error: "Não foi possível atualizar o simulado. Nada foi alterado." }
    }
    if (atomic.status === "conflict") {
      if (
        idempotentResend &&
        (await recordIsComplete(supabase, userId, simuladoId, record.subjects.length))
      ) {
        return { data: { id: simuladoId }, error: null }
      }
      return {
        data: null,
        error:
          "Este simulado foi alterado em outra tela enquanto você editava. Recarregue e tente novamente.",
      }
    }
    // unavailable: migration pendente, caminho legado com CAS.
    const updated = await updateRecord(supabase, userId, simuladoId, record)
    if (updated.error) {
      if (
        updated.conflict &&
        idempotentResend &&
        (await recordIsComplete(supabase, userId, simuladoId, record.subjects.length))
      ) {
        return { data: { id: simuladoId }, error: null }
      }
      return { data: null, error: updated.error }
    }
    return {
      data: { id: simuladoId },
      error: null,
      ...(updated.warning !== undefined ? { warning: updated.warning } : {}),
    }
  }

  // ── EDITAR ───────────────────────────────────────────────────────────
  if (input.id) {
    const existing = isUuid(input.id) ? await findOwnRecord(supabase, userId, input.id) : null
    if (!existing) return { data: null, error: "Simulado não encontrado." }
    return updateExisting(input.id, existing.updated_at, false)
  }

  // ── CRIAR (idempotente por requestId) ────────────────────────────────
  const requestId = isUuid(input.requestId) ? input.requestId : null
  if (requestId) {
    const existing = await findOwnRecord(supabase, userId, requestId)
    if (existing) {
      // Reenvio do mesmo formulário: atualiza com os valores mais recentes.
      return updateExisting(requestId, existing.updated_at, true)
    }
  }

  // Criar pela RPC: cabeçalho + matérias numa transação só. Sem requestId, o
  // id é gerado aqui (a RPC precisa dele para gravar as matérias juntas).
  const atomicId = requestId ?? crypto.randomUUID()
  const atomic = await saveRecordAtomic(supabase, userId, atomicId, record, {
    create: true,
    expectedUpdatedAt: null,
  })
  if (atomic.status === "saved") return { data: { id: atomicId }, error: null }
  if (atomic.status === "unique") {
    // Corrida com um reenvio simultâneo do mesmo formulário: o outro venceu.
    // Só confirma com o registro existindo E completo (Fase 2A) — cabeçalho
    // pela metade não é sucesso; o reenvio completa pelo caminho de edição.
    if (await recordIsComplete(supabase, userId, atomicId, record.subjects.length)) {
      return { data: { id: atomicId }, error: null }
    }
    return {
      data: null,
      error: "Este simulado ainda está sendo registrado. Tente novamente em instantes.",
    }
  }
  if (atomic.status !== "unavailable") {
    return { data: null, error: "Erro ao registrar simulado. Tente novamente." }
  }

  const insertHeader = (includeScore: boolean) =>
    supabase
      .from("simulados")
      .insert({
        ...buildPayload(userId, record, includeScore),
        ...(requestId ? { id: requestId } : {}),
        created_at: new Date().toISOString(),
      })
      .select("id")
      .single()
  let { data: created, error: createErr } = await insertHeader(hasScoreColumns(record))
  let scoreWarning: string | undefined
  if (createErr && hasScoreColumns(record) && isMissingColumnError(createErr)) {
    // Migração pendente: a primeira tentativa não gravou nada, então
    // repetir sem máxima/corte (mesmo requestId) não duplica o registro.
    const retry = await insertHeader(false)
    created = retry.data
    createErr = retry.error
    if (!createErr && created) scoreWarning = SCORE_COLUMNS_WARNING
  }
  if (createErr || !created) {
    // Corrida com um reenvio simultâneo do mesmo formulário: o outro venceu.
    // Fase 2A: só confirma com o registro existindo E completo — se o
    // vencedor ainda está gravando as matérias (ou vai desfazer o
    // cabeçalho), confirmar aqui seria sucesso falso.
    if (
      requestId &&
      (createErr as { code?: string } | null)?.code === UNIQUE_VIOLATION &&
      (await recordIsComplete(supabase, userId, requestId, record.subjects.length))
    ) {
      return { data: { id: requestId }, error: null }
    }
    return { data: null, error: "Erro ao registrar simulado. Tente novamente." }
  }
  const simuladoId = created.id as string

  const rows = subjectRows(simuladoId, userId, record)
  if (rows.length > 0) {
    const { data: insertedSubjects, error: subjectsErr } = await supabase
      .from("simulado_disciplines")
      .insert(rows)
      .select("id")
    if (subjectsErr || !insertedSubjects || insertedSubjects.length !== rows.length) {
      // Desfaz o cabeçalho: um registro sem as matérias informadas não é salvo
      // pela metade, e o reenvio (mesmo requestId) cria tudo de novo.
      const { data: rolledBack } = await supabase
        .from("simulados")
        .delete()
        .eq("id", simuladoId)
        .eq("user_id", userId)
        .select("id")
      const rollbackNote =
        rolledBack && rolledBack.length > 0
          ? ""
          : " Um registro incompleto pode ter ficado na lista; exclua-o antes de tentar de novo."
      return {
        data: null,
        error: `Erro ao salvar as matérias. O simulado não foi registrado; tente novamente.${rollbackNote}`,
      }
    }
  }

  return {
    data: { id: simuladoId },
    error: null,
    ...(scoreWarning !== undefined ? { warning: scoreWarning } : {}),
  }
}

/** Exclui só o próprio registro manual. Nada removido = "não encontrado". */
export async function deleteSimuladoRecord(
  supabase: Supabase,
  userId: string,
  simuladoId: string,
): Promise<{ error: string | null }> {
  if (!isUuid(simuladoId)) return { error: "Simulado não encontrado." }
  const { data: removed, error } = await supabase
    .from("simulados")
    .delete()
    .eq("id", simuladoId)
    .eq("user_id", userId)
    .is("mode", null)
    .select("id")
  if (error) return { error: "Não foi possível excluir o simulado." }
  if (!Array.isArray(removed) || removed.length === 0) return { error: "Simulado não encontrado." }
  return { error: null }
}
