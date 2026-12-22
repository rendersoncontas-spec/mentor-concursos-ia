/**
 * Fonte única de verdade dos tópicos do edital (P0-1/P0-2).
 *
 * O mesmo tópico é usado pela tela de Disciplinas e pelo Edital verticalizado.
 * A persistência canônica continua em `user_targets.main_study_source`
 * (JSON `customEdital`), e a conclusão em `edital_topic_progress`. Este módulo
 * concentra o parsing seguro, a normalização e o cálculo de cobertura para que
 * Dashboard, Disciplinas, Edital, Estatísticas e Conquistas cheguem aos MESMOS
 * números.
 */

export interface EditalTopicItem {
  id: string
  number: number
  title: string
  correct: number
  wrong: number
  questions: number
  accuracy: number
  lastStudy: string | null
  studyCount: number
  link?: string | null
}

export interface EditalTopicDiscipline {
  id: string
  name: string
  topics: EditalTopicItem[]
}

export interface MainStudySourceParsed {
  /** `false` quando o JSON existia mas estava corrompido (nunca sobrescrever nesse caso). */
  valid: boolean
  meta: Record<string, unknown>
  customEdital: Record<string, EditalTopicItem[]>
}

function toStringValue(value: unknown): string {
  if (typeof value === "string") return value
  if (typeof value === "number") return String(value)
  return ""
}

function toNumberValue(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/**
 * Normaliza um tópico vindo do JSON (que pode ter sido editado por versões
 * antigas) preservando id, link e estatísticas existentes.
 */
export function normalizeEditalTopic(raw: unknown, fallbackIndex: number): EditalTopicItem | null {
  if (!raw || typeof raw !== "object") return null
  const obj = raw as Record<string, unknown>
  const id = toStringValue(obj["id"]).trim()
  const title = toStringValue(obj["title"]).trim()
  if (!id || !title) return null
  const number = toNumberValue(obj["number"]) || fallbackIndex + 1
  return {
    id,
    number,
    title,
    correct: Math.max(0, toNumberValue(obj["correct"])),
    wrong: Math.max(0, toNumberValue(obj["wrong"])),
    questions: Math.max(0, toNumberValue(obj["questions"])),
    accuracy: Math.max(0, toNumberValue(obj["accuracy"])),
    lastStudy: typeof obj["lastStudy"] === "string" && obj["lastStudy"].trim() !== "" ? obj["lastStudy"] : null,
    studyCount: Math.max(0, toNumberValue(obj["studyCount"])),
    link: typeof obj["link"] === "string" && obj["link"].trim() !== "" ? obj["link"].trim() : null,
  }
}

export function normalizeCustomEdital(raw: unknown): Record<string, EditalTopicItem[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const out: Record<string, EditalTopicItem[]> = {}
  for (const [disciplineId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!disciplineId || !Array.isArray(list)) continue
    const topics: EditalTopicItem[] = []
    const seen = new Set<string>()
    list.forEach((entry, index) => {
      const topic = normalizeEditalTopic(entry, index)
      if (!topic || seen.has(topic.id)) return
      seen.add(topic.id)
      topics.push(topic)
    })
    out[disciplineId] = topics
  }
  return out
}

/**
 * Lê `user_targets.main_study_source` sem destruir o conteúdo em caso de JSON
 * corrompido: devolve `valid: false` para o chamador decidir (as ações de
 * escrita recusam salvar; as telas apenas exibem edital vazio).
 */
export function parseMainStudySource(raw: unknown): MainStudySourceParsed {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const meta = raw as Record<string, unknown>
    return { valid: true, meta, customEdital: normalizeCustomEdital(meta["customEdital"]) }
  }
  if (typeof raw === "string" && raw.trim() !== "") {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const meta = parsed as Record<string, unknown>
        return { valid: true, meta, customEdital: normalizeCustomEdital(meta["customEdital"]) }
      }
      return { valid: false, meta: {}, customEdital: {} }
    } catch {
      return { valid: false, meta: {}, customEdital: {} }
    }
  }
  return { valid: true, meta: {}, customEdital: {} }
}

export function makeCustomTopic(input: {
  id?: string
  title: string
  number?: number
  link?: string | null
  now?: number
}): EditalTopicItem {
  const title = input.title.trim()
  return {
    id: input.id?.trim() || `custom-${input.now ?? Date.now()}`,
    number: input.number ?? 1,
    title,
    correct: 0,
    wrong: 0,
    questions: 0,
    accuracy: 0,
    lastStudy: null,
    studyCount: 0,
    link: input.link ?? null,
  }
}

export interface TopicCoverage {
  topicsTotal: number
  topicsCompleted: number
  percentage: number
  byDiscipline: Array<{
    disciplineId: string
    topicsTotal: number
    topicsCompleted: number
    percentage: number
  }>
}

/**
 * Cobertura real do edital: conta SOMENTE tópicos existentes nas disciplinas
 * informadas. Chaves antigas em `edital_topic_progress` de tópicos removidos
 * não inflam mais o numerador nem o denominador.
 */
export function computeTopicCoverage(
  disciplines: EditalTopicDiscipline[],
  completedTopics: Record<string, boolean>,
): TopicCoverage {
  let topicsTotal = 0
  let topicsCompleted = 0
  const byDiscipline = disciplines.map((discipline) => {
    const total = discipline.topics.length
    let completed = 0
    for (const topic of discipline.topics) {
      if (completedTopics[topic.id] === true) completed += 1
    }
    topicsTotal += total
    topicsCompleted += completed
    return {
      disciplineId: discipline.id,
      topicsTotal: total,
      topicsCompleted: completed,
      percentage: total > 0 ? Math.round((completed / total) * 100) : 0,
    }
  })
  return {
    topicsTotal,
    topicsCompleted,
    percentage: topicsTotal > 0 ? Math.round((topicsCompleted / topicsTotal) * 100) : 0,
    byDiscipline,
  }
}

/**
 * Mescla tópicos editados (modal de Disciplinas) com os já persistidos:
 * preserva estatísticas quando o id já existia, renumera e ignora duplicados.
 */
export function mergeTopicsForPersistence(
  existing: EditalTopicItem[],
  incoming: Array<{ id?: string; title: string; link?: string | null }>,
  now: number = Date.now(),
): EditalTopicItem[] {
  const existingById = new Map(existing.map((t) => [t.id, t]))
  const usedIds = new Set<string>()
  const result: EditalTopicItem[] = []
  let generated = 0
  for (const entry of incoming) {
    const title = String(entry.title ?? "").trim()
    if (!title) continue
    let id = String(entry.id ?? "").trim()
    if (!id || usedIds.has(id)) {
      generated += 1
      id = `custom-${now}-${generated}`
      while (usedIds.has(id)) {
        generated += 1
        id = `custom-${now}-${generated}`
      }
    }
    usedIds.add(id)
    const previous = existingById.get(id)
    result.push({
      id,
      number: result.length + 1,
      title,
      correct: previous?.correct ?? 0,
      wrong: previous?.wrong ?? 0,
      questions: previous?.questions ?? 0,
      accuracy: previous?.accuracy ?? 0,
      lastStudy: previous?.lastStudy ?? null,
      studyCount: previous?.studyCount ?? 0,
      link: entry.link !== undefined ? (entry.link?.trim() || null) : (previous?.link ?? null),
    })
  }
  return result
}
