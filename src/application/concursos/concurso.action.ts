"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/infrastructure/supabase/server"
import { validateExamDateInput } from "@/application/concursos/exam-date-validation"
import {
  seedTemplateDisciplines,
  updateTemplateForeignLanguageDisplay,
} from "@/application/concursos/concurso-template-seed"
import {
  getConcursoTemplate,
  isForeignLanguageChoice,
  resolveForeignLanguage,
  type ForeignLanguageChoice,
} from "@/domain/concursos/concurso-catalog"
import { getDayInSaoPaulo, daysBetweenSaoPauloDateKeys } from "@/lib/sao-paulo"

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
  /** P4: modelo do catálogo que originou o concurso (ex.: "prf-2021"). */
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

    const { error: deactivateError } = await supabase
      .from("user_targets")
      .update({ is_active: false })
      .eq("user_id", user.id)
      .neq("id", data.id as string)
    const { error: activateError } = deactivateError
      ? { error: deactivateError }
      : await supabase
          .from("user_targets")
          .update({ is_active: true })
          .eq("id", data.id as string)
          .eq("user_id", user.id)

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
    // zeradas. Falha parcial não desfaz o concurso (já criado e ativo),
    // mas volta como aviso explícito — nunca sucesso silencioso.
    let warning: string | undefined
    if (template) {
      const seed = await seedTemplateDisciplines(
        supabase,
        user.id,
        data.id as string,
        template,
        foreignLanguage,
      )
      if (seed.failed.length > 0) {
        warning =
          `Concurso criado, mas ${seed.failed.length} disciplina(s) do modelo não foram vinculadas: ` +
          `${seed.failed.join(", ")}. Adicione manualmente em Disciplinas.`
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
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) return { success: false, error: "Não autenticado." }

    // select("*"): a data legada pode estar na coluna exam_date ou só no
    // meta — sem depender de a coluna existir no schema atual.
    const { data: existing } = await supabase
      .from("user_targets")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single()

    if (!existing) return { success: false, error: "Concurso não encontrado." }

    const currentMeta = parseMeta(existing.main_study_source as string | null)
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
      if (!examDate.ok) return { success: false, error: examDate.error }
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

    const { error } = await supabase
      .from("user_targets")
      .update({
        target_exam: input.name?.trim() ?? (existing.target_exam as string),
        target_role: input.role?.trim() ?? (existing.target_role as string | null),
        main_study_source: JSON.stringify(mergedMeta),
      })
      .eq("id", id)
      .eq("user_id", user.id)

    if (error) return { success: false, error: "Erro ao atualizar concurso." }

    // P4: trocar Inglês/Espanhol atualiza só o nome exibido do vínculo da
    // Língua Estrangeira neste concurso (uma disciplina só, sem tocar em
    // sessões/progresso nem em outros concursos).
    const template = getConcursoTemplate(currentMeta.templateId)
    if (
      template &&
      input.foreign_language !== undefined &&
      isForeignLanguageChoice(input.foreign_language) &&
      input.foreign_language !== currentMeta.foreignLanguage
    ) {
      await updateTemplateForeignLanguageDisplay(
        supabase,
        user.id,
        id,
        template,
        input.foreign_language,
      )
    }

    revalidateAll()
    return { success: true }
  } catch (err) {
    console.error("updateConcursoAction:", err)
    return { success: false, error: "Erro interno." }
  }
}

export async function duplicateConcursoAction(id: string): Promise<{ success: boolean; error?: string }> {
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
    // zeradas e escopadas à cópia (progresso do original não é copiado).
    const template = getConcursoTemplate(meta.templateId)
    if (template) {
      await seedTemplateDisciplines(
        supabase,
        user.id,
        copy.id as string,
        template,
        meta.foreignLanguage,
      )
    }

    revalidatePath("/concursos")
    return { success: true }
  } catch (err) {
    console.error("duplicateConcursoAction:", err)
    return { success: false, error: "Erro interno." }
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

    const { data: previousActive } = await supabase
      .from("user_targets")
      .select("id")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle()

    const meta = parseMeta(existing.main_study_source as string | null)
    const updatedMeta: ConcursoMeta = { ...meta, archived: false }

    // 1. Desativar os demais (nunca o selecionado)
    const { error: deactivateError } = await supabase
      .from("user_targets")
      .update({ is_active: false })
      .eq("user_id", user.id)
      .neq("id", id)
    if (deactivateError) return { success: false, error: "Erro ao ativar concurso." }

    // 2. Ativar o selecionado + desarquivar
    const { error } = await supabase
      .from("user_targets")
      .update({ is_active: true, main_study_source: JSON.stringify(updatedMeta) })
      .eq("id", id)
      .eq("user_id", user.id)

    if (error) {
      if (previousActive?.id && previousActive.id !== id) {
        await supabase
          .from("user_targets")
          .update({ is_active: true })
          .eq("id", previousActive.id as string)
          .eq("user_id", user.id)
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

    const { data: existing } = await supabase
      .from("user_targets")
      .select("main_study_source, is_active")
      .eq("id", id)
      .eq("user_id", user.id)
      .single()

    if (!existing) return { success: false, error: "Concurso não encontrado." }

    const meta = parseMeta(existing.main_study_source as string | null)
    const isCurrentlyArchived = Boolean(meta.archived)
    const updatedMeta: ConcursoMeta = { ...meta, archived: !isCurrentlyArchived }

    const { error } = await supabase
      .from("user_targets")
      .update({ is_active: false, main_study_source: JSON.stringify(updatedMeta) })
      .eq("id", id)
      .eq("user_id", user.id)

    if (error) return { success: false, error: "Erro ao arquivar concurso." }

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
