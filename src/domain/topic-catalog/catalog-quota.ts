/**
 * A3 (item 7) — cota, validação e moderação do catálogo global
 * compartilhado (`disciplines` / `topics` / `subtopics`).
 *
 * Causa: qualquer autenticado criava linhas globais sem limite — manual
 * (disciplina nova em `addUserDisciplineAction`, tópico personalizado em
 * `createCustomTopicAction`) e em massa pelo import de edital
 * (`ensureEditalCatalogRows`, até 200×500×300 por chamada, repetível).
 * Sem autoria nas linhas globais, nem moderar dava.
 *
 * Cotas (por usuário, janela móvel de 24h; só conta linha NOVA —
 * reaproveitar disciplina/tópico existente nunca consome cota):
 * - disciplina: 30/dia e 300 no total. Um edital real tem ~15–20
 *   disciplinas, quase todas já existentes; 30 novas/dia cobre importar
 *   um edital inteiro do zero e ainda sobra. 300 no total é teto de
 *   vida inteira bem acima do uso legítimo (o catálogo inteiro tem
 *   dezenas de disciplinas, não centenas por pessoa).
 * - tópico (global do import + personalizado): 800/dia. Um edital
 *   grande traz algumas centenas de tópicos novos; 800 cobre um import
 *   completo por dia sem travar o uso legítimo.
 * - subtópico: 2.000/dia, mesma lógica (edital grande, um por dia).
 * Sem teto total para tópico/subtópico: quem importa editais ao longo
 * de meses acumula legitimamente milhares; o limite diário já barra o
 * spam em massa e a moderação remove o abuso.
 *
 * Moderador/admin são isentos da cota (equipe que mantém o catálogo),
 * mas a criação continua registrada (autoria). As disciplinas de modelo
 * de concurso (ex.: PRF, nomes curados no código em
 * `concurso-template-seed`) não são conteúdo do usuário: não consomem
 * cota nem ganham autor — `created_by` NULL = sistema/legado.
 *
 * A contagem no servidor usa `audit_logs` (append-only, insert/select do
 * próprio autor já existem): cada criação nova grava uma reserva ANTES
 * da escrita no catálogo. A migration A3 adiciona `created_by` nas três
 * tabelas, livro `catalog_contributions` + trigger de cota no banco
 * (backstop contra insert direto via API, fora das actions) e policies
 * de DELETE para moderação. Enquanto ela não é aplicada, a cota das
 * actions já vale; o que falta é o backstop no banco e a autoria na
 * própria linha (a reserva em `audit_logs` já registra autor+nome).
 */

export type CatalogKind = "discipline" | "topic" | "subtopic"

export const CATALOG_KINDS: readonly CatalogKind[] = ["discipline", "topic", "subtopic"]

export function isCatalogKind(value: unknown): value is CatalogKind {
  return value === "discipline" || value === "topic" || value === "subtopic"
}

export interface CatalogQuotaLimit {
  /** Linhas novas por janela móvel de 24h. */
  perDay: number
  /** Teto de vida inteira; null = sem teto total. */
  total: number | null
  /** Tamanho máximo do nome (após colapsar espaços). */
  maxNameLength: number
  label: string
}

export const CATALOG_QUOTA_LIMITS: Record<CatalogKind, CatalogQuotaLimit> = {
  discipline: { perDay: 30, total: 300, maxNameLength: 120, label: "disciplinas" },
  topic: { perDay: 800, total: null, maxNameLength: 320, label: "tópicos" },
  subtopic: { perDay: 2000, total: null, maxNameLength: 320, label: "subtópicos" },
}

/** Janela da cota diária: móvel de 24h (não reseta à meia-noite). */
export const CATALOG_QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000

/** Nome exibido: espaços colapsados e bordas cortadas (display preservado). */
export function normalizeCatalogName(name: string): string {
  return name.replace(/\s+/g, " ").trim()
}

export type CatalogNameValidation =
  | { ok: true; name: string }
  | { ok: false; error: string }

/**
 * Validação de conteúdo antes de qualquer escrita: tipo, vazio, tamanho
 * e conteúdo aproveitável (nome só de pontuação/símbolos — ex.: "!!!" —
 * não vira linha global; precisa ter ao menos uma letra ou número).
 * Duplicata é tratada pelo dedupe canônico de cada caminho (existente
 * é reaproveitado, nunca duplicado nem cobrado na cota).
 */
export function validateCatalogName(kind: CatalogKind, rawName: unknown): CatalogNameValidation {
  const limit = CATALOG_QUOTA_LIMITS[kind]
  if (typeof rawName !== "string") {
    return { ok: false, error: `Nome inválido para ${limit.label}.` }
  }
  const name = normalizeCatalogName(rawName)
  if (name.length === 0) {
    return { ok: false, error: "O nome é obrigatório." }
  }
  if (name.length > limit.maxNameLength) {
    return {
      ok: false,
      error: `Nome muito longo (máximo de ${limit.maxNameLength} caracteres).`,
    }
  }
  if (!/[\p{L}\p{N}]/u.test(name)) {
    return { ok: false, error: "O nome precisa ter ao menos uma letra ou número." }
  }
  return { ok: true, name }
}

export interface CatalogQuotaDecision {
  allowed: boolean
  /** Mensagem pronta para o aluno quando recusado. */
  error: string | null
}

/**
 * Decisão pura de cota: `usedToday`/`usedTotal` são as criações novas já
 * registradas do usuário; `requested` é quantas linhas novas esta
 * operação quer criar (1 no manual; o import chama de 1 em 1 conforme
 * resolve o que é novo). Recusa ANTES de escrever quando estouraria.
 */
export function decideCatalogQuota(input: {
  kind: CatalogKind
  usedToday: number
  usedTotal: number
  requested?: number
  exempt?: boolean
}): CatalogQuotaDecision {
  if (input.exempt) return { allowed: true, error: null }
  const limit = CATALOG_QUOTA_LIMITS[input.kind]
  const requested = Math.max(1, Math.floor(input.requested ?? 1))
  const usedToday = Math.max(0, Math.floor(input.usedToday))
  const usedTotal = Math.max(0, Math.floor(input.usedTotal))
  if (usedToday + requested > limit.perDay) {
    return {
      allowed: false,
      error:
        `Limite diário de ${limit.label} novos no catálogo atingido ` +
        `(${limit.perDay} por dia). Reaproveite os que já existem ou tente novamente amanhã.`,
    }
  }
  if (limit.total !== null && usedTotal + requested > limit.total) {
    return {
      allowed: false,
      error:
        `Limite total de ${limit.label} novos no catálogo atingido (${limit.total}). ` +
        "Reaproveite os que já existem ou peça ajuda à moderação.",
    }
  }
  return { allowed: true, error: null }
}

/** Quem modera o catálogo: só a equipe (papel real do operador). */
export function isCatalogModerator(role: unknown): boolean {
  return role === "admin" || role === "moderator"
}

export interface CatalogDeletionReferences {
  kind: CatalogKind
  /** Tópicos filhos (só disciplina). */
  childTopics?: number
  /** Subtópicos filhos (só tópico). */
  childSubtopics?: number
  /** Vínculos em exam_disciplines (só disciplina). */
  examLinks?: number
  /** Sessões de estudo apontando para a disciplina. */
  studySessions?: number
  /** Vínculos user_disciplines de OUTROS usuários (não o autor). */
  linksByOthers?: number
  /** Vínculos user_disciplines só do autor (removíveis junto). */
  linksByAuthor?: number
  /** Tópico personalizado (user_id preenchido) não é catálogo global. */
  isCustomTopic?: boolean
}

export interface CatalogDeletionDecision {
  allowed: boolean
  error: string | null
  /** Remover antes os vínculos do próprio autor (só disciplina). */
  removeAuthorLinksFirst: boolean
}

/**
 * Moderação remove spam sem apagar dado de aluno: linha em uso (filhos,
 * edital, histórico ou vínculo de outro usuário) NÃO é excluída — a
 * recusa explica o porquê. Spam recém-criado e sem uso sai; vínculo só
 * do autor sai junto (é o vínculo do próprio spam).
 */
export function decideCatalogDeletion(refs: CatalogDeletionReferences): CatalogDeletionDecision {
  const refuse = (error: string): CatalogDeletionDecision => ({
    allowed: false,
    error,
    removeAuthorLinksFirst: false,
  })
  if (refs.kind === "topic" && refs.isCustomTopic) {
    return refuse("Tópico personalizado não faz parte do catálogo global e não é removido por aqui.")
  }
  if ((refs.childTopics ?? 0) > 0) {
    return refuse("Disciplina com tópicos no catálogo não pode ser excluída. Remova os tópicos antes.")
  }
  if ((refs.childSubtopics ?? 0) > 0) {
    return refuse("Tópico com subtópicos no catálogo não pode ser excluído. Remova os subtópicos antes.")
  }
  if ((refs.examLinks ?? 0) > 0) {
    return refuse("Disciplina vinculada a um edital não pode ser excluída.")
  }
  if ((refs.studySessions ?? 0) > 0) {
    return refuse("Disciplina com histórico de estudo não pode ser excluída.")
  }
  if ((refs.linksByOthers ?? 0) > 0) {
    return refuse("Disciplina já usada por outros alunos não pode ser excluída.")
  }
  return {
    allowed: true,
    error: null,
    removeAuthorLinksFirst: (refs.linksByAuthor ?? 0) > 0,
  }
}
