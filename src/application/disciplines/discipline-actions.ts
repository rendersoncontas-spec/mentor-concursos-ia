"use server"

import { revalidatePath } from "next/cache"
import { countOption, fetchAllRowsPaged } from "@/lib/parallel-pagination"

import { getEffectiveUserId, getUserRole, requireAdmin } from "@/application/admin/auth-guard"
import { reserveCatalogCreation } from "@/application/topic-catalog/catalog-quota.service"
import { isCatalogModerator, validateCatalogName } from "@/domain/topic-catalog/catalog-quota"
import { pickNextDisciplineColor } from "@/application/disciplines/discipline-color.service"
import { invalidateStatisticsCenterCache } from "@/application/study-analytics/statistics-center.action"
import { getCatalogTopicsByDiscipline } from "@/application/topic-catalog/topic-catalog.service"
import { type CatalogTopicWithSubTopics } from "@/domain/topic-catalog/topic-catalog.types"
import {
  DUPLICATE_DISCIPLINE_ERROR,
  findDuplicateForCreate,
  findDuplicateForRename,
  type ExistingUserDiscipline,
} from "@/domain/disciplines/discipline-duplicate"
import {
  canonicalDisciplineKey,
  isValidDisciplineColorHex,
  isValidDisciplineDisplayName,
  normalizeDisciplineColorHex,
  normalizeDisciplineDisplay,
} from "@/domain/disciplines/discipline-naming"
import { loadDisciplineIdentity } from "@/application/disciplines/discipline-identity.loader"
import {
  clampCount,
  combineQuestionTotals,
  sumSessionMinutes,
} from "@/application/study-analytics/metrics"
import { canonicalIdOf, EMPTY_DISCIPLINE_IDENTITY } from "@/domain/disciplines/discipline-identity"
import { createClient } from "@/infrastructure/supabase/server"
import { isMaintenanceMode } from "@/lib/maintenance"

interface DisciplineRef {
  id: string
  name: string
  /** Preenchido = esta linha é alias conhecido da canônica (A2). */
  canonicalDisciplineId?: string | null
}

type DisciplineRow = {
  id: string
  name: string
  canonical_discipline_id?: string | null
}

function toDisciplineRef(row: DisciplineRow): DisciplineRef {
  return {
    id: row.id,
    name: row.name,
    canonicalDisciplineId: row.canonical_discipline_id ?? null,
  }
}

function isMissingColumnError(error: unknown, column: string): boolean {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error)
  return message.includes(column) || message.includes("column") || message.includes("schema cache")
}

/**
 * G1.1 (G-27) — resolução única de disciplina global por nome.
 * 1) igualdade em `name_key` (pós-migration, indexada, sem limite de página);
 * 2) compatibilidade: varredura canônica em memória (cobre linhas com
 *    `name_key` ainda nulo e o período pré-migration).
 * Nunca cria duplicata por caixa/espaço/hífen/acento no caminho novo.
 */
async function findDisciplineByName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rawName: string,
): Promise<DisciplineRef | null> {
  const display = normalizeDisciplineDisplay(rawName)
  if (!display) return null
  const key = canonicalDisciplineKey(display)

  try {
    const { data, error } = await supabase
      .from("disciplines")
      .select("id, name, canonical_discipline_id")
      .eq("name_key", key)
      .maybeSingle()
    if (!error && data) return toDisciplineRef(data as DisciplineRow)
    if (error && !isMissingColumnError(error, "name_key") && !isMissingColumnError(error, "canonical_discipline_id")) {
      console.error("[findDisciplineByName] name_key lookup falhou:", error)
    }
    if (error && isMissingColumnError(error, "canonical_discipline_id")) {
      const retry = await supabase
        .from("disciplines")
        .select("id, name")
        .eq("name_key", key)
        .maybeSingle()
      if (!retry.error && retry.data) return toDisciplineRef(retry.data as DisciplineRow)
    }
  } catch {
    // Coluna ainda não existe (migration G1.1 pendente) → legado abaixo.
  }

  // Legado: igualdade exata case-insensitive + comparação canônica em memória
  // sobre a página (evita duplicar "Direito-Penal" vs "Direito Penal").
  const exactRes = await supabase
    .from("disciplines")
    .select("id, name, canonical_discipline_id")
    .ilike("name", display)
    .order("name")
    .order("id")
    .limit(1)
    .maybeSingle()
  let exact = exactRes.data as DisciplineRow | null
  if (exactRes.error && isMissingColumnError(exactRes.error, "canonical_discipline_id")) {
    const retry = await supabase
      .from("disciplines")
      .select("id, name")
      .ilike("name", display)
      .order("name")
      .order("id")
      .limit(1)
      .maybeSingle()
    exact = retry.data as DisciplineRow | null
  }
  if (exact) return toDisciplineRef(exact)

  const candidatesRes = await supabase
    .from("disciplines")
    .select("id, name, canonical_discipline_id")
    .order("name")
    .limit(500)
  let candidates = candidatesRes.data as DisciplineRow[] | null
  if (candidatesRes.error && isMissingColumnError(candidatesRes.error, "canonical_discipline_id")) {
    const retry = await supabase.from("disciplines").select("id, name").order("name").limit(500)
    candidates = retry.data as DisciplineRow[] | null
  }
  const found = (candidates ?? []).find((d) => canonicalDisciplineKey(d.name) === key)
  return found ? toDisciplineRef(found) : null
}

/**
 * G1.1 (G-02/G-17) — cria a linha global quando o nome canônico é genuinamente
 * novo. Inclui `name_key` quando a coluna existe (dedupe no banco via UNIQUE);
 * se a coluna ainda não existir, insere sem ela (compatibilidade).
 * A3: inclui `created_by` (autoria) quando a coluna existe (migration A3);
 * sem ela, a autoria fica na reserva em `audit_logs` feita antes daqui.
 */
async function insertGlobalDiscipline(
  supabase: Awaited<ReturnType<typeof createClient>>,
  displayName: string,
  createdBy?: string | null,
): Promise<DisciplineRef | null> {
  const key = canonicalDisciplineKey(displayName)
  const color = await pickNextDisciplineColor(supabase)
  const base: Record<string, unknown> = {
    name: displayName,
    area: "Geral",
    ...(color ? { color_hex: color } : {}),
  }

  // Variantes da mais completa para a legada: só desce de variante quando o
  // erro é de coluna ausente (migration pendente), nunca por outro erro.
  const variants: Record<string, unknown>[] = [
    { ...base, name_key: key, ...(createdBy ? { created_by: createdBy } : {}) },
    { ...base, name_key: key },
    base,
  ]
  for (const [index, payload] of variants.entries()) {
    const attempt = await supabase.from("disciplines").insert(payload).select("id, name").maybeSingle()
    if (!attempt.error && attempt.data) return toDisciplineRef(attempt.data as DisciplineRow)
    const missingColumn =
      attempt.error &&
      (isMissingColumnError(attempt.error, "created_by") ||
        isMissingColumnError(attempt.error, "name_key"))
    if (missingColumn && index < variants.length - 1) continue
    // UNIQUE violado por corrida (outro request criou primeiro) → resolve.
    const existing = await findDisciplineByName(supabase, displayName)
    if (existing) return existing
    console.error("[insertGlobalDiscipline] insert falhou:", attempt.error)
    return null
  }
  return null
}

/**
 * P2-10/A2: vínculos do usuário com nome global + pessoal + identidade
 * (canônica/aliases conhecidos), para a regra única de duplicidade
 * (`discipline-duplicate`) e para o rename escopado ao vínculo. Retorna
 * null em erro de leitura (quem chama recusa a escrita — nunca salva sem
 * conseguir verificar). Sem as colunas `custom_name`/
 * `canonical_discipline_id` (migrations pendentes), repete sem elas e a
 * regra volta ao nome/id, como antes.
 */
async function fetchExistingUserDisciplines(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<ExistingUserDiscipline[] | null> {
  type Joined = { name?: string | null; canonical_discipline_id?: string | null }
  type Row = {
    id?: string | null
    discipline_id?: string | null
    target_id?: string | null
    custom_name?: string | null
    disciplines?: Joined | Joined[] | null
  }
  const run = (columns: string) =>
    supabase.from("user_disciplines").select(columns).eq("user_id", userId)

  let { data, error } = await run(
    "id, discipline_id, target_id, custom_name, disciplines ( name, canonical_discipline_id )",
  )
  if (
    error &&
    (isMissingColumnError(error, "custom_name") ||
      isMissingColumnError(error, "canonical_discipline_id"))
  ) {
    ;({ data, error } = await run("id, discipline_id, target_id, disciplines ( name )"))
  }
  if (error || !data) {
    console.error("[fetchExistingUserDisciplines] leitura falhou:", error)
    return null
  }
  const rows: ExistingUserDiscipline[] = (data as Row[])
    .filter((row) => typeof row.discipline_id === "string" && row.discipline_id !== "")
    .map((row) => {
      const joined = Array.isArray(row.disciplines) ? row.disciplines[0] : row.disciplines
      return {
        ...(typeof row.id === "string" && row.id !== "" ? { linkId: row.id } : {}),
        disciplineId: row.discipline_id as string,
        targetId: row.target_id ?? null,
        globalName: joined?.name ?? null,
        customName: row.custom_name ?? null,
        canonicalDisciplineId: joined?.canonical_discipline_id ?? null,
      }
    })

  // Nomes conhecidos da mesma identidade (canônica + aliases): criar ou
  // renomear para o nome do alias quando a canônica já está no concurso
  // (ou o contrário) é duplicada, mesmo com nome efetivo diferente.
  const rootIds = [
    ...new Set(
      rows.map((row) =>
        row.canonicalDisciplineId && row.canonicalDisciplineId !== row.disciplineId
          ? row.canonicalDisciplineId
          : row.disciplineId,
      ),
    ),
  ]
  if (rootIds.length > 0) {
    const [canonicalRes, aliasRes] = await Promise.all([
      supabase.from("disciplines").select("id, name").in("id", rootIds),
      supabase
        .from("disciplines")
        .select("id, name, canonical_discipline_id")
        .in("canonical_discipline_id", rootIds),
    ])
    if (!canonicalRes.error || !aliasRes.error) {
      const namesByRoot = new Map<string, string[]>()
      const addName = (root: string, name: unknown) => {
        if (typeof name !== "string" || name.trim() === "") return
        const list = namesByRoot.get(root) ?? []
        if (!list.includes(name)) list.push(name)
        namesByRoot.set(root, list)
      }
      for (const row of (canonicalRes.data ?? []) as DisciplineRow[]) addName(row.id, row.name)
      for (const row of (aliasRes.data ?? []) as DisciplineRow[]) {
        if (row.canonical_discipline_id) addName(row.canonical_discipline_id, row.name)
      }
      for (const row of rows) {
        const root =
          row.canonicalDisciplineId && row.canonicalDisciplineId !== row.disciplineId
            ? row.canonicalDisciplineId
            : row.disciplineId
        const names = namesByRoot.get(root)
        if (names && names.length > 0) row.aliasNames = names
      }
    }
    // Erro nas duas leituras (ex.: coluna canônica ausente): segue só com
    // nome/id — a identidade conhecida não pôde ser lida, nada é inventado.
  }
  return rows
}

/**
 * A2: disciplina renomeada neste concurso tem nome exibido que NÃO está no
 * catálogo global — resolver pelo id quando a tela o conhece; pelo nome
 * (canônico) só como legado/deep-link.
 */
async function resolveDisciplineRef(
  supabase: Awaited<ReturnType<typeof createClient>>,
  disciplineName: string,
  disciplineId?: string | null,
): Promise<DisciplineRef | null> {
  if (disciplineId) {
    const { data } = await supabase
      .from("disciplines")
      .select("id, name")
      .eq("id", disciplineId)
      .maybeSingle()
    if (data) return toDisciplineRef(data as DisciplineRow)
  }
  return findDisciplineByName(supabase, disciplineName)
}

// Busca os tópicos do catálogo (com subtópicos) de uma disciplina
export async function getDisciplineCatalogTopicsAction(
  disciplineName: string,
  disciplineId?: string | null,
): Promise<{ success: boolean; topics: CatalogTopicWithSubTopics[]; error?: string }> {
  if (isMaintenanceMode())
    return { success: false, error: "Sistema temporariamente indisponível.", topics: [] }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { success: false, error: "Não autenticado.", topics: [] }

    const discipline = await resolveDisciplineRef(supabase, disciplineName, disciplineId)
    if (!discipline) return { success: true, topics: [] }

    const topics = await getCatalogTopicsByDiscipline(supabase, discipline.id)
    return { success: true, topics }
  } catch (err) {
    const message = (err as { message?: string }).message || "Erro desconhecido."
    return { success: false, error: message, topics: [] }
  }
}

export interface DisciplineDetailStats {
  minutes: number
  questionsAnswered: number
  correct: number
  pagesRead: number
}

// Métricas reais de uma disciplina: tempo estudado (study_history), questões
// respondidas/corretas (question_attempts + metadata das sessões, conta
// única de metrics.ts) e páginas lidas (metadata). Alias e canônica contam
// juntos; retorna null se a disciplina não existir.
export async function getDisciplineDetailStatsAction(
  disciplineName: string,
  disciplineId?: string | null,
): Promise<{ success: boolean; data: DisciplineDetailStats | null; error?: string }> {
  if (isMaintenanceMode())
    return { success: false, error: "Sistema temporariamente indisponível.", data: null }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase)
    if (!effectiveUserId) return { success: false, error: "Não autenticado.", data: null }

    const disc = await resolveDisciplineRef(supabase, disciplineName, disciplineId)
    if (!disc) return { success: true, data: null }
    const discId = disc.id

    // A1: lê o histórico/tentativas do usuário e filtra pela identidade
    // canônica (alias + canônica juntos), igual ao cartão da disciplina.
    // Antes: só o id resolvido pelo nome, questões só de attempts (sem o
    // metadata das sessões) e tempo sem clamp — número diferente do cartão.
    const [historyRes, attemptsRes] = await Promise.all([
      fetchAllRowsPaged<{
        discipline_id: string | null
        duration_minutes: number | null
        metadata: Record<string, unknown> | null
      }>(
        (withCount) =>
          supabase
            .from("study_history")
            .select("discipline_id, duration_minutes, metadata", countOption(withCount))
            .eq("user_id", effectiveUserId),
        [{ column: "id", ascending: true }],
      ).then(({ data, error }) => ({ data: error ? null : data })),
      fetchAllRowsPaged<{
        correct: boolean
        questions?: { discipline_id?: string } | Array<{ discipline_id?: string }>
      }>(
        (withCount) =>
          supabase
            .from("question_attempts")
            .select("correct, questions!inner ( discipline_id )", countOption(withCount))
            .eq("user_id", effectiveUserId),
        [{ column: "id", ascending: true }],
      ).then(({ data, error }) => ({ data: error ? null : data })),
    ])

    const history = historyRes.data ?? []
    const attempts = (attemptsRes.data ?? []).map((a) => ({
      correct: a.correct,
      discipline_id:
        (Array.isArray(a.questions) ? a.questions[0]?.discipline_id : a.questions?.discipline_id) ??
        null,
    }))
    const identityResult = await loadDisciplineIdentity(supabase, effectiveUserId, [
      discId,
      ...history.map((h) => h.discipline_id).filter((id): id is string => !!id),
      ...attempts.map((a) => a.discipline_id).filter((id): id is string => !!id),
    ])
    const identity = identityResult.error ? EMPTY_DISCIPLINE_IDENTITY : identityResult.data
    const rootId = canonicalIdOf(identity, discId)
    const discHistory = history.filter(
      (h) => h.discipline_id && canonicalIdOf(identity, h.discipline_id) === rootId,
    )
    const discAttempts = attempts.filter(
      (a) => a.discipline_id && canonicalIdOf(identity, a.discipline_id) === rootId,
    )
    const totals = combineQuestionTotals(
      discAttempts,
      discHistory.map((h) => h.metadata),
    )
    const pagesRead = discHistory.reduce(
      (acc, row) => acc + clampCount(row.metadata?.["pages_read"]),
      0,
    )

    return {
      success: true,
      data: {
        minutes: sumSessionMinutes(discHistory),
        questionsAnswered: totals.answered,
        correct: totals.correct,
        pagesRead,
      },
    }
  } catch (err) {
    const message = (err as { message?: string }).message || "Erro desconhecido."
    return { success: false, error: message, data: null }
  }
}

export async function addUserDisciplineAction(name: string) {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "ADD_USER_DISCIPLINE" })
    if (!effectiveUserId) return { success: false, error: "Não autenticado." }

    const { data: target } = await supabase
      .from("user_targets")
      .select("id")
      .eq("user_id", effectiveUserId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle()

    // G1.1 (G-17/G-27): nome validado + resolução canônica. Cria a linha
    // global SOMENTE quando o nome canônico é genuinamente novo (sem
    // duplicar por caixa/espaço/hífen/acento); o vínculo pessoal vai para
    // `user_disciplines` (nunca se escreve preferência aqui).
    if (!isValidDisciplineDisplayName(name)) {
      return { success: false, error: "Nome de disciplina inválido." }
    }
    // A3: conteúdo aproveitável (vazio/só pontuação/tamanho) antes de
    // qualquer escrita no catálogo global.
    const catalogName = validateCatalogName("discipline", name)
    if (!catalogName.ok) return { success: false, error: catalogName.error }
    const displayName = normalizeDisciplineDisplay(name)

    // P2-10: regra única de duplicidade por usuário/concurso, no servidor,
    // ANTES de qualquer escrita (nem a linha global é criada para um nome
    // que já é exibido no escopo). Antes o upsert com ignoreDuplicates
    // devolvia sucesso sem criar nada — contador subia e sumia no reload.
    const existing = await fetchExistingUserDisciplines(supabase, effectiveUserId)
    if (!existing) {
      return { success: false, error: "Não foi possível verificar as disciplinas existentes." }
    }
    const activeTargetId = target?.id ?? null
    if (findDuplicateForCreate({ name: displayName, activeTargetId, existing })) {
      return { success: false, error: DUPLICATE_DISCIPLINE_ERROR }
    }

    let disc = await findDisciplineByName(supabase, displayName)

    if (!disc) {
      // A3 (item 7): disciplina genuinamente nova é escrita no catálogo
      // global compartilhado — cota por usuário conferida e autoria
      // registrada ANTES do insert. Reaproveitar existente não consome
      // cota. O autor é o operador real (em modo suporte, o moderador,
      // isento); o aluno em suporte nunca é cobrado nem vira autor.
      const {
        data: { user: operator },
      } = await supabase.auth.getUser()
      if (!operator) return { success: false, error: "Não autenticado." }
      const operatorRole = await getUserRole(supabase, operator.id)
      const reservation = await reserveCatalogCreation(supabase, {
        actorId: operator.id,
        kind: "discipline",
        name: displayName,
        source: "manual",
        exempt: isCatalogModerator(operatorRole),
        effectiveUserId,
      })
      if (!reservation.allowed) {
        return { success: false, error: reservation.error ?? "Limite do catálogo atingido." }
      }
      disc = await insertGlobalDiscipline(supabase, displayName, operator.id)
    }

    if (!disc) return { success: false, error: "Erro ao cadastrar disciplina." }

    // Mesmo discipline_id — ou mesma identidade alias×canônica (A2) — já
    // vinculado no escopo também é duplicada, mesmo com nomes diferentes.
    // A checagem é antes do insert do vínculo: nada é escrito.
    if (
      findDuplicateForCreate({
        name: displayName,
        disciplineId: disc.id,
        canonicalDisciplineId: disc.canonicalDisciplineId ?? null,
        activeTargetId,
        existing,
      })
    ) {
      return { success: false, error: DUPLICATE_DISCIPLINE_ERROR }
    }

    const { data: createdLink, error } = await supabase
      .from("user_disciplines")
      .insert({
        user_id: effectiveUserId,
        target_id: activeTargetId,
        discipline_id: disc.id,
        status: "STUDYING",
      })
      .select("id")
      .single()

    if (error || !createdLink) {
      // Corrida: outro request criou o vínculo entre a checagem e o insert.
      if ((error as { code?: string } | null)?.code === "23505") {
        return { success: false, error: DUPLICATE_DISCIPLINE_ERROR }
      }
      return { success: false, error: "Erro ao vincular disciplina ao seu perfil." }
    }

    // G2.13: as Estatísticas listam as disciplinas do aluno (edital/identidade).
    await invalidateStatisticsCenterCache(effectiveUserId)
    revalidatePath("/disciplines")
    revalidatePath("/dashboard")
    revalidatePath("/planejamento")
    revalidatePath("/edital")

    // P2-10: devolve o vínculo REAL criado para a interface refletir o que
    // o servidor salvou (sem id local inventado que some no reload).
    return {
      success: true,
      discipline: {
        id: createdLink.id as string,
        disciplineId: disc.id,
        name: displayName,
        targetId: activeTargetId,
      },
    }
  } catch (err) {
    const message = (err as { message?: string }).message || "Erro desconhecido."
    return { success: false, error: message }
  }
}

export async function removeUserDisciplineAction(id: string) {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "REMOVE_USER_DISCIPLINE", resource: id })
    if (!effectiveUserId) return { success: false, error: "Não autenticado." }

    // Apaga SÓ o vínculo deste concurso. Histórico de sessões/questões
    // (study_history/question_attempts) não é tocado e continua contando
    // no histórico global da disciplina; tópicos/progresso salvos do
    // concurso também não são apagados por esta ação (o diálogo avisa).
    // Sucesso só com linha afetada (A2): id inexistente/de outro usuário
    // não vira "removida".
    const { data: removed, error } = await supabase
      .from("user_disciplines")
      .delete()
      .eq("id", id)
      .eq("user_id", effectiveUserId)
      .select("id")

    if (error) return { success: false, error: error.message }
    if (!removed || removed.length === 0) {
      return {
        success: false,
        error: "Disciplina não encontrada neste concurso. Nada foi excluído.",
      }
    }

    // G2.13: as Estatísticas listam as disciplinas do aluno (edital/identidade).
    await invalidateStatisticsCenterCache(effectiveUserId)
    revalidatePath("/disciplines")
    revalidatePath("/dashboard")
    revalidatePath("/planejamento")

    return { success: true }
  } catch (err) {
    const message = (err as { message?: string }).message || "Erro ao remover."
    return { success: false, error: message }
  }
}

/**
 * G1.1 (G-02) + A2 — aparência de disciplina escopada ao concurso.
 *
 * - Disciplina VINCULADA ao concurso do escopo (`data.targetId` informado
 *   pela tela, ou o concurso ativo do usuário): rename/cor escrevem SOMENTE
 *   naquele vínculo (`user_disciplines.custom_name/custom_color_hex` daquela
 *   linha, por `id`). Vale inclusive para admin editando a própria lista:
 *   o nome exibido é do vínculo daquele concurso (como Língua Estrangeira)
 *   e não vaza para os outros concursos nem para o catálogo global.
 *   Histórico continua global por disciplina (decisão do usuário).
 * - Sem vínculo no escopo e SEM escopo informado, admin real (nunca modo
 *   suporte) mantém o ato de catálogo: escreve em `disciplines`
 *   (incluindo `name_key` + colisão canônica). É manutenção do catálogo,
 *   não rename da lista de um concurso.
 * - Com escopo informado e sem vínculo nele: erro claro, nenhuma escrita
 *   em outro concurso. Legado sem `target_id` só é o escopo quando não há
 *   concurso ativo (`targetId: null`).
 *
 * Sucesso só com linha afetada, nos dois caminhos.
 */
export async function updateDisciplineAppearanceAction(
  disciplineId: string,
  data: { name?: string; colorHex?: string | null; targetId?: string | null },
): Promise<{ success: boolean; error?: string }> {
  if (isMaintenanceMode()) return { success: false, error: "Sistema temporariamente indisponível." }
  try {
    const supabase = await createClient()
    const effectiveUserId = await getEffectiveUserId(supabase, { action: "UPDATE_DISCIPLINE_APPEARANCE", resource: disciplineId })
    if (!effectiveUserId) return { success: false, error: "Não autenticado." }

    let newName: string | undefined
    if (data.name !== undefined) {
      if (!isValidDisciplineDisplayName(data.name)) {
        return { success: false, error: "Nome de disciplina inválido." }
      }
      newName = normalizeDisciplineDisplay(data.name)
    }
    let newColor: string | null | undefined
    if (data.colorHex !== undefined) {
      if (!isValidDisciplineColorHex(data.colorHex)) {
        return { success: false, error: "Cor inválida. Use o formato #rrggbb." }
      }
      newColor = normalizeDisciplineColorHex(data.colorHex)
    }

    if (newName === undefined && newColor === undefined) return { success: true }

    // Escopo do rename: o concurso informado pela tela; sem ele, o ativo.
    let scopeTargetId: string | null
    if (data.targetId !== undefined) {
      scopeTargetId = data.targetId
    } else {
      const { data: target } = await supabase
        .from("user_targets")
        .select("id")
        .eq("user_id", effectiveUserId)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle()
      scopeTargetId = target?.id ?? null
    }

    const existing = await fetchExistingUserDisciplines(supabase, effectiveUserId)
    if (!existing) {
      return { success: false, error: "Não foi possível verificar as disciplinas existentes." }
    }
    const scopedLink = existing.find(
      (row) => row.disciplineId === disciplineId && row.targetId === scopeTargetId,
    )

    // P2-10/A2: rename para nome já usado por OUTRA disciplina NESTE
    // concurso é duplicada — nome efetivo, global ou alias conhecido
    // (caixa/acentos/espaços/hífens ignorados), antes de qualquer escrita.
    // Nome igual só em outro concurso não bloqueia.
    if (
      newName !== undefined &&
      scopedLink &&
      findDuplicateForRename({ newName, disciplineId, targetId: scopeTargetId, existing })
    ) {
      return {
        success: false,
        error: "Já existe uma disciplina com esse nome neste concurso. Escolha outro nome.",
      }
    }

    if (scopedLink) {
      const linkId = scopedLink.linkId
      if (!linkId) {
        return { success: false, error: "Vínculo com a disciplina não encontrado neste concurso." }
      }
      const personal: Record<string, unknown> = {}
      if (newName !== undefined) personal["custom_name"] = newName
      if (newColor !== undefined) personal["custom_color_hex"] = newColor

      // Uma linha só: a do vínculo deste concurso. Os outros concursos e
      // a linha global ficam intactos.
      const { data: updated, error: personalError } = await supabase
        .from("user_disciplines")
        .update(personal)
        .eq("id", linkId)
        .eq("user_id", effectiveUserId)
        .select("id")
      if (personalError) {
        if (isMissingColumnError(personalError, "custom_name") || isMissingColumnError(personalError, "custom_color_hex")) {
          return {
            success: false,
            error: "Aparência pessoal indisponível no momento (atualização do banco pendente). Tente novamente em instantes.",
          }
        }
        return { success: false, error: personalError.message }
      }
      if (!updated || updated.length === 0) {
        return {
          success: false,
          error: "Vínculo com a disciplina não encontrado neste concurso. Nada foi alterado.",
        }
      }

      // G2.13: nome pessoal (custom_name) aparece nas Estatísticas.
      await invalidateStatisticsCenterCache(effectiveUserId)
      revalidatePath("/disciplines")
      revalidatePath("/dashboard")
      revalidatePath("/estatisticas")
      revalidatePath("/dashboard/history")
      revalidatePath("/edital")

      return { success: true }
    }

    // Sem vínculo neste concurso: com escopo informado, nunca escrever em
    // outro concurso nem no global a partir da lista de um concurso.
    if (data.targetId !== undefined) {
      return {
        success: false,
        error:
          scopeTargetId === null
            ? "Ative o concurso desta disciplina para renomear: o nome é por concurso e nada foi alterado."
            : "Vínculo com a disciplina não encontrado neste concurso. Nada foi alterado.",
      }
    }

    // Operador REAL para a decisão administrativa (modo suporte nunca concede
    // poder de catálogo: o `role` efetivo em suporte é preservado, mas a
    // escrita global exige o admin autenticado de verdade).
    const {
      data: { user: operator },
    } = await supabase.auth.getUser()
    let isAdmin = false
    if (operator) {
      try {
        await requireAdmin(supabase, operator.id)
        isAdmin = true
      } catch {
        isAdmin = false
      }
    }

    if (!isAdmin) {
      return {
        success: false,
        error: "Vínculo com a disciplina não encontrado neste concurso. Nada foi alterado.",
      }
    }

    // Manutenção de catálogo (disciplina fora do concurso ativo do admin).
    const payload: Record<string, unknown> = {}
    if (newName !== undefined) {
      // Colisão canônica: rename não pode fundir duas disciplinas.
      const collision = await findDisciplineByName(supabase, newName)
      if (collision && collision.id !== disciplineId) {
        return { success: false, error: "Já existe uma disciplina com esse nome." }
      }
      payload["name"] = newName
      payload["name_key"] = canonicalDisciplineKey(newName)
    }
    if (newColor !== undefined) payload["color_hex"] = newColor

    let { data: updatedGlobal, error } = await supabase
      .from("disciplines")
      .update(payload)
      .eq("id", disciplineId)
      .select("id")

    // Compatibilidade: banco sem as colunas G1.1/color_hex — persiste o que
    // existir, sem falhar a operação inteira.
    if (error && (isMissingColumnError(error, "name_key") || String(error.message).includes("color_hex"))) {
      const retryPayload = { ...payload }
      delete retryPayload["name_key"]
      if (isMissingColumnError(error, "color_hex") || String(error.message).includes("color_hex")) {
        delete retryPayload["color_hex"]
      }
      if (Object.keys(retryPayload).length === 0) {
        return {
          success: false,
          error: "Aparência indisponível no momento (atualização do banco pendente). Nada foi alterado.",
        }
      } else {
        const retry = await supabase
          .from("disciplines")
          .update(retryPayload)
          .eq("id", disciplineId)
          .select("id")
        error = retry.error
        updatedGlobal = retry.data
      }
    }

    if (error) return { success: false, error: error.message }
    if (!updatedGlobal || updatedGlobal.length === 0) {
      return { success: false, error: "Disciplina não encontrada. Nada foi alterado." }
    }

    // G2.13: nome GLOBAL mudou → vale para todos os alunos.
    await invalidateStatisticsCenterCache()
    revalidatePath("/disciplines")
    revalidatePath("/dashboard")
    revalidatePath("/estatisticas")
    revalidatePath("/dashboard/history")

    return { success: true }
  } catch (err) {
    const message = (err as { message?: string }).message || "Erro desconhecido."
    return { success: false, error: message }
  }
}
