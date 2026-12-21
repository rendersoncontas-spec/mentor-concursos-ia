"use server"

import { revalidatePath } from "next/cache"

import { getEffectiveUserId } from "@/application/admin/auth-guard"
import { pickNextDisciplineColor } from "@/application/disciplines/discipline-color.service"
import {
  canonicalDisciplineKey,
  normalizeDisciplineDisplay,
} from "@/domain/disciplines/discipline-naming"
import { finiteOrNull, isUuid } from "@/domain/study-session/study-input"
import {
  mapDifficultyToPriority,
  type CreateCycleInput,
  type CycleItemDifficulty,
  type CycleItemPriority,
  type CycleOverview,
  type UpdateCycleInput,
} from "@/domain/study-cycle/study-cycle.types"
import { createClient } from "@/infrastructure/supabase/server"
import { loadActiveCycleOverview, loadCycleOverviewById, loadCyclesOverview } from "./cycle-overview.reader"
import { fetchAllCycleSessions } from "./cycle-sessions.reader"
import {
  concludeCurrentCycleRound,
  reconcileCycleProgress,
  registerStudyToCycle,
  skipCurrentCycleItem,
} from "./cycle-study-registration.service"

/** Teto defensivo para a duração de uma sessão de estudo (24h). */
const MAX_CYCLE_STUDY_MINUTES = 24 * 60

async function getUser(auditContext?: Parameters<typeof getEffectiveUserId>[1]) {
  const supabase = await createClient()
  const effectiveUserId = await getEffectiveUserId(supabase, auditContext)
  if (!effectiveUserId) throw new Error("Usuário não autenticado.")
  return { supabase, userId: effectiveUserId }
}

/**
 * Busca todos os ciclos do usuário com seus itens e dados computados.
 *
 * Fase F.1: a leitura em si fica em `loadCyclesOverview` (cycle-overview.reader.ts),
 * testável com um banco falso: somente leitura, sessões paginadas (sem o corte
 * de 1.000 linhas) e a mesma matemática (buildCycleOverview).
 */
export async function getCyclesAction(): Promise<{
  data: CycleOverview[]
  error: string | null
  reconcileErrors: string[]
}> {
  const reconcileErrors: string[] = []
  try {
    const { supabase, userId } = await getUser()
    const data = await loadCyclesOverview(supabase, userId)
    return { data, error: null, reconcileErrors }
  } catch (err) {
    console.error("[getCyclesAction] Erro:", err)
    const message = err instanceof Error ? err.message : "Erro ao carregar ciclos de estudo."
    // Erro ≠ lista vazia: o chamador recebe `error` para exibir falha honesta
    // em vez de mostrar "nenhum ciclo cadastrado" quando o banco falhou.
    return { data: [], error: message, reconcileErrors }
  }
}

/**
 * Busca a visão detalhada do ciclo atualmente ativo (somente leitura).
 */
export async function getActiveCycleAction(): Promise<{
  data: CycleOverview | null
  error: string | null
}> {
  try {
    const { supabase, userId } = await getUser()
    const data = await loadActiveCycleOverview(supabase, userId)
    return { data, error: null }
  } catch (err) {
    console.error("[getActiveCycleAction] Erro:", err)
    return {
      data: null,
      error: err instanceof Error ? err.message : "Erro ao carregar o ciclo ativo.",
    }
  }
}

/**
 * Busca a visão detalhada de um ciclo específico por ID (somente leitura).
 */
export async function getCycleByIdAction(cycleId: string): Promise<{
  data: CycleOverview | null
  error: string | null
}> {
  try {
    const { supabase, userId } = await getUser()
    const data = await loadCycleOverviewById(supabase, userId, cycleId)
    return { data, error: null }
  } catch (err) {
    console.error("[getCycleByIdAction] Erro:", err)
    return {
      data: null,
      error: err instanceof Error ? err.message : "Erro ao carregar o ciclo.",
    }
  }
}

/**
 * Cria um novo ciclo de estudo rotativo com resolução automática de disciplinas.
 */
export async function createCycleAction(input: CreateCycleInput) {
  try {
    const { supabase, userId } = await getUser({ action: "CREATE_CYCLE" })

    if (!input.name || !input.name.trim()) {
      return { success: false, error: "Nome do ciclo é obrigatório." }
    }

    if (!input.items || input.items.length === 0) {
      return { success: false, error: "Selecione pelo menos uma matéria para o ciclo." }
    }

    // 1. Resolver todas as disciplinas (garantir ID válido em `disciplines`)
    const resolvedItems: {
      disciplineId: string
      order: number
      priority: CycleItemPriority
      difficulty: CycleItemDifficulty
      plannedMinutes: number
    }[] = []

    for (let index = 0; index < input.items.length; index++) {
      const item = input.items[index]
      if (!item) continue

      let finalDisciplineId = item.disciplineId

      // Se não tem disciplineId ou se o ID não for válido no banco, busca/cria por chave canônica
      if (!finalDisciplineId && item.disciplineName) {
        const discName = normalizeDisciplineDisplay(item.disciplineName)
        const discKey = canonicalDisciplineKey(discName)
        let existingDisc: { id: string } | null = null
        try {
          const found = await supabase
            .from("disciplines")
            .select("id")
            .eq("name_key", discKey)
            .maybeSingle()
          if (found.data) existingDisc = found.data as { id: string }
        } catch {
          // Coluna name_key ainda ausente: legado abaixo.
        }
        if (!existingDisc) {
          const { data } = await supabase
            .from("disciplines")
            .select("id")
            .ilike("name", discName)
            .order("name")
            .order("id")
            .limit(1)
            .maybeSingle()
          existingDisc = (data as { id: string } | null) ?? null
        }

        if (existingDisc) {
          finalDisciplineId = existingDisc.id
        } else {
          const color = await pickNextDisciplineColor(supabase)
          const base = {
            name: discName,
            area: "Geral",
            ...(color ? { color_hex: color } : {}),
          }
          const withKey = await supabase
            .from("disciplines")
            .insert({ ...base, name_key: discKey })
            .select("id")
            .maybeSingle()
          const created =
            !withKey.error && withKey.data
              ? { data: withKey.data as { id: string }, error: null }
              : await supabase.from("disciplines").insert(base).select("id").single()

          if (created.error || !created.data) {
            console.error("[createCycleAction] Erro ao criar disciplina:", created.error)
            return { success: false, error: `Erro ao cadastrar disciplina "${discName}".` }
          }
          finalDisciplineId = created.data.id
        }
      } else if (finalDisciplineId) {
        // Valida se o ID existe
        const { data: checkDisc } = await supabase
          .from("disciplines")
          .select("id")
          .eq("id", finalDisciplineId)
          .maybeSingle()

        if (!checkDisc && item.disciplineName) {
          const discName = normalizeDisciplineDisplay(item.disciplineName)
          const color = await pickNextDisciplineColor(supabase)
          const { data: newDisc, error: discErr } = await supabase
            .from("disciplines")
            .insert({
              name: discName,
              area: "Geral",
              ...(color ? { color_hex: color } : {}),
            })
            .select("id")
            .single()
          if (discErr || !newDisc) {
            console.error("[createCycleAction] Erro ao recriar disciplina:", discErr)
            return { success: false, error: `Erro ao cadastrar disciplina "${discName}".` }
          }
          finalDisciplineId = newDisc.id
        }
      }

      if (!finalDisciplineId) {
        return {
          success: false,
          error: `Não foi possível identificar a disciplina na posição #${index + 1}.`,
        }
      }

      const diff: CycleItemDifficulty = item.difficulty || "MEDIA"
      const prio: CycleItemPriority = item.priority || mapDifficultyToPriority(diff)
      const safePlanned = finiteOrNull(item.plannedMinutes)

      resolvedItems.push({
        disciplineId: finalDisciplineId,
        order: index + 1,
        priority: prio,
        difficulty: diff,
        plannedMinutes: Math.min(MAX_CYCLE_STUDY_MINUTES, Math.max(15, Math.round(safePlanned ?? 60))),
      })
    }

    // 2. Persistir ciclo + itens em UMA transação (RPC `create_study_cycle_atomic`).
    // O status inicial (ACTIVE se não houver outro ACTIVE, senão PAUSED) é
    // decidido dentro da transação, sob advisory lock por usuário — sem janela
    // em que dois ciclos nasçam ACTIVE simultaneamente e sem risco de ciclo
    // criado sem matérias (rollback total em qualquer falha).
    const { data: created, error: createErr } = await supabase.rpc("create_study_cycle_atomic", {
      p_payload: {
        expected_user_id: userId,
        name: input.name.trim(),
        contest_name: input.contestName?.trim() || null,
        edital_name: input.editalName?.trim() || null,
        items: resolvedItems.map((item) => ({
          discipline_id: item.disciplineId,
          order: item.order,
          priority: item.priority,
          difficulty: item.difficulty,
          planned_minutes: item.plannedMinutes,
        })),
      },
    })

    if (createErr) {
      console.error("[createCycleAction] Erro ao criar ciclo:", createErr)
      return {
        success: false,
        error: `Erro ao salvar ciclo de estudos: ${createErr.message}`,
      }
    }

    const cycleId =
      created && typeof created === "object" && "cycle_id" in created
        ? ((created as { cycle_id?: string | null }).cycle_id ?? null)
        : null
    if (!cycleId) {
      return { success: false, error: "Erro ao salvar ciclo de estudos." }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    return { success: true, cycleId }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro inesperado ao criar ciclo."
    console.error("[createCycleAction] Exceção:", err)
    return { success: false, error: message }
  }
}

/**
 * Ativa um ciclo de estudos e pausa os outros.
 */
export async function activateCycleAction(cycleId: string) {
  try {
    const { supabase } = await getUser({ action: "ACTIVATE_CYCLE", resource: cycleId })

    // G1.15 — ativa o ALVO primeiro e só pausa os demais depois (mesma
    // ordem de activatePlanAction). A RPC `activate_study_cycle` valida a
    // posse do alvo e executa as duas escritas na MESMA transação (no SQL a
    // pausa dos demais vem antes da ativação por causa do índice único
    // parcial uq_study_cycles_single_active; alvo inválido retorna false sem
    // alterar nada). Ordem lógica preservada:
    //   .update({ status: "ACTIVE" })  ← alvo validado primeiro
    //   .update({ status: "PAUSED" })  ← demais ciclos
    const { data: activated, error: activateError } = await supabase.rpc("activate_study_cycle", {
      p_cycle_id: cycleId,
    })

    if (activateError) {
      console.error("[activateCycleAction] Erro:", activateError)
      return { success: false, error: "Erro ao ativar ciclo." }
    }
    if (!activated) return { success: false, error: "Ciclo não encontrado." }

    // Reconcilia o ciclo recém-ativado para garantir cursor/progresso em dia
    // caso ele tenha sido editado enquanto estava pausado.
    const reconcile = await reconcileCycleProgress()
    if (!reconcile.success) {
      console.error("[activateCycleAction] Reconciliação pós-ativação falhou:", reconcile.errors)
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao ativar ciclo."
    return { success: false, error: message }
  }
}

/**
 * Pausa um ciclo de estudos sem perder o progresso ou posição.
 */
export async function pauseCycleAction(cycleId: string) {
  try {
    const { supabase, userId } = await getUser({ action: "PAUSE_CYCLE", resource: cycleId })

    const { error } = await supabase
      .from("study_cycles")
      .update({ status: "PAUSED" })
      .eq("id", cycleId)
      .eq("user_id", userId)

    if (error) {
      console.error("[pauseCycleAction] Erro:", error)
      return { success: false, error: "Erro ao pausar ciclo." }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao pausar ciclo."
    return { success: false, error: message }
  }
}

/**
 * Exclui um ciclo de estudos e seus itens.
 */
export async function deleteCycleAction(cycleId: string) {
  try {
    // Fase G2.6.1: auditoria de modo suporte agora é automática via
    // getEffectiveUserId(supabase, auditContext) — substitui o bloco manual
    // que existia só aqui (cookie + support_sessions + auditSupportAction),
    // que era a ÚNICA mutação de todo o app com essa checagem.
    const { supabase, userId } = await getUser({ action: "DELETE_CYCLE", resource: cycleId })

    const { error } = await supabase
      .from("study_cycles")
      .delete()
      .eq("id", cycleId)
      .eq("user_id", userId)

    if (error) {
      console.error("[deleteCycleAction] Erro:", error)
      return { success: false, error: "Erro ao excluir ciclo." }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao excluir ciclo."
    return { success: false, error: message }
  }
}

/**
 * Atualiza metadados do ciclo (nome, concurso, edital).
 */
export async function updateCycleAction(
  cycleId: string,
  data: { name?: string; contest_name?: string | null; edital_name?: string | null }
) {
  try {
    const { supabase, userId } = await getUser({ action: "UPDATE_CYCLE", resource: cycleId })

    if (!isUuid(cycleId)) {
      return { success: false, error: "Ciclo inválido." }
    }

    // Allowlist explícita: em Server Actions a tipagem TypeScript é apagada em
    // runtime, então nunca repassamos `data` direto para `.update(...)`.
    const safeUpdate: {
      name?: string
      contest_name?: string | null
      edital_name?: string | null
    } = {}

    if (typeof data?.name === "string") {
      const trimmed = data.name.trim()
      if (!trimmed) {
        return { success: false, error: "Nome do ciclo é obrigatório." }
      }
      safeUpdate.name = trimmed
    }
    if (data && "contest_name" in data) {
      safeUpdate.contest_name = typeof data.contest_name === "string" ? data.contest_name.trim() || null : null
    }
    if (data && "edital_name" in data) {
      safeUpdate.edital_name = typeof data.edital_name === "string" ? data.edital_name.trim() || null : null
    }

    if (Object.keys(safeUpdate).length === 0) {
      return { success: false, error: "Nenhum campo válido informado para atualização." }
    }

    const { error } = await supabase
      .from("study_cycles")
      .update(safeUpdate)
      .eq("id", cycleId)
      .eq("user_id", userId)

    if (error) {
      return { success: false, error: "Erro ao atualizar ciclo." }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao atualizar ciclo."
    return { success: false, error: message }
  }
}

/**
 * Reordena as matérias dentro de um ciclo.
 */
export async function reorderCycleItemsAction(cycleId: string, orderedItemIds: string[]) {
  try {
    const { supabase } = await getUser({ action: "REORDER_CYCLE_ITEMS", resource: cycleId })

    // Reordenação atômica em duas fases na RPC (desloca ordens atuais para
    // faixa temporária e reatribui 1..N) — antes era um loop de UPDATEs sem
    // transação e com colisão no UNIQUE (cycle_id, "order").
    // `false` = ciclo inexistente/de outro usuário ou permutação inválida.
    const { data: reordered, error: reorderError } = await supabase.rpc(
      "reorder_study_cycle_items_atomic",
      {
        p_cycle_id: cycleId,
        p_item_ids: orderedItemIds,
      },
    )

    if (reorderError) {
      console.error("[reorderCycleItemsAction] Erro:", reorderError)
      return { success: false, error: "Erro ao reordenar matérias." }
    }
    if (!reordered) return { success: false, error: "Ciclo não encontrado." }

    revalidatePath("/ciclos")
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao reordenar matérias."
    return { success: false, error: message }
  }
}

/**
 * Registra o estudo no ciclo rotativo contínuo.
 * ATUALIZAÇÃO: Agora usa a lógica unificada que permite qualquer origem de estudo contribuir para o ciclo.
 * Se cycleId não for fornecido, usa o ciclo ativo.
 */
export async function registerCycleStudyProgressAction(input: {
  cycleId?: string
  cycleItemId?: string | null
  studyHistoryId: string
  durationMinutes: number
  disciplineId: string
  studySource?: string
}) {
  try {
    const { supabase, userId } = await getUser({ action: "REGISTER_CYCLE_PROGRESS" })

    const rawCycleId = input?.cycleId
    const rawCycleItemId = input?.cycleItemId
    const studyHistoryId = input?.studyHistoryId
    const durationMinutes = finiteOrNull(input?.durationMinutes)
    const disciplineId = input?.disciplineId
    const studySource = input?.studySource

    // Validação runtime: IDs devem ser UUIDs reais; duração precisa ser
    // finita, positiva e dentro do teto de uma sessão (nunca NaN/Infinity
    // chegando ao banco ou ciclo gravado com parâmetro inválido).
    if (!isUuid(studyHistoryId) || !isUuid(disciplineId)) {
      return { success: false, error: "Parâmetros inválidos." }
    }
    if (durationMinutes === null || durationMinutes <= 0 || durationMinutes > MAX_CYCLE_STUDY_MINUTES) {
      return { success: false, error: "Parâmetros inválidos." }
    }
    if (rawCycleId !== undefined && rawCycleId !== null && !isUuid(rawCycleId)) {
      return { success: false, error: "Parâmetros inválidos." }
    }
    if (rawCycleItemId !== undefined && rawCycleItemId !== null && !isUuid(rawCycleItemId)) {
      return { success: false, error: "Parâmetros inválidos." }
    }

    // Se cycleId não fornecido, buscar ciclo ativo do próprio usuário.
    // Se fornecido, validar posse e estado ACTIVE antes de qualquer trabalho.
    let targetCycleId: string
    if (rawCycleId !== undefined && rawCycleId !== null) {
      const { data: targetCycle, error: targetCycleError } = await supabase
        .from("study_cycles")
        .select("id, status")
        .eq("id", rawCycleId)
        .eq("user_id", userId)
        .maybeSingle()

      if (targetCycleError) {
        console.error("[registerCycleStudyProgressAction] Erro ao validar ciclo:", targetCycleError)
        return { success: false, error: "Erro ao validar o ciclo informado." }
      }
      if (!targetCycle) {
        return { success: false, error: "Ciclo não encontrado." }
      }
      if (targetCycle.status !== "ACTIVE") {
        return { success: false, error: "O ciclo informado não está ativo." }
      }
      targetCycleId = targetCycle.id as string
    } else {
      const { data: activeCycle, error: activeCycleError } = await supabase
        .from("study_cycles")
        .select("id")
        .eq("user_id", userId)
        .eq("status", "ACTIVE")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle()

      if (activeCycleError) {
        console.error("[registerCycleStudyProgressAction] Erro ao buscar ciclo ativo:", activeCycleError)
        return { success: false, error: "Erro ao buscar o ciclo ativo." }
      }
      if (!activeCycle?.id) {
        return { success: false, error: "Nenhum ciclo ativo encontrado." }
      }
      targetCycleId = activeCycle.id as string
    }

    // cycleItemId, quando informado, precisa pertencer ao ciclo alvo.
    if (rawCycleItemId !== undefined && rawCycleItemId !== null) {
      const { data: cycleItem, error: cycleItemError } = await supabase
        .from("study_cycle_items")
        .select("id")
        .eq("id", rawCycleItemId)
        .eq("cycle_id", targetCycleId)
        .maybeSingle()

      if (cycleItemError) {
        console.error("[registerCycleStudyProgressAction] Erro ao validar matéria:", cycleItemError)
        return { success: false, error: "Erro ao validar a matéria do ciclo." }
      }
      if (!cycleItem) {
        return { success: false, error: "Matéria não encontrada no ciclo informado." }
      }
    }

    // Usar a nova lógica unificada
    const result = await registerStudyToCycle({
      cycleId: targetCycleId,
      ...(rawCycleItemId !== undefined && rawCycleItemId !== null ? { cycleItemId: rawCycleItemId } : {}),
      studyHistoryId,
      disciplineId,
      durationMinutes,
      studySource: studySource || "CYCLE",
    })

    if (!result.success) {
      return { success: false, error: result.error }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")

    return {
      success: true,
      alreadyProcessed: result.alreadyProcessed,
      cycleUpdated: result.cycleUpdated,
      advanceResult: result.advanceResult,
    }
  } catch (err) {
    console.error("[registerCycleStudyProgressAction] Erro inesperado:", err)
    return { success: false, error: "Erro ao atualizar progresso do ciclo." }
  }
}

/**
 * Pula manualmente a matéria atual do ciclo.
 * Regras:
 * - Preserva os minutos parciais acumulados — o tempo real em study_history
 *   nunca é apagado nem alterado por esta ação.
 * - NÃO transforma a matéria em 100% concluída (o percentual real continua
 *   refletindo o tempo realmente estudado).
 * - Grava apenas um marcador durável (cycle_item_id + rodada) e delega ao
 *   rebuild central (skipCurrentCycleItem) todo o recálculo de cursor,
 *   rodada e progresso — nenhuma escrita direta em study_cycles ou
 *   study_cycle_sessions acontece aqui. Isso garante que o pulo sobrevive
 *   ao próximo estudo real registrado em qualquer disciplina.
 */
export async function skipCycleCurrentItemAction(cycleId: string) {
  try {
    const result = await skipCurrentCycleItem(cycleId)
    if (!result.success) {
      return { success: false, error: result.error || "Erro ao pular matéria." }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    revalidatePath("/dashboard/history")
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao pular matéria."
    return { success: false, error: message }
  }
}

/**
 * Encerra administrativamente a volta atual do ciclo e inicia a próxima do
 * zero (ação manual do usuário, nunca estudo real).
 *
 * Regras:
 * - NÃO cria study_history, NÃO adiciona minutos, NÃO marca nenhuma matéria
 *   como estudada — o percentual real de cada item continua refletindo só
 *   o tempo realmente estudado nesta rodada e nas anteriores.
 * - Delega inteiramente a concludeCurrentCycleRound (mesma transição central
 *   de rodada usada pela conclusão natural e por "pular matéria" — nenhuma
 *   lógica paralela de avanço foi criada aqui).
 * - O usuário efetivo e a posse do ciclo são resolvidos e verificados dentro
 *   de concludeCurrentCycleRound (getEffectiveUserId + .eq("user_id", ...)),
 *   nunca a partir de um userId vindo do cliente.
 */
export async function concludeCycleRoundAction(cycleId: string) {
  try {
    const result = await concludeCurrentCycleRound(cycleId)
    if (!result.success) {
      return { success: false, error: result.error || "Erro ao concluir a volta." }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    revalidatePath("/dashboard/history")
    return { success: true }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro ao concluir a volta."
    return { success: false, error: message }
  }
}

/**
 * Edita integralmente um ciclo de estudos existente com proteção ao histórico.
 * Permite renomear, reorganizar a fila, alterar metas de tempo e dificuldades.
 */
export async function updateFullCycleAction(input: UpdateCycleInput) {
  try {
    const { supabase } = await getUser({ action: "UPDATE_FULL_CYCLE", resource: input.id })

    if (!input.name || !input.name.trim()) {
      return { success: false, error: "Nome do ciclo é obrigatório." }
    }

    if (!input.items || input.items.length === 0) {
      return { success: false, error: "O ciclo deve conter pelo menos uma matéria." }
    }

    // 1. Resolver as disciplinas canonicamente ANTES da RPC (name_key
    // primeiro para não duplicar por case/espaço). A criação de disciplina é
    // idempotente; toda a escrita do ciclo (metadados + itens) fica atômica.
    const payloadItems: {
      id: string | null
      discipline_id: string
      order: number
      priority: CycleItemPriority
      difficulty: CycleItemDifficulty
      planned_minutes: number
    }[] = []

    for (let index = 0; index < input.items.length; index++) {
      const item = input.items[index]
      if (!item) continue

      let finalDisciplineId = item.disciplineId

      // Criar/identificar disciplina se necessário (G1.3/G-08: resolução
      // canônica — name_key primeiro para não duplicar por case/espaço).
      if (!finalDisciplineId && item.disciplineName) {
        const discName = normalizeDisciplineDisplay(item.disciplineName)
        const discKey = canonicalDisciplineKey(discName)
        let existingDisc: { id: string } | null = null
        try {
          const found = await supabase
            .from("disciplines")
            .select("id")
            .eq("name_key", discKey)
            .maybeSingle()
          if (found.data) existingDisc = found.data as { id: string }
        } catch {
          // Coluna ainda ausente: legado abaixo.
        }
        if (!existingDisc) {
          const { data } = await supabase
            .from("disciplines")
            .select("id")
            .ilike("name", discName)
            .order("name")
            .order("id")
            .limit(1)
            .maybeSingle()
          existingDisc = (data as { id: string } | null) ?? null
        }

        if (existingDisc) {
          finalDisciplineId = existingDisc.id
        } else {
          const color = await pickNextDisciplineColor(supabase)
          const base = {
            name: discName,
            area: "Geral",
            ...(color ? { color_hex: color } : {}),
          }
          const withKey = await supabase
            .from("disciplines")
            .insert({ ...base, name_key: discKey })
            .select("id")
            .maybeSingle()
          const created =
            !withKey.error && withKey.data
              ? (withKey.data as { id: string })
              : (
                  await supabase.from("disciplines").insert(base).select("id").maybeSingle()
                ).data as { id: string } | null
          if (created) finalDisciplineId = created.id
        }
      }

      if (!finalDisciplineId) {
        return {
          success: false,
          error: `Não foi possível identificar a disciplina na posição #${index + 1}.`,
        }
      }

      const diff: CycleItemDifficulty = item.difficulty || "MEDIA"
      const prio: CycleItemPriority = item.priority || mapDifficultyToPriority(diff)
      const plannedMinutes = Math.max(15, item.plannedMinutes || 60)

      payloadItems.push({
        id: item.id || null,
        discipline_id: finalDisciplineId,
        order: index + 1,
        priority: prio,
        difficulty: diff,
        planned_minutes: plannedMinutes,
      })
    }

    // 2. Atualizar metadados + itens atomicamente (RPC). Itens existentes são
    // atualizados/removidos e novos inseridos na mesma transação, em duas
    // fases na ordem (UNIQUE cycle_id, order).
    const { error: updateErr } = await supabase.rpc("update_study_cycle_atomic", {
      p_payload: {
        cycle_id: input.id,
        name: input.name.trim(),
        contest_name: input.contestName?.trim() || null,
        edital_name: input.editalName?.trim() || null,
        items: payloadItems,
      },
    })

    if (updateErr) {
      console.error("[updateFullCycleAction] Erro ao atualizar ciclo:", updateErr)
      return { success: false, error: "Erro ao atualizar o ciclo de estudos." }
    }

    // 3. Reconciliação canônica (G1.3/G-08): a composição mudou, então o
    // cursor/progresso/round são refeitos pelo Cycle Engine a partir do
    // histórico real — nunca por clamp manual de índice. Sem isso, o cursor
    // podia apontar para item removido ou zerar progresso indevidamente.
    const reconcile = await reconcileCycleProgress()
    if (!reconcile.success) {
      return {
        success: false,
        error: "Ciclo atualizado, mas a reconciliação falhou. Recarregue e confira o ciclo.",
      }
    }

    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    revalidatePath("/dashboard/history")
    return { success: true }
  } catch (err) {
    console.error("updateFullCycleAction:", err)
    return { success: false, error: "Erro interno ao atualizar ciclo." }
  }
}

/**
 * Reconcilia o progresso do ciclo com o histórico existente.
 * Executa rebuild completo uma única vez — a reconstrução é determinística.
 */
export async function reconcileCycleProgressAction(): Promise<{
  success: boolean
  processed: number
  errors: string[]
  historyRows?: number
  validRows?: number
  matchedById?: number
  matchedByName?: number
  matchedBySimilarity?: number
  skippedNoMatch?: number
  unmatchedSamples?: { disciplineId: string | null; disciplineName: string; minutes: number; startedAt: string | null; studySource: string | null }[]
  items?: { name: string; studies: number; minutes: number; target: number; progress: number; extra: number }[]
}> {
  try {
    await getUser({ action: "RECONCILE_CYCLE_PROGRESS" })
    const result = await reconcileCycleProgress()
    revalidatePath("/ciclos")
    revalidatePath("/dashboard")
    return result
  } catch (err) {
    console.error("[reconcileCycleProgressAction] Erro:", err)
    return { success: false, processed: 0, errors: ["Erro inesperado na reconciliação."] }
  }
}

/**
 * Diagnóstico REAL: lista TODOS os ciclos do usuário com contagem de
 * itens e sessões — sem filtrar por status. Usado para investigar
 * regressão de ciclo "desaparecido".
 */
export async function diagnoseUserCyclesAction(): Promise<{
  success: boolean
  total: number
  cycles?: {
    id: string
    name: string
    status: string
    created_at: string
    updated_at: string
    items: number
    sessions: number
  }[]
  error?: string
}> {
  try {
    const { supabase, userId } = await getUser()

    const { data: cycles, error } = await supabase
      .from("study_cycles")
      .select("id, name, status, created_at, updated_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })

    if (error) return { success: false, total: 0, error: error.message }
    if (!cycles || cycles.length === 0) return { success: true, total: 0, cycles: [] }

    const ids = cycles.map((c) => c.id)
    const [itemsRes, sessionsRes] = await Promise.all([
      supabase.from("study_cycle_items").select("cycle_id").in("cycle_id", ids),
      // Fase F.1: contagem por ciclo sobre a leitura paginada (antes cortada em 1.000).
      // Erro de leitura agora lança (não vira contagem 0 silenciosa).
      fetchAllCycleSessions<{ cycle_id: string }>(supabase, { cycleIds: ids }, "cycle_id"),
    ])

    if (itemsRes.error) {
      return { success: false, total: 0, error: itemsRes.error.message }
    }

    const countBy = (rows: { cycle_id: string }[] | null) => {
      const map = new Map<string, number>()
      for (const r of rows || []) map.set(r.cycle_id, (map.get(r.cycle_id) || 0) + 1)
      return map
    }
    const itemsCount = countBy(itemsRes.data as { cycle_id: string }[] | null)
    const sessionsCount = countBy(sessionsRes.data as { cycle_id: string }[] | null)

    return {
      success: true,
      total: cycles.length,
      cycles: cycles.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        created_at: c.created_at,
        updated_at: c.updated_at,
        items: itemsCount.get(c.id) || 0,
        sessions: sessionsCount.get(c.id) || 0,
      })),
    }
  } catch {
    return { success: false, total: 0, error: "Erro ao diagnosticar ciclos." }
  }
}

