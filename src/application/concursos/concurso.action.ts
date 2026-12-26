"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/infrastructure/supabase/server"
import { validateExamDateInput } from "@/application/concursos/exam-date-validation"
import {
  seedTemplateDisciplines,
  updateTemplateForeignLanguageDisplay,
} from "@/application/concursos/concurso-template-seed"
import { ensureTemplateTopicsForConcurso } from "@/application/concursos/concurso-template-topics"
import {
  getConcursoTemplate,
  isForeignLanguageChoice,
  resolveForeignLanguage,
  type ForeignLanguageChoice,
} from "@/domain/concursos/concurso-catalog"
import { getDayInSaoPaulo, daysBetweenSaoPauloDateKeys } from "@/lib/sao-paulo"
import {
  casWriteMainStudySource,
  isMainStudySourceCorrupted,
  MAIN_STUDY_SOURCE_CONFLICT_ERROR,
  MAIN_STUDY_SOURCE_CORRUPTED_ERROR,
  mutateMainStudySourceCas,
} from "@/application/edital/main-study-source-cas"

export interface ConcursoData {
  id: string
  name: string
  role: string
  banca: string
  exam_date: string | null
  exam_time: string | null
  exam_location: string | null
  exam_pdf_url: string | null
  icon?: string | null
  /** P4: id do modelo do catálogo que originou o concurso, quando houver. */
  template_id?: string | null
  /** P4: escolha Inglês/Espanhol da Língua Estrangeira, quando houver. */
  foreign_language?: ForeignLanguageChoice | null
  is_active: boolean
  is_archived: boolean
  days_remaining: number | null
  created_at: string
}

export interface CreateConcursoInput {
  name: string
  role?: string | undefined
  banca?: string | undefined
  exam_date?: string | undefined
  exam_time?: string | undefined
  exam_location?: string | undefined
  exam_pdf_url?: string | undefined
  icon?: string | null | undefined
  /** P4: modelo do catálogo (o servidor resolve as disciplinas). */
  template_id?: string | undefined
  foreign_language?: ForeignLanguageChoice | undefined
}

// Typed meta object — avoids TS4111 index-signature errors
interface ConcursoMeta {
  examName?: string | null | undefined
  role?: string | null | undefined
  banca?: string | null | undefined
  examDate?: string | null | undefined
  examTime?: string | null | undefined
  examLocation?: string | null | undefined
  examPdfUrl?: string | null | undefined
  icon?: string | null | undefined
  archived?: boolean | undefined
  templateId?: string | null | undefined
  foreignLanguage?: ForeignLanguageChoice | null | undefined
  /** Tópicos do edital no mesmo JSON — meta nunca apaga nem reescreve. */
  customEdital?: unknown
}

// ────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────

function buildMeta(
  data: Partial<CreateConcursoInput>,
  examDate: string | null,
  templateId: string | null = null,
  foreignLanguage: ForeignLanguageChoice | null = null,
): string {
  const meta: ConcursoMeta = {
    examName: data.name?.trim() || null,
    role: data.role?.trim() || null,
    banca: data.banca?.trim() || null,
    // P2-9: data já validada/normalizada (null = sem data), nunca texto cru.
    examDate,
    examTime: data.exam_time?.trim() || null,
    examLocation: data.exam_location?.trim() || null,
    examPdfUrl: data.exam_pdf_url?.trim() || null,
    icon: data.icon ?? null,
    archived: false,
    templateId,
    foreignLanguage,
  }
  return JSON.stringify(meta)
}

// SOMENTE leitura/exibição: JSON corrompido vira {} aqui, então este
// parse NUNCA pode alimentar uma escrita (apagaria meta + customEdital).
// Toda escrita de main_study_source passa pelo CAS de
// main-study-source-cas.ts, que bloqueia corrompido e conflito entre abas.
function parseMeta(raw: string | null): ConcursoMeta {
  if (!raw) return {}
  try {
    if (raw.startsWith("{")) return JSON.parse(raw) as ConcursoMeta
  } catch { /* noop */ }
  return {}
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapRow(row: any): ConcursoData {
  const meta = parseMeta(row.main_study_source as string | null)
  const targetExam = (row.target_exam as string) || "Concurso"
  const name = meta.examName || targetExam
  const role = meta.role || (row.target_role as string) || ""
  const banca = meta.banca || ""
  // P2-9: chave presente no meta (mesmo null = limpo pelo aluno) vence a
  // coluna legada; sem a chave, vale a coluna. Sem isso, limpar data/local
  // no formulário "ressuscitava" o valor antigo da coluna.
  const hasMetaKey = (key: keyof ConcursoMeta) => Object.prototype.hasOwnProperty.call(meta, key)
  const exam_date = hasMetaKey("examDate") ? meta.examDate || null : (row.exam_date as string | null) || null
  const exam_time = hasMetaKey("examTime") ? meta.examTime || null : (row.exam_time as string | null) || null
  const exam_location = hasMetaKey("examLocation")
    ? meta.examLocation || null
    : (row.exam_location as string | null) || null
  const exam_pdf_url = meta.examPdfUrl || null
  const icon = meta.icon || null
  const is_archived = Boolean(meta.archived)

  let days_remaining: number | null = null
  if (exam_date) {
    // Fase 5 da auditoria (timezone — contagem regressiva de prova):
    // `today.setHours(0,0,0,0)` zera o horário no fuso LOCAL DO RUNTIME
    // (UTC em produção), não no fuso de negócio (America/Sao_Paulo). Entre
    // 21h e 23h59 em São Paulo, "hoje" (meia-noite UTC) já apontava para o
    // dia seguinte ao dia real do aluno, subestimando os "dias restantes"
    // em 1 durante essa janela. Corrigido para comparar chaves de
    // calendário ("YYYY-MM-DD") calculadas em São Paulo.
    const todayKey = getDayInSaoPaulo(new Date())
    days_remaining = daysBetweenSaoPauloDateKeys(todayKey, exam_date)
  }

  return {
    id: row.id as string,
    name,
    role,
    banca,
    exam_date,
    exam_time,
    exam_location,
    exam_pdf_url,
    icon,
    template_id: meta.templateId || null,
    foreign_language: isForeignLanguageChoice(meta.foreignLanguage) ? meta.foreignLanguage : null,
    is_active: Boolean(row.is_active),
    is_archived,
    days_remaining,
    created_at: row.created_at as string,
  }
}

function revalidateAll() {
  revalidatePath("/dashboard")
  revalidatePath("/edital")
  revalidatePath("/planejamento")
  revalidatePath("/concursos")
  revalidatePath("/disciplines")
  revalidatePath("/dashboard/reviews")
  revalidatePath("/dashboard/history")
  // Fase G.1: /dashboard/analytics e /dashboard/questions saíram — as duas
  // agora redirecionam para /estatisticas (src/config/legacy-routes.ts).
}

// Fase 2B item 2 — concurso ativo único ATÔMICO. Antes, criar/ativar fazia
// "desativar todos" e "ativar o alvo" em chamadas separadas: entre elas o
// aluno ficava com ZERO concursos ativos (leitura concorrente) e duas
// ativações simultâneas podiam terminar com DOIS ativos. A RPC
// activate_user_target_atomic (migration 20261225_fase2b_...) trava as
// linhas do usuário, confere a meta (CAS do A2, quando checkMeta) e troca o
// ativo numa transação só — quem lê vê o estado de antes ou o de depois,
// nunca o meio. O índice parcial uq_user_targets_single_active garante no
// banco que dois ativos não coexistem nem por escrita fora desta action.
// Sem a migration aplicada, cai no caminho legado (mesma ordem de antes,
// com restauração do anterior em falha) para não quebrar ativar/criar;
// a garantia atômica vale a partir da migration.
type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>

function isMissingActivateRpc(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  if (error.code === "PGRST202" || error.code === "42883") return true
  return (
    typeof error.message === "string" &&
    error.message.includes("activate_user_target_atomic") &&
    (error.message.includes("does not exist") || error.message.includes("Could not find"))
  )
}

async function activateConcursoAtomic(
  supabase: SupabaseServerClient,
  args: {
    targetId: string
    userId: string
    checkMeta: boolean
    rawRead?: string | null
    nextRaw?: string
  },
): Promise<{ rows: number; error?: unknown }> {
  const { data, error } = await supabase.rpc("activate_user_target_atomic", {
    p_target_id: args.targetId,
    p_check_meta: args.checkMeta,
    p_expected_main_study_source: args.rawRead ?? null,
    p_new_main_study_source: args.nextRaw ?? null,
  })
  if (!error) {
    const result = data as { activated?: boolean; conflict?: boolean } | null
    // rows 0 = conflito de meta (CAS): nada foi desativado na transação,
    // o chamador relê e reaplica sobre a meta fresca (padrão do A2).
    return { rows: result?.activated ? 1 : 0 }
  }
  if (!isMissingActivateRpc(error)) return { rows: 0, error }

  // Legado (migration ainda não aplicada): desativa os demais e ativa o
  // alvo em seguida; falha é tratada pelo chamador restaurando o anterior.
  const { error: deactivateError } = await supabase
    .from("user_targets")
    .update({ is_active: false })
    .eq("user_id", args.userId)
    .neq("id", args.targetId)
  if (deactivateError) return { rows: 0, error: deactivateError }
  if (args.checkMeta) {
    return casWriteMainStudySource(supabase, {
      targetId: args.targetId,
      userId: args.userId,
      rawRead: args.rawRead ?? null,
      nextRaw: args.nextRaw ?? "",
      extra: { is_active: true },
    })
  }
  const { data: activatedRows, error: activateError } = await supabase
    .from("user_targets")
    .update({ is_active: true })
    .eq("id", args.targetId)
    .eq("user_id", args.userId)
    .select("id")
  if (activateError) return { rows: 0, error: activateError }
  return { rows: activatedRows?.length ?? 0 }
}

// ────────────────────────────────────────────────────────────
// Actions
// ────────────────────────────────────────────────────────────

export async function getConcursosAction(): Promise<{ success: boolean; concursos?: ConcursoData[]; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    const { data, error } = await supabase
      .from("user_targets")
      .select("*")
      .eq("user_id", user.id)
      .order("is_active", { ascending: false })
      .order("created_at", { ascending: false })

    if (error) return { success: false, error: "Erro ao buscar concursos." }

    const concursos = (data || []).map(row => mapRow(row))
    return { success: true, concursos }
  } catch (err) {
    console.error("getConcursosAction:", err)
    return { success: false, error: "Erro interno." }
  }
}

export async function createConcursoAction(
  input: CreateConcursoInput
): Promise<{ success: boolean; id?: string; error?: string; warning?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    // P4: modelo do catálogo resolvido no servidor. Template desconhecido
    // é recusado antes de qualquer escrita; as disciplinas vêm do modelo,
    // nunca de uma lista enviada pelo cliente.
    const template = input.template_id ? getConcursoTemplate(input.template_id) : null
    if (input.template_id && !template) {
      return { success: false, error: "Modelo de concurso não encontrado no catálogo." }
    }
    const foreignLanguage = template
      ? resolveForeignLanguage(template, input.foreign_language)
      : null
    const effectiveInput: CreateConcursoInput = template
      ? {
          ...input,
          name: input.name?.trim() || template.name,
          role: input.role?.trim() || template.role,
          banca: input.banca?.trim() || template.banca,
          icon: input.icon ?? template.icon,
        }
      : input

    if (!effectiveInput.name?.trim()) return { success: false, error: "O nome do concurso é obrigatório." }

    // P2-9: validar a data ANTES de qualquer escrita. Data passada não
    // cria concurso, não ativa nada e o concurso ativo anterior continua
    // ativo (antes a desativação vinha primeiro e a data passada era
    // aceita, desativando o concurso vigente).
    const examDate = validateExamDateInput({ examDate: input.exam_date })
    if (!examDate.ok) return { success: false, error: examDate.error }

    const { data: previousActive } = await supabase
      .from("user_targets")
      .select("id")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle()

    // Insere INATIVO primeiro: se o insert falhar, o ativo anterior não
    // foi tocado. Só depois desativa os demais e ativa o novo.
    const { data, error } = await supabase
      .from("user_targets")
      .insert({
        user_id: user.id,
        target_exam: effectiveInput.name.trim(),
        target_role: effectiveInput.role?.trim() || "",
        is_active: false,
        main_study_source: buildMeta(
          effectiveInput,
          examDate.examDate,
          template?.id ?? null,
          foreignLanguage,
        ),
      })
      .select()
      .single()

    if (error || !data) {
      console.error("createConcursoAction insert error:", error)
      return { success: false, error: "Erro ao criar concurso." }
    }

    // Fase 2B item 2: troca do ativo atômica (RPC) — sem janela de zero
    // ativos e sem dois ativos em criações simultâneas. O novo já nasceu
    // inativo acima: se a ativação falhar, o anterior continua ativo.
    const activation = await activateConcursoAtomic(supabase, {
      targetId: data.id as string,
      userId: user.id,
      checkMeta: false,
    })
    const activateError =
      activation.error ?? (activation.rows >= 1 ? null : new Error("ativação sem linha afetada"))

    if (activateError) {
      // Restaura o ativo anterior; o novo permanece cadastrado (inativo),
      // sem perda de dados, para o aluno ativar manualmente se quiser.
      if (previousActive?.id) {
        await supabase
          .from("user_targets")
          .update({ is_active: true })
          .eq("id", previousActive.id as string)
          .eq("user_id", user.id)
      }
      console.error("createConcursoAction activate error:", activateError)
      return {
        success: false,
        error: "Concurso criado, mas não foi possível ativá-lo. O concurso anterior continua ativo.",
      }
    }

    // P4: disciplinas do modelo nascem vinculadas só a este concurso,
    // zeradas; os tópicos do modelo (quando cadastrados com fonte)
    // nascem no customEdital deste concurso. Falha parcial não desfaz o
    // concurso (já criado e ativo), mas volta como aviso explícito —
    // nunca sucesso silencioso.
    let warning: string | undefined
    if (template) {
      const seed = await seedTemplateDisciplines(
        supabase,
        user.id,
        data.id as string,
        template,
        foreignLanguage,
      )
      const topics = await ensureTemplateTopicsForConcurso(supabase, {
        userId: user.id,
        targetId: data.id as string,
        template,
        foreignLanguageChoice: foreignLanguage,
        preSeeded: seed,
      })
      const warnings: string[] = []
      if (seed.failed.length > 0) {
        warnings.push(
          `${seed.failed.length} disciplina(s) do modelo não foram vinculadas: ${seed.failed.join(", ")}. Adicione manualmente em Disciplinas.`,
        )
      }
      if (topics.error) {
        warnings.push(
          `Os tópicos do modelo não foram aplicados (${topics.error}) Você pode aplicá-los depois em Meus concursos, no menu do concurso.`,
        )
      }
      if (warnings.length > 0) {
        warning = `Concurso criado, mas ${warnings.join(" ")}`
      }
    }

    revalidateAll()
    return { success: true, id: data.id as string, ...(warning ? { warning } : {}) }
  } catch (err) {
    console.error("createConcursoAction:", err)
    return { success: false, error: "Erro interno ao criar concurso." }
  }
}

export async function updateConcursoAction(
  id: string,
  input: Partial<CreateConcursoInput>
): Promise<{ success: boolean; error?: string; warning?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    // A2: meta e customEdital no mesmo JSON — escrita CAS sobre o valor
    // lido. Conflito com outra aba relê e reaplica só os campos do input
    // sobre a meta fresca (tópicos e demais campos dela preservados);
    // JSON corrompido bloqueia sem sobrescrever (antes parseMeta virava
    // {} e a gravação apagava meta + tópicos).
    const outcome = await mutateMainStudySourceCas({
      // select("*"): a data legada pode estar na coluna exam_date ou só no
      // meta — sem depender de a coluna existir no schema atual.
      read: async () => {
        const { data, error } = await supabase
          .from("user_targets")
          .select("*")
          .eq("id", id)
          .eq("user_id", user.id)
          .maybeSingle()
        return { row: data, error }
      },
      write: ({ rawRead, nextRaw, extra }) =>
        casWriteMainStudySource(supabase, { targetId: id, userId: user.id, rawRead, nextRaw, extra }),
      mutate: ({ row: existing, parsed }) => {
        const currentMeta = parsed.meta as ConcursoMeta
        const existingExamDate =
          currentMeta.examDate || ((existing as { exam_date?: string | null }).exam_date ?? null)

        // P2-9: só valida quando a data vem no input. Manter a mesma data que
        // já passou não trava a edição dos outros campos; trocar para outra
        // data passada é recusado e nada é gravado. Campo vazio limpa a data.
        let mergedExamDate = existingExamDate
        if (input.exam_date !== undefined) {
          const examDate = validateExamDateInput({
            examDate: input.exam_date,
            existingExamDate,
          })
          if (!examDate.ok) return { kind: "error" as const, error: examDate.error }
          mergedExamDate = examDate.examDate
        }

        const mergedMeta: ConcursoMeta = {
          ...currentMeta,
          examName: input.name?.trim() ?? currentMeta.examName ?? (existing.target_exam as string | null),
          role: input.role?.trim() ?? currentMeta.role ?? (existing.target_role as string | null),
          banca: input.banca !== undefined ? input.banca.trim() || null : currentMeta.banca,
          examDate: mergedExamDate,
          examTime: input.exam_time !== undefined ? input.exam_time.trim() || null : currentMeta.examTime,
          examLocation:
            input.exam_location !== undefined ? input.exam_location.trim() || null : currentMeta.examLocation,
          examPdfUrl:
            input.exam_pdf_url !== undefined ? input.exam_pdf_url.trim() || null : currentMeta.examPdfUrl,
          icon: input.icon !== undefined ? input.icon : currentMeta.icon,
          archived: currentMeta.archived ?? false,
          templateId: currentMeta.templateId ?? null,
          foreignLanguage:
            input.foreign_language !== undefined && isForeignLanguageChoice(input.foreign_language)
              ? input.foreign_language
              : (currentMeta.foreignLanguage ?? null),
        }

        return {
          kind: "write" as const,
          meta: mergedMeta as Record<string, unknown>,
          extra: {
            target_exam: input.name?.trim() ?? (existing.target_exam as string),
            target_role: input.role?.trim() ?? (existing.target_role as string | null),
          },
          result: {
            templateId: currentMeta.templateId ?? null,
            previousForeignLanguage: currentMeta.foreignLanguage ?? null,
          },
        }
      },
    })
    if (outcome.status === "not-found") return { success: false, error: "Concurso não encontrado." }
    if (outcome.status === "corrupted") {
      return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
    }
    if (outcome.status === "conflict") {
      return { success: false, error: MAIN_STUDY_SOURCE_CONFLICT_ERROR }
    }
    if (outcome.status === "rejected") return { success: false, error: outcome.error }
    if (outcome.status === "error") return { success: false, error: "Erro ao atualizar concurso." }

    // P4: trocar Inglês/Espanhol atualiza só o nome exibido do vínculo da
    // Língua Estrangeira neste concurso (uma disciplina só, sem tocar em
    // sessões/progresso nem em outros concursos) e troca os tópicos do
    // modelo para os do idioma novo (os da variante antiga do modelo
    // saem; tópicos do aluno e o progresso das outras disciplinas ficam).
    const template = getConcursoTemplate(outcome.result.templateId)
    let warning: string | undefined
    if (
      template &&
      input.foreign_language !== undefined &&
      isForeignLanguageChoice(input.foreign_language) &&
      input.foreign_language !== outcome.result.previousForeignLanguage
    ) {
      await updateTemplateForeignLanguageDisplay(
        supabase,
        user.id,
        id,
        template,
        input.foreign_language,
      )
      const topics = await ensureTemplateTopicsForConcurso(supabase, {
        userId: user.id,
        targetId: id,
        template,
        foreignLanguageChoice: input.foreign_language,
      })
      if (topics.error) {
        warning = `Idioma atualizado, mas os tópicos do modelo não foram trocados (${topics.error}) Aplique o modelo de novo pelo menu do concurso.`
      }
    }

    revalidateAll()
    return { success: true, ...(warning ? { warning } : {}) }
  } catch (err) {
    console.error("updateConcursoAction:", err)
    return { success: false, error: "Erro interno." }
  }
}

export async function duplicateConcursoAction(
  id: string,
): Promise<{ success: boolean; error?: string; warning?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    const { data: original } = await supabase
      .from("user_targets")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single()

    if (!original) return { success: false, error: "Concurso não encontrado." }

    // A2: duplicar JSON corrompido criaria uma cópia vazia sem aviso
    // (parseMeta -> {}), perdendo meta + tópicos na cópia. Bloqueia.
    if (isMainStudySourceCorrupted(original.main_study_source)) {
      return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
    }
    const meta = parseMeta(original.main_study_source as string | null)
    const newMeta: ConcursoMeta = {
      ...meta,
      examName: `${meta.examName || (original.target_exam as string)} (Cópia)`,
      archived: false,
    }

    const { data: copy, error } = await supabase
      .from("user_targets")
      .insert({
        user_id: user.id,
        target_exam: `${original.target_exam as string} (Cópia)`,
        target_role: (original.target_role as string) || "",
        is_active: false,
        main_study_source: JSON.stringify(newMeta),
      })
      .select("id")
      .single()

    if (error || !copy) return { success: false, error: "Erro ao duplicar concurso." }

    // P4: cópia de concurso do catálogo nasce com as disciplinas do modelo
    // zeradas e escopadas à cópia (progresso marcado do original não é
    // copiado: ele é escopado ao concurso). Os tópicos do modelo são
    // completados na cópia sem duplicar os que já vieram no customEdital
    // copiado.
    const template = getConcursoTemplate(meta.templateId)
    let warning: string | undefined
    if (template) {
      const seed = await seedTemplateDisciplines(
        supabase,
        user.id,
        copy.id as string,
        template,
        meta.foreignLanguage,
      )
      const topics = await ensureTemplateTopicsForConcurso(supabase, {
        userId: user.id,
        targetId: copy.id as string,
        template,
        foreignLanguageChoice: meta.foreignLanguage,
        preSeeded: seed,
      })
      if (topics.error) {
        warning = `Cópia criada, mas os tópicos do modelo não foram completados nela (${topics.error})`
      }
    }

    revalidatePath("/concursos")
    return { success: true, ...(warning ? { warning } : {}) }
  } catch (err) {
    console.error("duplicateConcursoAction:", err)
    return { success: false, error: "Erro interno." }
  }
}

/**
 * Aplica um modelo do catálogo a um concurso JÁ EXISTENTE (criado pelo
 * modelo antes de os tópicos existirem, ou cadastrado manualmente):
 * vincula as disciplinas que faltam e completa os tópicos do modelo no
 * customEdital deste concurso. Idempotente e sem apagar progresso —
 * tópicos existentes, estatísticas e marcações ficam como estão; só
 * entra o que falta. Genérico: qualquer modelo com tópicos, qualquer
 * concurso do usuário (o servidor resolve o modelo pelo id; nenhuma
 * lista de tópicos vem do cliente).
 */
export async function applyConcursoTemplateTopicsAction(
  id: string,
  input: { template_id: string; foreign_language?: ForeignLanguageChoice },
): Promise<{
  success: boolean
  error?: string
  added?: number
  alreadyPresent?: number
  warning?: string
}> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    const template = getConcursoTemplate(input.template_id)
    if (!template) {
      return { success: false, error: "Modelo de concurso não encontrado no catálogo." }
    }

    const { data: existing } = await supabase
      .from("user_targets")
      .select("id, main_study_source")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle()
    if (!existing) return { success: false, error: "Concurso não encontrado." }
    if (isMainStudySourceCorrupted(existing.main_study_source)) {
      return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
    }

    // Sem idioma no input, mantém o que já estava no concurso (ou o
    // padrão do modelo) — nunca troca o idioma do aluno por acidente.
    const currentMeta = parseMeta(existing.main_study_source as string | null)
    const foreignLanguage = resolveForeignLanguage(
      template,
      input.foreign_language ?? currentMeta.foreignLanguage,
    )

    const topics = await ensureTemplateTopicsForConcurso(supabase, {
      userId: user.id,
      targetId: id,
      template,
      foreignLanguageChoice: foreignLanguage,
    })
    if (topics.error) return { success: false, error: topics.error }
    if (!topics.applied) {
      return {
        success: false,
        error: "Este modelo ainda não tem tópicos detalhados cadastrados.",
      }
    }

    // Nome exibido da Língua Estrangeira acompanha o idioma aplicado.
    if (template.foreignLanguageDiscipline && foreignLanguage) {
      await updateTemplateForeignLanguageDisplay(
        supabase,
        user.id,
        id,
        template,
        foreignLanguage,
      )
    }

    revalidateAll()
    return {
      success: true,
      added: topics.added,
      alreadyPresent: topics.alreadyPresent,
      ...(topics.failedDisciplines.length > 0
        ? {
            warning: `${topics.failedDisciplines.length} disciplina(s) do modelo não foram vinculadas: ${topics.failedDisciplines.join(", ")}.`,
          }
        : {}),
    }
  } catch (err) {
    console.error("applyConcursoTemplateTopicsAction:", err)
    return { success: false, error: "Erro interno ao aplicar os tópicos do modelo." }
  }
}

export async function setActiveConcursoAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    // P2-9: conferir o destino ANTES de desativar qualquer um — antes, um
    // id inválido/falha deixava o aluno sem concurso ativo. Ativar
    // manualmente um concurso cuja prova já passou continua permitido
    // (escolha explícita do aluno; o bloqueio é salvar data passada como
    // prova futura na criação/edição).
    const { data: existing } = await supabase
      .from("user_targets")
      .select("main_study_source")
      .eq("id", id)
      .eq("user_id", user.id)
      .single()

    if (!existing) return { success: false, error: "Concurso não encontrado." }

    // A2: corrompido bloqueia ANTES de desativar qualquer concurso —
    // ativar gravando {} apagaria meta + customEdital.
    if (isMainStudySourceCorrupted(existing.main_study_source)) {
      return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
    }

    const { data: previousActive } = await supabase
      .from("user_targets")
      .select("id")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle()

    // Fase 2B item 2: ativar o selecionado + desarquivar + desativar os
    // demais numa transação só (RPC), com o CAS da meta dentro dela:
    // conflito de meta não desativa ninguém e o loop do A2 relê/reaplica
    // archived=false sobre a meta fresca, preservando a outra aba.
    const outcome = await mutateMainStudySourceCas({
      read: async () => {
        const { data, error } = await supabase
          .from("user_targets")
          .select("main_study_source")
          .eq("id", id)
          .eq("user_id", user.id)
          .maybeSingle()
        return { row: data, error }
      },
      write: ({ rawRead, nextRaw }) =>
        activateConcursoAtomic(supabase, {
          targetId: id,
          userId: user.id,
          checkMeta: true,
          rawRead,
          nextRaw,
        }),
      mutate: ({ parsed }) => ({
        kind: "write" as const,
        meta: { ...parsed.meta, archived: false },
        extra: { is_active: true },
        result: null,
      }),
    })

    if (outcome.status !== "ok") {
      if (previousActive?.id && previousActive.id !== id) {
        await supabase
          .from("user_targets")
          .update({ is_active: true })
          .eq("id", previousActive.id as string)
          .eq("user_id", user.id)
      }
      if (outcome.status === "corrupted") {
        return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
      }
      if (outcome.status === "conflict") {
        return { success: false, error: MAIN_STUDY_SOURCE_CONFLICT_ERROR }
      }
      return { success: false, error: "Erro ao ativar concurso. O concurso anterior continua ativo." }
    }

    revalidateAll()
    return { success: true }
  } catch (err) {
    console.error("setActiveConcursoAction:", err)
    return { success: false, error: "Erro interno." }
  }
}

export async function archiveConcursoAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    // A2: arquivar/desarquivar via CAS. A intenção (toggle sobre o valor
    // da PRIMEIRA leitura) é memorizada: em conflito, reaplica o mesmo
    // estado final sobre a meta fresca — nunca inverte de novo o que a
    // outra aba acabou de fazer. Corrompido bloqueia sem sobrescrever.
    let intendedArchived: boolean | null = null
    const outcome = await mutateMainStudySourceCas({
      read: async () => {
        const { data, error } = await supabase
          .from("user_targets")
          .select("main_study_source, is_active")
          .eq("id", id)
          .eq("user_id", user.id)
          .maybeSingle()
        return { row: data, error }
      },
      write: ({ rawRead, nextRaw, extra }) =>
        casWriteMainStudySource(supabase, { targetId: id, userId: user.id, rawRead, nextRaw, extra }),
      mutate: ({ parsed }) => {
        if (intendedArchived === null) intendedArchived = !parsed.meta["archived"]
        return {
          kind: "write" as const,
          meta: { ...parsed.meta, archived: intendedArchived },
          extra: { is_active: false },
          result: null,
        }
      },
    })
    if (outcome.status === "not-found") return { success: false, error: "Concurso não encontrado." }
    if (outcome.status === "corrupted") {
      return { success: false, error: MAIN_STUDY_SOURCE_CORRUPTED_ERROR }
    }
    if (outcome.status === "conflict") {
      return { success: false, error: MAIN_STUDY_SOURCE_CONFLICT_ERROR }
    }
    if (outcome.status !== "ok") return { success: false, error: "Erro ao arquivar concurso." }

    revalidatePath("/concursos")
    revalidatePath("/dashboard")
    return { success: true }
  } catch (err) {
    console.error("archiveConcursoAction:", err)
    return { success: false, error: "Erro interno." }
  }
}

export async function deleteConcursoAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    const { data: existing } = await supabase
      .from("user_targets")
      .select("id")
      .eq("id", id)
      .eq("user_id", user.id)
      .single()

    if (!existing) return { success: false, error: "Concurso não encontrado." }

    // Excluir somente o concurso. Planos de estudo e histórico NÃO são vinculados
    // a um concurso (não possuem target_id), portanto preservá-los evita perda de dados.

    const { error } = await supabase
      .from("user_targets")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)

    if (error) {
      console.error("[deleteConcursoAction] Erro no supabase:", error)
      return { success: false, error: "Erro ao excluir concurso: " + error.message }
    }

    revalidateAll()
    return { success: true }
  } catch (err) {
    console.error("deleteConcursoAction:", err)
    return { success: false, error: "Erro interno ao excluir concurso." }
  }
}
