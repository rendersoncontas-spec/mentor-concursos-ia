/**
 * Tópicos detalhados de um modelo do catálogo de concursos (genérico).
 *
 * O site é para qualquer usuário e qualquer concurso: um modelo do
 * catálogo (hoje só a PRF 2021, amanhã outros) pode declarar os tópicos
 * do seu edital, sempre com a fonte citada, e o restante do sistema
 * (seed, merge no `customEdital`, progresso por concurso) funciona igual
 * para qualquer modelo — nada aqui assume um concurso, uma banca ou um
 * aluno específico.
 *
 * Regra de cadastro: tópico de modelo só entra com fonte verificável
 * (edital oficial, item e data). Sem fonte, o modelo declara só as
 * disciplinas e os tópicos continuam manuais/importados pelo aluno.
 */

export type ForeignLanguageChoice = "Inglês" | "Espanhol"

/** Um item numerado do edital (ex.: código "4.1", título sem o código). */
export interface ConcursoTemplateTopic {
  /** Numeração como está no edital (ex.: "1", "4.1", "3.3.2"). */
  code: string
  /** Texto do item, sem a numeração (a exibição junta código + título). */
  title: string
}

/** Fonte oficial dos tópicos de um modelo — obrigatória para cadastrar. */
export interface ConcursoTemplateTopicsSource {
  /** Ex.: "Edital Concurso PRF nº 1, de 18/01/2021, item 24.2.1". */
  label: string
  /** URL oficial da fonte (banca/órgão), quando houver. */
  url?: string
  /** Retificações/conferências aplicadas sobre a fonte principal. */
  detail?: string
}

/**
 * Campos de tópicos que qualquer modelo do catálogo pode declarar.
 * `topicsByDiscipline` é indexado pelo nome global da disciplina
 * (o mesmo nome em `disciplines`); a disciplina de língua estrangeira,
 * quando o modelo tem escolha de idioma, usa `foreignLanguageTopics`
 * (uma lista por idioma — o aluno recebe só a do idioma escolhido).
 */
export interface ConcursoTemplateTopicsDef {
  topicsSource?: ConcursoTemplateTopicsSource
  topicsByDiscipline?: Readonly<
    Record<string, readonly ConcursoTemplateTopic[]>
  >
  foreignLanguageTopics?: Readonly<
    Partial<Record<ForeignLanguageChoice, readonly ConcursoTemplateTopic[]>>
  >
}

/** Tópico do modelo já resolvido para semear no edital do aluno. */
export interface ResolvedTemplateTopic {
  /**
   * Id determinístico e estável entre reaplicações:
   * `<templateId>:<disciplina>:<código>` (com o idioma no meio quando a
   * disciplina é a de língua estrangeira). É a chave do progresso em
   * `edital_topic_progress` (escopado por usuário + concurso), então
   * reaplicar o modelo nunca duplica tópico nem apaga o que foi marcado.
   */
  id: string
  code: string
  /** Título exibido ao aluno: "4.1 Emprego de elementos…". */
  title: string
}

export interface ResolvedTemplateDisciplineTopics {
  /** Nome global da disciplina (`disciplines.name`). */
  disciplineName: string
  /** `true` só na disciplina de língua estrangeira com escolha. */
  isForeignLanguage: boolean
  topics: ResolvedTemplateTopic[]
}

/** Slug estável para ids: minúsculas, sem acento, hífen no lugar do resto. */
export function templateTopicSlug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export function templateTopicId(
  templateId: string,
  disciplineName: string,
  code: string,
  variant?: string | null,
): string {
  const parts = [templateId, templateTopicSlug(disciplineName)]
  if (variant) parts.push(templateTopicSlug(variant))
  parts.push(code)
  return parts.join(":")
}

/**
 * Prefixo dos ids de tópico de uma disciplina neste modelo. Serve para
 * reconhecer tópicos que vieram do modelo (ex.: trocar o idioma remove
 * só os tópicos da variante antiga, nunca tópicos criados pelo aluno).
 */
export function templateTopicIdPrefix(
  templateId: string,
  disciplineName: string,
): string {
  return `${templateId}:${templateTopicSlug(disciplineName)}:`
}

interface TemplateTopicsShape extends ConcursoTemplateTopicsDef {
  id: string
  disciplines: readonly string[]
  foreignLanguageDiscipline?: string
}

/**
 * Tópicos do modelo na ordem das disciplinas do edital, já com a
 * variante de idioma resolvida (só a lista do idioma escolhido entra).
 * Modelo sem tópicos cadastrados devolve listas vazias — o seed de
 * disciplinas continua funcionando como antes.
 */
export function resolveTemplateTopics(
  template: TemplateTopicsShape,
  foreignLanguage: ForeignLanguageChoice | null,
): ResolvedTemplateDisciplineTopics[] {
  return template.disciplines.map((disciplineName) => {
    const isForeignLanguage =
      disciplineName === template.foreignLanguageDiscipline
    const raw =
      isForeignLanguage && foreignLanguage
        ? (template.foreignLanguageTopics?.[foreignLanguage] ?? [])
        : (template.topicsByDiscipline?.[disciplineName] ?? [])
    return {
      disciplineName,
      isForeignLanguage,
      topics: raw.map((topic) => ({
        id: templateTopicId(
          template.id,
          disciplineName,
          topic.code,
          isForeignLanguage ? foreignLanguage : null,
        ),
        code: topic.code,
        title: `${topic.code} ${topic.title}`,
      })),
    }
  })
}

/** Total de tópicos que o modelo semeia para a escolha de idioma dada. */
export function countTemplateTopics(
  template: TemplateTopicsShape,
  foreignLanguage: ForeignLanguageChoice | null,
): number {
  return resolveTemplateTopics(template, foreignLanguage).reduce(
    (sum, discipline) => sum + discipline.topics.length,
    0,
  )
}

/** O modelo tem tópicos detalhados cadastrados (com fonte)? */
export function templateHasTopics(
  template: TemplateTopicsShape,
): boolean {
  if (!template.topicsSource) return false
  const byDiscipline = Object.values(template.topicsByDiscipline ?? {}).some(
    (topics) => topics.length > 0,
  )
  const byLanguage = Object.values(template.foreignLanguageTopics ?? {}).some(
    (topics) => (topics?.length ?? 0) > 0,
  )
  return byDiscipline || byLanguage
}
