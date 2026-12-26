/**
 * P4 — catálogo de modelos de concurso (seed em código).
 *
 * Antes só existiam nomes pré-cadastrados num datalist do formulário
 * ("Meus concursos"), sem disciplinas: criar a PRF pela lista nascia um
 * concurso vazio. O catálogo global do banco (`exams`/`exam_disciplines`)
 * é usado no onboarding, mas não tem seed no repositório nem é exposto na
 * tela de concursos — por isso o modelo vive em código (versionado,
 * testável, sem migração de dados) e o servidor é quem resolve as
 * disciplinas a partir do `templateId`, nunca de uma lista vinda do cliente.
 *
 * Tópicos detalhados: um modelo pode declarar os tópicos do seu edital
 * (estrutura genérica em `concurso-template-topics.ts`), SOMENTE com
 * fonte oficial citada — nunca inventados. Ao criar um concurso pelo
 * modelo (ou aplicar o modelo a um concurso existente), os tópicos são
 * semeados no `customEdital` daquele concurso, sem duplicar nem apagar
 * progresso. Modelo sem tópicos cadastrados continua só com as
 * disciplinas, como antes. O site é para qualquer usuário/concurso:
 * nenhum modelo é padrão nem privilegiado fora do catálogo.
 */

import type {
  ConcursoTemplateTopicsDef,
  ForeignLanguageChoice,
} from "./concurso-template-topics"
import { PRF_2021_TOPICS } from "./prf-2021-edital-topics"

export type { ForeignLanguageChoice } from "./concurso-template-topics"
export {
  countTemplateTopics,
  resolveTemplateTopics,
  templateHasTopics,
} from "./concurso-template-topics"
export type {
  ConcursoTemplateTopic,
  ConcursoTemplateTopicsDef,
  ConcursoTemplateTopicsSource,
  ResolvedTemplateDisciplineTopics,
  ResolvedTemplateTopic,
} from "./concurso-template-topics"

export const FOREIGN_LANGUAGE_OPTIONS: readonly ForeignLanguageChoice[] = [
  "Inglês",
  "Espanhol",
]

export function isForeignLanguageChoice(
  value: unknown,
): value is ForeignLanguageChoice {
  return value === "Inglês" || value === "Espanhol"
}

export interface ConcursoTemplateDiscipline {
  /** Nome da disciplina global (`disciplines.name`). */
  name: string
  /** Nome exibido ao aluno neste concurso (`user_disciplines.custom_name`). */
  displayName: string
}

export interface ConcursoTemplate extends ConcursoTemplateTopicsDef {
  id: string
  name: string
  role: string
  banca: string
  icon: string
  /** Origem do modelo, exibida na tela para não parecer edital vigente. */
  sourceLabel: string
  disciplines: readonly string[]
  /** Disciplina de língua estrangeira com escolha (uma só, não duas). */
  foreignLanguageDiscipline?: string
  defaultForeignLanguage?: ForeignLanguageChoice
}

/**
 * PRF — Policial Rodoviário Federal, modelo baseado no edital de 2021
 * (Cebraspe). Exatamente as 14 disciplinas do edital; História não é
 * matéria da PRF e não entra. Língua Estrangeira é UMA disciplina: o
 * aluno escolhe Inglês ou Espanhol e a escolha muda só o nome exibido
 * do vínculo neste concurso. Tópicos: item 24.2.1 do edital nº 1/2021
 * com a retificação do edital nº 2/2021 (fonte em
 * `prf-2021-edital-topics.ts`) — 234 tópicos, só os 2 do idioma escolhido
 * na Língua Estrangeira.
 */
export const PRF_TEMPLATE: ConcursoTemplate = {
  id: "prf-2021",
  name: "Polícia Rodoviária Federal (PRF)",
  role: "Policial Rodoviário Federal",
  banca: "Cebraspe",
  icon: "shield",
  sourceLabel: "Modelo baseado no edital de 2021",
  foreignLanguageDiscipline: "Língua Estrangeira",
  defaultForeignLanguage: "Inglês",
  disciplines: [
    "Língua Portuguesa",
    "Língua Estrangeira",
    "Raciocínio Lógico-Matemático",
    "Informática",
    "Física",
    "Ética e Cidadania",
    "Geopolítica",
    "Legislação de Trânsito",
    "Direito Administrativo",
    "Direito Constitucional",
    "Direito Penal",
    "Direito Processual Penal",
    "Legislação Especial",
    "Direitos Humanos",
  ],
  ...PRF_2021_TOPICS,
}

export const CONCURSO_CATALOG: readonly ConcursoTemplate[] = [PRF_TEMPLATE]

export function getConcursoTemplate(
  templateId: string | null | undefined,
): ConcursoTemplate | null {
  if (!templateId) return null
  return CONCURSO_CATALOG.find((t) => t.id === templateId) ?? null
}

/** Escolha válida do aluno ou o padrão do modelo (Inglês na PRF). */
export function resolveForeignLanguage(
  template: ConcursoTemplate,
  choice: unknown,
): ForeignLanguageChoice | null {
  if (!template.foreignLanguageDiscipline) return null
  if (isForeignLanguageChoice(choice)) return choice
  return template.defaultForeignLanguage ?? "Inglês"
}

/**
 * Disciplinas do modelo resolvidas para semear no concurso novo, na ordem
 * do edital. A língua estrangeira continua sendo uma disciplina só; a
 * escolha aparece no nome exibido (ex.: "Língua Estrangeira (Inglês)").
 */
export function resolveTemplateDisciplines(
  template: ConcursoTemplate,
  choice?: unknown,
): ConcursoTemplateDiscipline[] {
  const language = resolveForeignLanguage(template, choice)
  return template.disciplines.map((name) => ({
    name,
    displayName:
      language && name === template.foreignLanguageDiscipline
        ? `${name} (${language})`
        : name,
  }))
}
