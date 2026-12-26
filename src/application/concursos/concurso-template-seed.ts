/**
 * P4 — semeadura das disciplinas de um modelo de concurso.
 *
 * Ao criar um concurso pelo catálogo (ex.: PRF), as disciplinas do modelo
 * nascem vinculadas SOMENTE ao concurso novo (`user_disciplines.target_id`
 * = concurso criado), zeradas (`NOT_STARTED`, domínio 0). Os tópicos do
 * modelo (quando cadastrados com fonte) são semeados à parte, no
 * `customEdital` deste concurso (`concurso-template-topics.ts`). Nada é
 * copiado de outro concurso: disciplinas com o mesmo
 * nome em concursos diferentes são vínculos distintos sobre a mesma linha
 * global (`disciplines`), e o progresso do edital continua escopado ao
 * concurso ativo (P0/data-scope). Totais de tempo/questões seguem o escopo
 * do usuário definido na P0 — o que nasce zerado é o progresso do edital.
 */

import { type SupabaseClient } from "@supabase/supabase-js"

import { pickNextDisciplineColor } from "@/application/disciplines/discipline-color.service"
import {
  resolveTemplateDisciplines,
  type ConcursoTemplate,
  type ConcursoTemplateDiscipline,
} from "@/domain/concursos/concurso-catalog"
import {
  canonicalDisciplineKey,
  normalizeDisciplineDisplay,
} from "@/domain/disciplines/discipline-naming"

interface DisciplineRef {
  id: string
  name: string
}

function isMissingColumnError(error: unknown, column: string): boolean {
  const message =
    error instanceof Error
      ? error.message
      : String((error as { message?: unknown })?.message ?? error)
  return message.includes(column) || message.includes("column") || message.includes("schema cache")
}

/**
 * Resolve a disciplina global pelo nome canônico (mesma regra G1.1/G-27 de
 * `discipline-actions`): `name_key` primeiro, legado depois. Nunca cria
 * duplicata por caixa/espaço/hífen/acento.
 */
async function findDisciplineByName(
  supabase: SupabaseClient,
  rawName: string,
): Promise<DisciplineRef | null> {
  const display = normalizeDisciplineDisplay(rawName)
  if (!display) return null
  const key = canonicalDisciplineKey(display)

  try {
    const { data, error } = await supabase
      .from("disciplines")
      .select("id, name")
      .eq("name_key", key)
      .maybeSingle()
    if (!error && data) return data as DisciplineRef
    if (error && !isMissingColumnError(error, "name_key")) {
      console.error("[template-seed] name_key lookup falhou:", error)
    }
  } catch {
    // Coluna ainda não existe (migration pendente) → legado abaixo.
  }

  const { data: exact } = await supabase
    .from("disciplines")
    .select("id, name")
    .ilike("name", display)
    .order("name")
    .order("id")
    .limit(1)
    .maybeSingle()
  if (exact) return exact as DisciplineRef

  const { data: candidates } = await supabase
    .from("disciplines")
    .select("id, name")
    .order("name")
    .limit(500)
  const found = (candidates ?? []).find(
    (d) => canonicalDisciplineKey((d as DisciplineRef).name) === key,
  )
  return (found as DisciplineRef | undefined) ?? null
}

/** Cria a linha global quando o nome canônico é genuinamente novo. */
async function insertGlobalDiscipline(
  supabase: SupabaseClient,
  displayName: string,
): Promise<DisciplineRef | null> {
  const key = canonicalDisciplineKey(displayName)
  const color = await pickNextDisciplineColor(supabase)
  const base: Record<string, unknown> = {
    name: displayName,
    area: "Geral",
    ...(color ? { color_hex: color } : {}),
  }

  const withKey = await supabase
    .from("disciplines")
    .insert({ ...base, name_key: key })
    .select("id, name")
    .maybeSingle()
  if (!withKey.error && withKey.data) return withKey.data as DisciplineRef
  if (withKey.error && !isMissingColumnError(withKey.error, "name_key")) {
    const existing = await findDisciplineByName(supabase, displayName)
    if (existing) return existing
    console.error("[template-seed] insert falhou:", withKey.error)
    return null
  }

  const legacy = await supabase.from("disciplines").insert(base).select("id, name").maybeSingle()
  if (!legacy.error && legacy.data) return legacy.data as DisciplineRef
  return findDisciplineByName(supabase, displayName)
}

export interface TemplateSeedRow {
  user_id: string
  target_id: string
  discipline_id: string
  status: "NOT_STARTED"
  mastery_level: 0
}

/**
 * Vínculos a criar para o concurso novo: um por disciplina do modelo,
 * todos escopados ao `targetId` novo e zerados. Função pura (testável):
 * semear a PRF e a Receita gera conjuntos disjuntos por `target_id`,
 * mesmo quando compartilham a mesma disciplina global.
 */
export function buildTemplateSeedRows(
  userId: string,
  targetId: string,
  disciplines: Array<ConcursoTemplateDiscipline & { disciplineId: string }>,
): TemplateSeedRow[] {
  return disciplines.map((d) => ({
    user_id: userId,
    target_id: targetId,
    discipline_id: d.disciplineId,
    status: "NOT_STARTED" as const,
    mastery_level: 0 as const,
  }))
}

export interface TemplateSeedResult {
  seeded: number
  /** Disciplinas do modelo que não puderam ser vinculadas. */
  failed: string[]
  /**
   * Vínculos resolvidos (nome do modelo → id global), para o seed de
   * tópicos gravar no `customEdital` sob a disciplina certa.
   */
  disciplines: Array<ConcursoTemplateDiscipline & { disciplineId: string }>
}

/**
 * Semeia as disciplinas do modelo no concurso recém-criado. Idempotente:
 * o upsert ignora vínculos já existentes (UNIQUE user+target+discipline),
 * então repetir não duplica nem apaga progresso. Falha parcial é
 * reportada em `failed` — nunca vira sucesso silencioso.
 */
export async function seedTemplateDisciplines(
  supabase: SupabaseClient,
  userId: string,
  targetId: string,
  template: ConcursoTemplate,
  foreignLanguageChoice?: unknown,
): Promise<TemplateSeedResult> {
  const resolved = resolveTemplateDisciplines(template, foreignLanguageChoice)
  const withIds: Array<ConcursoTemplateDiscipline & { disciplineId: string }> = []
  const failed: string[] = []

  // Busca em paralelo (14 consultas sequenciais estourariam o timeout da
  // tela); criação das linhas globais que faltam segue sequencial para a
  // escolha de cor não repetir entre disciplinas novas.
  const existingRefs = await Promise.all(
    resolved.map((discipline) => findDisciplineByName(supabase, discipline.name)),
  )
  for (const [index, discipline] of resolved.entries()) {
    const ref =
      existingRefs[index] ?? (await insertGlobalDiscipline(supabase, discipline.name))
    if (!ref) {
      failed.push(discipline.name)
      continue
    }
    withIds.push({ ...discipline, disciplineId: ref.id })
  }

  if (withIds.length === 0) return { seeded: 0, failed, disciplines: [] }

  const { error } = await supabase
    .from("user_disciplines")
    .upsert(buildTemplateSeedRows(userId, targetId, withIds), {
      onConflict: "user_id,target_id,discipline_id",
      ignoreDuplicates: true,
    })

  if (error) {
    console.error("[template-seed] upsert de vínculos falhou:", error)
    return {
      seeded: 0,
      failed: [...failed, ...withIds.map((d) => d.name)],
      disciplines: [],
    }
  }

  // Nome exibido diferente do global (Língua Estrangeira (Inglês)) vai no
  // vínculo DESTE concurso. Sem a coluna `custom_name` (migration
  // pendente), a disciplina continua vinculada com o nome global e a
  // escolha fica registrada no meta do concurso.
  for (const discipline of withIds) {
    if (discipline.displayName === discipline.name) continue
    const { error: nameError } = await supabase
      .from("user_disciplines")
      .update({ custom_name: discipline.displayName })
      .eq("user_id", userId)
      .eq("target_id", targetId)
      .eq("discipline_id", discipline.disciplineId)
    if (nameError && !isMissingColumnError(nameError, "custom_name")) {
      console.error("[template-seed] custom_name falhou:", nameError)
    }
  }

  return { seeded: withIds.length, failed, disciplines: withIds }
}

/**
 * Troca Inglês/Espanhol de um concurso já criado: atualiza só o nome
 * exibido do vínculo da Língua Estrangeira NESTE concurso. A disciplina
 * continua sendo uma só; sessões e progresso não são tocados.
 */
export async function updateTemplateForeignLanguageDisplay(
  supabase: SupabaseClient,
  userId: string,
  targetId: string,
  template: ConcursoTemplate,
  foreignLanguageChoice: unknown,
): Promise<boolean> {
  const discipline = resolveTemplateDisciplines(template, foreignLanguageChoice).find(
    (d) => d.name === template.foreignLanguageDiscipline,
  )
  if (!discipline) return false
  const ref = await findDisciplineByName(supabase, discipline.name)
  if (!ref) return false
  const { error } = await supabase
    .from("user_disciplines")
    .update({ custom_name: discipline.displayName })
    .eq("user_id", userId)
    .eq("target_id", targetId)
    .eq("discipline_id", ref.id)
  if (error) {
    if (!isMissingColumnError(error, "custom_name")) {
      console.error("[template-seed] troca de idioma falhou:", error)
    }
    return false
  }
  return true
}
