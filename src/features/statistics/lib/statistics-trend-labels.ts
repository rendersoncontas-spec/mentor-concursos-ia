/**
 * Fase A1 (frente exportação/tendência) — textos de tendência honestos.
 *
 * Os números vêm do motor (frente 1) e NÃO são recalculados aqui; o que
 * muda é só como a variação é escrita:
 *
 * - "Tendência +2792%": o percentual da disciplina compara os minutos da 2ª
 *   metade das sessões com os da 1ª. Com base de poucos minutos, qualquer
 *   sessão normal vira um percentual absurdo. Percentual só aparece com
 *   base suficiente (≥ 60 min na 1ª metade) e magnitude legível (≤ 500%);
 *   fora isso, a variação sai em tempo absoluto ("+30h 25min em relação à
 *   1ª metade").
 * - "anterior +1825": delta absoluto sem unidade. Toda variação agora
 *   carrega a unidade (minutos/horas, questões, sessões, dias, páginas,
 *   p.p.), com plural correto e decimal pt-BR com vírgula.
 * - Sem base de comparação (período anterior zerado/ausente, poucas
 *   sessões), o texto diz isso em vez de inventar percentual ou "igual".
 */

/** Base mínima (minutos na 1ª metade) para o percentual ser legível. */
export const MIN_TREND_BASE_MINUTES = 60
/** Acima disso, o tempo absoluto comunica melhor que o percentual. */
export const MAX_TREND_PCT = 500

/** Decimal pt-BR com vírgula, no máximo 1 casa (sem ",0" à toa). */
export function formatPtDecimal(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
}

function formatPtInteger(value: number): string {
  return Math.round(value).toLocaleString("pt-BR")
}

/** Sinal da variação: "+", "-" ou "" para zero. */
function signOf(value: number): string {
  if (value > 0) return "+"
  if (value < 0) return "-"
  return ""
}

/** Minutos com sinal e unidade: "+45min", "-1h 05min", "+30h 25min". */
export function formatSignedMinutes(deltaMinutes: number): string {
  const rounded = Math.round(deltaMinutes)
  const sign = signOf(rounded)
  const abs = Math.abs(rounded)
  if (abs < 60) return `${sign}${abs}min`
  const h = Math.floor(abs / 60)
  const min = abs % 60
  return min === 0
    ? `${sign}${formatPtInteger(h)}h`
    : `${sign}${formatPtInteger(h)}h ${String(min).padStart(2, "0")}min`
}

export interface DisciplineTrendInput {
  trendDirection: "UP" | "DOWN" | "STABLE"
  /** Variação % de minutos (2ª metade vs 1ª); null = sem base no motor. */
  deltaPct: number | null
  firstHalfMinutes: number
  secondHalfMinutes: number
}

/**
 * Tendência de tempo da disciplina em texto honesto. `deltaPct === null`
 * (menos de 4 sessões ou 1ª metade zerada) é "sem base de comparação",
 * nunca "estável" disfarçado.
 */
export function disciplineTrendLabel(input: DisciplineTrendInput): string {
  const { trendDirection, deltaPct, firstHalfMinutes, secondHalfMinutes } = input
  if (deltaPct === null || !Number.isFinite(deltaPct)) return "sem base de comparação"
  if (trendDirection === "STABLE") return "■ estável"
  const arrow = trendDirection === "UP" ? "▲" : "▼"
  const baseSufficient =
    firstHalfMinutes >= MIN_TREND_BASE_MINUTES && Math.abs(deltaPct) <= MAX_TREND_PCT
  if (!baseSufficient) {
    return `${arrow} ${formatSignedMinutes(secondHalfMinutes - firstHalfMinutes)} em relação à 1ª metade`
  }
  const sign = deltaPct > 0 ? "+" : ""
  return `${arrow} ${sign}${formatPtDecimal(deltaPct)}% em relação à 1ª metade`
}

/**
 * Versão curta para a coluna da tabela (30/12/2026): só seta + valor, em
 * uma linha — "▲ +12,5%", "▲ +30h 25min", "■ estável", "— sem base". A
 * explicação ("em relação à 1ª metade") mora no cabeçalho/tooltip e no
 * rótulo completo acima; as regras de base/magnitude são as mesmas.
 */
export function disciplineTrendShortLabel(input: DisciplineTrendInput): string {
  const { trendDirection, deltaPct, firstHalfMinutes, secondHalfMinutes } = input
  if (deltaPct === null || !Number.isFinite(deltaPct)) return "— sem base"
  if (trendDirection === "STABLE") return "■ estável"
  const arrow = trendDirection === "UP" ? "▲" : "▼"
  const baseSufficient =
    firstHalfMinutes >= MIN_TREND_BASE_MINUTES && Math.abs(deltaPct) <= MAX_TREND_PCT
  if (!baseSufficient) {
    return `${arrow} ${formatSignedMinutes(secondHalfMinutes - firstHalfMinutes)}`
  }
  const sign = deltaPct > 0 ? "+" : ""
  return `${arrow} ${sign}${formatPtDecimal(deltaPct)}%`
}

export type ComparisonUnit =
  | "minutes"
  | "questions"
  | "sessions"
  | "days"
  | "pages"
  | "correct"
  | "flashcards"
  | "pp"

const UNIT_WORDS: Record<Exclude<ComparisonUnit, "minutes" | "pp">, [string, string]> = {
  questions: ["questão", "questões"],
  sessions: ["sessão", "sessões"],
  days: ["dia", "dias"],
  pages: ["página", "páginas"],
  correct: ["acerto", "acertos"],
  flashcards: ["flashcard", "flashcards"],
}

function signedWithUnit(delta: number, unit: ComparisonUnit): string {
  if (unit === "minutes") return formatSignedMinutes(delta)
  const sign = signOf(delta)
  const abs = Math.abs(delta)
  if (unit === "pp") return `${sign}${formatPtDecimal(abs)} p.p.`
  const [singular, plural] = UNIT_WORDS[unit]
  const word = abs === 1 ? singular : plural
  const value = Number.isInteger(abs) ? formatPtInteger(abs) : formatPtDecimal(abs)
  return `${sign}${value} ${word}`
}

export interface ComparisonDeltaInput {
  delta: number | null
  /** Valor do período anterior; 0/null = sem base para percentual. */
  previous: number | null
  unit: ComparisonUnit
}

/**
 * Variação do atual em relação ao anterior, com unidade. Sem base anterior, mostra o
 * valor absoluto e avisa — nunca um percentual inventado sobre zero.
 */
export function comparisonDeltaLabel({ delta, previous, unit }: ComparisonDeltaInput): string {
  if (delta === null || !Number.isFinite(delta)) return "sem comparação"
  if (delta === 0) return "igual"
  const label = signedWithUnit(delta, unit)
  if ((previous === null || previous === 0) && delta > 0) {
    return `${label} (sem base no período anterior)`
  }
  return label
}

/**
 * Versão curta para a célula do Eu × Eu (30/12/2026): só o valor com sinal
 * numa linha — a unidade mora no cabeçalho da coluna ("Questões", "Dias"),
 * então "+10 questões (sem base no período anterior)" vira "+10" e, sem
 * base anterior, "sem base". Tempo e p.p. mantêm a unidade porque o número
 * pelado não diz nada. O rótulo completo acima fica no title/aria-label.
 */
export function comparisonDeltaShortLabel({ delta, previous, unit }: ComparisonDeltaInput): string {
  if (delta === null || !Number.isFinite(delta)) return "—"
  if (delta === 0) return "igual"
  if ((previous === null || previous === 0) && delta > 0) return "sem base"
  if (unit === "minutes" || unit === "pp") return signedWithUnit(delta, unit)
  const abs = Math.abs(delta)
  const value = Number.isInteger(abs) ? formatPtInteger(abs) : formatPtDecimal(abs)
  return `${signOf(delta)}${value}`
}

const REPORT_ROW_UNITS: Record<string, ComparisonUnit> = {
  tempo: "minutes",
  pausa: "minutes",
  sessoes: "sessions",
  dias: "days",
  questoes: "questions",
  acertos: "correct",
  paginas: "pages",
  flashcards: "flashcards",
  acuraciia: "pp",
  foco: "pp",
}

/**
 * Reescreve o `deltaLabel` dos resumos semanal/mensal (motor, frente 1:
 * "+1825 ▲", "-3 ▼", "0 ■", "—") com unidade e texto honesto, sem tocar
 * no cálculo: "+1825 ▲" na linha de tempo vira "▲ +30h 25min"; "—" vira
 * "sem base de comparação"; zero vira "■ igual" (não é queda).
 */
export function reportDeltaLabel(rowId: string, rawDeltaLabel: string): string {
  const raw = rawDeltaLabel.trim()
  if (raw === "—" || raw === "-" || raw === "") return "sem base de comparação"
  const match = raw.match(/^([+-]?\d+(?:[.,]\d+)?)(pp)?\s*([▲▼■])?$/)
  if (!match) return raw
  const [, rawValue, ppSuffix, arrowSuffix] = match
  if (!rawValue) return raw
  const value = Number(rawValue.replace(",", "."))
  if (!Number.isFinite(value)) return raw
  if (value === 0) return "■ igual"
  const unit: ComparisonUnit = ppSuffix ? "pp" : (REPORT_ROW_UNITS[rowId] ?? "questions")
  const arrow = arrowSuffix ?? (value > 0 ? "▲" : "▼")
  return `${arrow} ${signedWithUnit(value, unit)}`
}
