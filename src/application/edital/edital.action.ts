"use server"

import { revalidatePath } from "next/cache"

import { pickNextDisciplineColor } from "@/application/disciplines/discipline-color.service"
import {
  canonicalDisciplineKey,
  isValidDisciplineDisplayName,
  normalizeDisciplineDisplay,
} from "@/domain/disciplines/discipline-naming"
import { createClient } from "@/infrastructure/supabase/server"
import { hideCatalogAliases, loadCatalogAliasIds } from "@/application/disciplines/discipline-aliases"
import {
  mergeTopicsForPersistence,
  parseMainStudySource,
} from "@/application/edital/edital-topics"
import { invalidateStatisticsCenterCache } from "@/application/study-analytics/statistics-center.action"

export async function addCustomDisciplineAction(
  name: string,
  targetId: string,
): Promise<{ success: boolean; data?: { id: string; name: string }; error?: string }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    // G1.1 (G-17/G-27): nome validado + resolução canônica. A linha global só
    // é criada quando o nome canônico é genuinamente novo.
    if (!isValidDisciplineDisplayName(name)) {
      return { success: false, error: "Nome da matéria é obrigatório." }
    }
    const discName = normalizeDisciplineDisplay(name)
    const discKey = canonicalDisciplineKey(discName)

    // 1. Procurar disciplina global (name_key primeiro, legado depois)
    let d: { id: string; name: string } | null = null
    try {
      const { data, error } = await supabase
        .from("disciplines")
        .select("id, name")
        .eq("name_key", discKey)
        .maybeSingle()
      if (!error && data) d = data
    } catch {
      // Coluna ainda não existe → legado abaixo.
    }
    if (!d) {
      const { data } = await supabase
        .from("disciplines")
        .select("id, name")
        .ilike("name", discName)
        .order("name")
        .order("id")
        .limit(1)
        .maybeSingle()
      d = data ?? null
    }

    // 2. Se não existe, cria global (com cor automática da paleta central)
    if (!d) {
      const color = await pickNextDisciplineColor(supabase)
      const base = { name: discName, area: "Geral", ...(color ? { color_hex: color } : {}) }
      const withKey = await supabase
        .from("disciplines")
        .insert({ ...base, name_key: discKey })
        .select("id, name")
        .maybeSingle()
      if (!withKey.error && withKey.data) {
        d = withKey.data
      } else {
        // Coluna ausente (pré-migration) ou corrida: tenta sem name_key e
        // resolve de novo antes de desistir.
        const legacy = await supabase.from("disciplines").insert(base).select("id, name").maybeSingle()
        if (!legacy.error && legacy.data) {
          d = legacy.data
        } else {
          const { data: retry } = await supabase
            .from("disciplines")
            .select("id, name")
            .ilike("name", discName)
            .order("name")
            .order("id")
            .limit(1)
            .maybeSingle()
          d = retry ?? null
        }
      }
    }

    if (!d) return { success: false, error: "Não foi possível resolver a matéria." }

    // P2-10: uma disciplina por concurso — duplicata por nome canônico é
    // bloqueada no SERVIDOR (nunca toast de sucesso em cima de ignoreDuplicates).
    const { data: existingRows, error: existingError } = await supabase
      .from("user_disciplines")
      .select("id, discipline_id, disciplines ( name )")
      .eq("user_id", user.id)
      .eq("target_id", targetId)
    if (existingError) return { success: false, error: "Não foi possível verificar as disciplinas existentes." }
    const alreadyExists = (existingRows ?? []).some((row: {
      discipline_id?: string | null
      disciplines?: { name?: string | null } | Array<{ name?: string | null }> | null
    }) => {
      if (row.discipline_id === d.id) return true
      const joined = Array.isArray(row.disciplines) ? row.disciplines[0] : row.disciplines
      return typeof joined?.name === "string" && canonicalDisciplineKey(joined.name) === discKey
    })
    if (alreadyExists) {
      return { success: false, error: "Esta disciplina já está cadastrada neste concurso." }
    }

    // 3. Adicionar ao user_disciplines
    const { error: udError } = await supabase.from("user_disciplines").insert({
      user_id: user.id,
      target_id: targetId,
      discipline_id: d.id,
      status: "NOT_STARTED",
      mastery_level: 0,
    })

    if (udError) return { success: false, error: "Erro ao vincular matéria ao seu perfil." }

    await invalidateStatisticsCenterCache(user.id)
    revalidatePath("/edital")
    revalidatePath("/disciplines")
    revalidatePath("/dashboard")
    revalidatePath("/planejamento")
    revalidatePath("/estatisticas")

    return { success: true, data: d }
  } catch {
    return { success: false, error: "Erro interno." }
  }
}

const TOPIC_MUTATION_PATHS = [
  "/edital",
  "/disciplines",
  "/dashboard",
  "/estatisticas",
  "/planejamento",
  "/conquistas",
] as const

async function revalidateTopicMutation(userId: string): Promise<void> {
  await invalidateStatisticsCenterCache(userId)
  for (const path of TOPIC_MUTATION_PATHS) revalidatePath(path)
}

export async function saveCustomTopicsAction(
  targetId: string,
  disciplineId: string,
  topics: Array<{ id?: string; title?: string; link?: string | null }>,
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    // 1. Buscar o target atual
    const { data: targetData } = await supabase
      .from("user_targets")
      .select("main_study_source")
      .eq("id", targetId)
      .eq("user_id", user.id)
      .single()

    if (!targetData) return { success: false, error: "Concurso não encontrado." }

    // P0-2: mesma fonte única do modal de Disciplinas — parse seguro
    // (JSON corrompido é erro honesto, nunca overwrite com `{}`) e merge
    // que preserva estatísticas/link dos tópicos existentes.
    const parsed = parseMainStudySource(targetData.main_study_source)
    if (!parsed.valid) {
      return { success: false, error: "Dados do concurso inválidos. Não foi possível salvar os tópicos." }
    }
    const meta: Record<string, unknown> = { ...parsed.meta }
    const customEdital = { ...parsed.customEdital }
    customEdital[disciplineId] = mergeTopicsForPersistence(
      customEdital[disciplineId] ?? [],
      topics.map((topic) => ({
        ...(typeof topic.id === "string" && topic.id ? { id: topic.id } : {}),
        title: typeof topic.title === "string" ? topic.title : "",
        ...(topic.link !== undefined ? { link: topic.link } : {}),
      })),
    )
    meta["customEdital"] = customEdital

    // 3. Salvar de volta
    const { error } = await supabase
      .from("user_targets")
      .update({ main_study_source: JSON.stringify(meta) })
      .eq("id", targetId)
      .eq("user_id", user.id)

    if (error) return { success: false, error: "Erro ao salvar tópicos." }

    await revalidateTopicMutation(user.id)
    return { success: true }
  } catch {
    return { success: false, error: "Erro interno." }
  }
}

/**
 * P0-2 — persiste os tópicos editados no modal de Disciplinas na MESMA fonte
 * do Edital (`user_targets.main_study_source.customEdital`).
 */
export async function saveDisciplineTopicsAction(
  disciplineId: string,
  topics: Array<{ id?: string; title: string; link?: string | null }>,
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }
    if (!disciplineId) return { success: false, error: "Disciplina inválida." }
    if (!Array.isArray(topics)) return { success: false, error: "Tópicos inválidos." }

    const { data: targetData, error: targetError } = await supabase
      .from("user_targets")
      .select("id, main_study_source")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle()
    if (targetError) return { success: false, error: "Não foi possível carregar o concurso ativo." }
    if (!targetData) return { success: false, error: "Nenhum concurso ativo." }

    const parsed = parseMainStudySource(targetData.main_study_source)
    if (!parsed.valid) {
      return { success: false, error: "Os dados do concurso estão corrompidos. Não foi possível salvar os tópicos." }
    }
    const meta: Record<string, unknown> = { ...parsed.meta }
    const customEdital = { ...parsed.customEdital }
    const merged = mergeTopicsForPersistence(customEdital[disciplineId] ?? [], topics)
    customEdital[disciplineId] = merged
    meta["customEdital"] = customEdital

    const { error } = await supabase
      .from("user_targets")
      .update({ main_study_source: JSON.stringify(meta) })
      .eq("id", targetData.id)
      .eq("user_id", user.id)
    if (error) return { success: false, error: "Erro ao salvar tópicos." }

    await revalidateTopicMutation(user.id)
    return { success: true }
  } catch {
    return { success: false, error: "Erro interno." }
  }
}

export async function searchDisciplinesAction(query: string) {
  try {
    const supabase = await createClient()
    const trimmed = query.trim()
    if (!trimmed) return { success: true, data: [] as string[] }
    // G1.1 (G-27): busca pelo display e pela chave canônica (mesma regra do
    // resolve/insert). name_key pode não existir ainda → fallback só display.
    const key = canonicalDisciplineKey(trimmed)
    // Sanitiza curingas/reservados do PostgREST antes de interpolar no .or().
    const safe = (s: string) => s.replace(/[%*,()"]/g, " ").trim()
    const safeName = safe(trimmed)
    const safeKey = safe(key)
    let rows: { id: string; name: string }[] | null = null
    // G2.14: aliases comprovados não aparecem como sugestão (a canônica sim).
    const aliasIdsPromise = loadCatalogAliasIds(supabase)
    try {
      const res = await supabase
        .from("disciplines")
        .select("id, name")
        .or(`name.ilike.%${safeName}%,name_key.ilike.%${safeKey}%`)
        .order("name")
        .order("id")
        .limit(10)
      if (!res.error) rows = res.data
    } catch {
      rows = null
    }
    if (rows === null) {
      const { data } = await supabase
        .from("disciplines")
        .select("id, name")
        .ilike("name", `%${trimmed}%`)
        .order("name")
        .order("id")
        .limit(10)
      rows = data ?? []
    }

    const aliasIds = await aliasIdsPromise
    return { success: true, data: hideCatalogAliases(rows ?? [], aliasIds).map((d) => d.name) }
  } catch {
    return { success: false, data: [] }
  }
}

export async function removeDisciplineAction(
  disciplineId: string,
  targetId: string,
): Promise<{ success: boolean; error?: string; activeCyclesWithDiscipline?: number }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const { error } = await supabase
      .from("user_disciplines")
      .delete()
      .eq("user_id", user.id)
      .eq("target_id", targetId)
      .eq("discipline_id", disciplineId)

    if (error) return { success: false, error: "Erro ao excluir matéria." }

    revalidatePath("/edital")
    revalidatePath("/dashboard")
    revalidatePath("/planejamento")

    // DECISAO DE PRODUTO (Fase 12 -> Fase 13, opcao A): Edital e Ciclo
    // continuam desacoplados de proposito. Remover uma disciplina do Edital
    // NUNCA apaga nada em study_cycle_items/study_cycle_sessions nem toca no
    // motor de ciclos (src/application/study-cycle/**,
    // src/domain/study-cycle/** permanecem intocados) - isso é so uma
    // consulta de leitura para avisar o usuário, nunca uma ação que muda o
    // Ciclo. Falha nesta checagem não pode derrubar a exclusão, que já
    // aconteceu com sucesso acima - por isso ela é best-effort.
    let activeCyclesWithDiscipline: number | undefined
    try {
      const { data: activeCycles } = await supabase
        .from("study_cycles")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "ACTIVE")

      if (activeCycles && activeCycles.length > 0) {
        const { data: matchingItems } = await supabase
          .from("study_cycle_items")
          .select("cycle_id")
          .eq("discipline_id", disciplineId)
          .in(
            "cycle_id",
            activeCycles.map((cycle) => cycle.id),
          )

        const distinctCycleIds = new Set((matchingItems || []).map((item) => item.cycle_id))
        activeCyclesWithDiscipline = distinctCycleIds.size
      } else {
        activeCyclesWithDiscipline = 0
      }
    } catch (warningCheckError) {
      console.error(
        "[removeDisciplineAction] falha ao verificar uso em ciclos ativos (não bloqueia a remoção):",
        warningCheckError,
      )
    }

    return {
      success: true,
      ...(activeCyclesWithDiscipline !== undefined ? { activeCyclesWithDiscipline } : {}),
    }
  } catch {
    return { success: false, error: "Erro interno." }
  }
}

export async function removeCustomTopicAction(
  targetId: string,
  disciplineId: string,
  topicId: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "Não autenticado." }

    const { data: targetData } = await supabase
      .from("user_targets")
      .select("main_study_source")
      .eq("id", targetId)
      .eq("user_id", user.id)
      .single()

    if (!targetData) return { success: false, error: "Concurso não encontrado." }

    const parsed = parseMainStudySource(targetData.main_study_source)
    if (!parsed.valid) {
      return { success: false, error: "Dados do concurso inválidos. Não foi possível salvar os tópicos." }
    }
    const meta: Record<string, unknown> = { ...parsed.meta }
    const customEdital = { ...parsed.customEdital }
    const current = customEdital[disciplineId]
    if (!current || !current.some((t) => t.id === topicId)) {
      return { success: false, error: "Tópico não encontrado." }
    }
    customEdital[disciplineId] = current
      .filter((t) => t.id !== topicId)
      .map((t, index) => ({ ...t, number: index + 1 }))
    meta["customEdital"] = customEdital

    const { error } = await supabase
      .from("user_targets")
      .update({ main_study_source: JSON.stringify(meta) })
      .eq("id", targetId)
      .eq("user_id", user.id)

    if (error) return { success: false, error: "Erro ao remover tópico." }

    await revalidateTopicMutation(user.id)
    return { success: true }
  } catch {
    return { success: false, error: "Erro interno." }
  }
}
