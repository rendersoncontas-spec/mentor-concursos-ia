/**
 * Seed de tópicos de um modelo do catálogo no edital do aluno (genérico).
 *
 * Vale para QUALQUER modelo com tópicos cadastrados com fonte e para
 * qualquer usuário: criar um concurso pelo modelo semeia os tópicos, e
 * aplicar o modelo a um concurso já existente completa só o que falta.
 * Nada aqui assume um concurso/banca específico.
 *
 * Garantias:
 * - Idempotente: ids determinísticos (`<modelo>:<disciplina>:<código>`);
 *   reaplicar não duplica tópico.
 * - Não apaga progresso: tópicos existentes (do modelo ou criados pelo
 *   aluno) ficam como estão, com estatísticas e ordem; o progresso
 *   marcado vive em `edital_topic_progress` (usuário + concurso + id do
 *   tópico) e não é tocado. Só entram os tópicos que faltam, no fim da
 *   lista de cada disciplina.
 * - Isolado por concurso: escreve só no `customEdital` do `targetId`
 *   dado, via CAS de `main_study_source` (conflito com outra aba relê e
 *   reaplica o merge; JSON corrompido bloqueia sem sobrescrever).
 * - Troca de idioma: na disciplina de língua estrangeira, os tópicos da
 *   variante antiga DO MODELO saem e entram os do idioma novo; tópicos
 *   criados pelo aluno nessa disciplina ficam.
 */

import { type SupabaseClient } from "@supabase/supabase-js"

import {
  resolveForeignLanguage,
  type ConcursoTemplate,
  type ForeignLanguageChoice,
} from "@/domain/concursos/concurso-catalog"
import {
  resolveTemplateTopics,
  templateHasTopics,
  templateTopicIdPrefix,
  templateTopicSlug,
  type ResolvedTemplateDisciplineTopics,
} from "@/domain/concursos/concurso-template-topics"
import type { EditalTopicItem } from "@/application/edital/edital-topics"
import {
  casWriteMainStudySource,
  mutateMainStudySourceCas,
} from "@/application/edital/main-study-source-cas"

import {
  seedTemplateDisciplines,
  type TemplateSeedResult,
} from "./concurso-template-seed"

export interface TemplateTopicsMergeResult {
  customEdital: Record<string, EditalTopicItem[]>
  /** Tópicos do modelo que entraram agora. */
  added: number
  /** Tópicos do modelo que já estavam no edital (nada duplicado). */
  alreadyPresent: number
  /** Tópicos da variante antiga de idioma removidos na troca. */
  removedVariantTopics: number
}

/** Título comparável: sem código do edital, sem acento/caixa/pontuação final. */
function comparableTitle(title: string): string {
  return title
    .trim()
    .replace(/^\d+(?:\.\d+)*\s+/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\.+$/, "")
}

export interface TemplateTopicsDisciplineInput
  extends ResolvedTemplateDisciplineTopics {
  disciplineId: string
}

/**
 * Merge puro (testável) dos tópicos do modelo sobre o `customEdital`
 * atual. Disciplinas fora do modelo e chaves antigas ficam intactas.
 */
export function mergeTemplateTopicsIntoCustomEdital(
  existing: Record<string, EditalTopicItem[]>,
  template: Pick<ConcursoTemplate, "id">,
  disciplines: readonly TemplateTopicsDisciplineInput[],
  foreignLanguage: ForeignLanguageChoice | null,
): TemplateTopicsMergeResult {
  const customEdital: Record<string, EditalTopicItem[]> = { ...existing }
  let added = 0
  let alreadyPresent = 0
  let removedVariantTopics = 0

  for (const discipline of disciplines) {
    if (discipline.topics.length === 0) continue
    const current = customEdital[discipline.disciplineId] ?? []

    // Troca de idioma: remove só os tópicos DO MODELO da outra variante.
    let kept = current
    if (discipline.isForeignLanguage && foreignLanguage) {
      const prefix = templateTopicIdPrefix(template.id, discipline.disciplineName)
      const currentVariantPrefix = `${prefix}${templateTopicSlug(foreignLanguage)}:`
      kept = current.filter((topic) => {
        const isOtherVariant =
          topic.id.startsWith(prefix) && !topic.id.startsWith(currentVariantPrefix)
        if (isOtherVariant) removedVariantTopics += 1
        return !isOtherVariant
      })
    }

    const existingIds = new Set(kept.map((topic) => topic.id))
    const existingTitles = new Set(
      kept.map((topic) => comparableTitle(topic.title)),
    )
    const existingExactTitles = new Set(kept.map((topic) => topic.title))
    // Título sem código repetido na mesma disciplina (ex.: "Conceito" em
    // 3.2.1 e 8.1) não identifica um item só: nesses casos, só o id ou o
    // título exato com código contam como "já existe".
    const templateTitleCounts = new Map<string, number>()
    for (const topic of discipline.topics) {
      const key = comparableTitle(topic.title)
      templateTitleCounts.set(key, (templateTitleCounts.get(key) ?? 0) + 1)
    }
    let nextNumber =
      kept.reduce((max, topic) => Math.max(max, topic.number), 0) + 1

    const merged = [...kept]
    for (const topic of discipline.topics) {
      // Já existe pelo id do modelo OU o aluno já tinha cadastrado o
      // mesmo item manualmente (mesmo título, com ou sem o código):
      // não duplica e preserva o tópico/progresso que já estava lá.
      const comparable = comparableTitle(topic.title)
      if (
        existingIds.has(topic.id) ||
        existingExactTitles.has(topic.title) ||
        (templateTitleCounts.get(comparable) === 1 &&
          existingTitles.has(comparable))
      ) {
        alreadyPresent += 1
        continue
      }
      merged.push({
        id: topic.id,
        number: nextNumber,
        title: topic.title,
        correct: 0,
        wrong: 0,
        questions: 0,
        accuracy: 0,
        lastStudy: null,
        studyCount: 0,
        link: null,
      })
      nextNumber += 1
      added += 1
      existingIds.add(topic.id)
      existingTitles.add(comparable)
      existingExactTitles.add(topic.title)
    }
    customEdital[discipline.disciplineId] = merged
  }

  return { customEdital, added, alreadyPresent, removedVariantTopics }
}

export interface EnsureTemplateTopicsResult {
  /** `false` quando o modelo não tem tópicos cadastrados (nada a fazer). */
  applied: boolean
  added: number
  alreadyPresent: number
  removedVariantTopics: number
  /** Disciplinas do modelo que não puderam ser vinculadas. */
  failedDisciplines: string[]
  error?: string
}

/**
 * Garante disciplinas + tópicos do modelo neste concurso. Usado ao criar
 * pelo catálogo, ao duplicar e ao aplicar o modelo a um concurso já
 * existente. `preSeeded` evita semear as disciplinas duas vezes quando o
 * chamador já semeou (criação).
 */
export async function ensureTemplateTopicsForConcurso(
  supabase: SupabaseClient,
  args: {
    userId: string
    targetId: string
    template: ConcursoTemplate
    foreignLanguageChoice?: unknown
    preSeeded?: TemplateSeedResult
  },
): Promise<EnsureTemplateTopicsResult> {
  const { userId, targetId, template } = args
  if (!templateHasTopics(template)) {
    return {
      applied: false,
      added: 0,
      alreadyPresent: 0,
      removedVariantTopics: 0,
      failedDisciplines: [],
    }
  }

  const foreignLanguage = resolveForeignLanguage(
    template,
    args.foreignLanguageChoice,
  )
  const seed =
    args.preSeeded ??
    (await seedTemplateDisciplines(
      supabase,
      userId,
      targetId,
      template,
      foreignLanguage,
    ))

  const disciplineIdByName = new Map(
    seed.disciplines.map((d) => [d.name, d.disciplineId]),
  )
  const resolved: TemplateTopicsDisciplineInput[] = resolveTemplateTopics(
    template,
    foreignLanguage,
  )
    .filter((discipline) => disciplineIdByName.has(discipline.disciplineName))
    .map((discipline) => ({
      ...discipline,
      disciplineId: disciplineIdByName.get(discipline.disciplineName) as string,
    }))

  if (resolved.length === 0) {
    return {
      applied: false,
      added: 0,
      alreadyPresent: 0,
      removedVariantTopics: 0,
      failedDisciplines: seed.failed,
      error: "Nenhuma disciplina do modelo pôde ser vinculada.",
    }
  }

  // CAS: o merge é reaplicado sobre o valor fresco a cada tentativa, então
  // uma edição simultânea em outra aba não é sobrescrita. Meta e demais
  // chaves do JSON são preservadas; só `customEdital` (e o vínculo com o
  // modelo/idioma) muda.
  const outcome = await mutateMainStudySourceCas({
    read: async () => {
      const { data, error } = await supabase
        .from("user_targets")
        .select("main_study_source")
        .eq("id", targetId)
        .eq("user_id", userId)
        .maybeSingle()
      return { row: data, error }
    },
    write: ({ rawRead, nextRaw }) =>
      casWriteMainStudySource(supabase, { targetId, userId, rawRead, nextRaw }),
    mutate: ({ parsed }) => {
      const merge = mergeTemplateTopicsIntoCustomEdital(
        parsed.customEdital,
        template,
        resolved,
        foreignLanguage,
      )
      return {
        kind: "write" as const,
        meta: {
          ...parsed.meta,
          templateId: template.id,
          ...(foreignLanguage ? { foreignLanguage } : {}),
          customEdital: merge.customEdital,
        },
        result: merge,
      }
    },
  })

  if (outcome.status !== "ok") {
    let error = "Não foi possível aplicar os tópicos do modelo."
    if (outcome.status === "corrupted") {
      error =
        "Os dados do concurso estão corrompidos; os tópicos não foram aplicados para não apagar seu edital."
    } else if (outcome.status === "conflict") {
      error =
        "Este concurso foi alterado em outra aba; recarregue e tente aplicar os tópicos de novo."
    } else if (outcome.status === "not-found") {
      error = "Concurso não encontrado."
    }
    return {
      applied: false,
      added: 0,
      alreadyPresent: 0,
      removedVariantTopics: 0,
      failedDisciplines: seed.failed,
      error,
    }
  }

  return {
    applied: true,
    added: outcome.result.added,
    alreadyPresent: outcome.result.alreadyPresent,
    removedVariantTopics: outcome.result.removedVariantTopics,
    failedDisciplines: seed.failed,
  }
}
