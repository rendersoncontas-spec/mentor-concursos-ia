/**
 * Fase A1 (frente exportação) — rótulos e CSV honestos das Estatísticas.
 *
 * Problemas que este módulo resolve, sem recalcular nenhum número:
 * 1. O CSV não dizia de que período/filtros era, e o nome do arquivo (PDF e
 *    CSV) era só a data de geração — um período filtrado de 7 dias saía com
 *    cara de relatório geral, e os totais de janela ("Mês", "Últimos 90
 *    dias") somavam só os dias dentro do filtro sem avisar.
 * 2. Nome de disciplina com ";" (ou aspas/quebra de linha) quebrava as
 *    colunas do CSV, porque as células eram juntadas com ";" sem escape.
 * 3. Quando a leitura de sessões/tentativas bate no limite de segurança, os
 *    números são parciais — o aviso precisa viajar junto (tela, PDF e CSV).
 *
 * Módulo puro de propósito: quem chama passa os mesmos buckets e
 * disciplineStats da tela; aqui só formatamos.
 */

export type StatisticsExportRangeId = "all" | "7" | "30" | "90" | "365" | "custom"

/** "2026-12-22" → "22/12/2026" (chave inválida volta como veio). */
function formatDateKeyBR(key: string): string {
  const [y, m, d] = key.split("-")
  if (!y || !m || !d) return key
  return `${d}/${m}/${y}`
}

export interface ExportPeriodInput {
  range: StatisticsExportRangeId
  /** Primeira chave (YYYY-MM-DD) do período selecionado, se houver. */
  firstKey: string | null
  /** Última chave (YYYY-MM-DD) do período selecionado, se houver. */
  lastKey: string | null
}

/**
 * Rótulo verdadeiro do período exportado: a descrição do filtro E as datas
 * que ele cobre. Um filtro de 7 dias nunca é chamado de "Mês" nem de
 * "90 dias"; o personalizado mostra as datas escolhidas; "Tudo" diz que é o
 * histórico inteiro e de quando a quando há registro.
 */
export function buildExportPeriodLabel({ range, firstKey, lastKey }: ExportPeriodInput): string {
  let span: string | null = null
  if (firstKey && lastKey) {
    span =
      firstKey === lastKey
        ? formatDateKeyBR(firstKey)
        : `${formatDateKeyBR(firstKey)} a ${formatDateKeyBR(lastKey)}`
  }
  if (range === "all") {
    return span ? `Todo o histórico (registros de ${span})` : "Todo o histórico (sem registros)"
  }
  if (range === "custom") {
    return span
      ? `Período personalizado (${span})`
      : "Período personalizado (datas não informadas)"
  }
  const days = Number(range)
  const base = `Últimos ${days} dias`
  return span ? `${base} (${span})` : base
}

/** Nome do arquivo refletindo o filtro real, não só a data de geração. */
export function buildExportFileName({
  range,
  firstKey,
  lastKey,
  extension,
}: ExportPeriodInput & { extension: "csv" | "pdf" }): string {
  let slug = `ultimos-${range}-dias`
  if (range === "all") slug = "todo-o-historico"
  else if (range === "custom") slug = "periodo-personalizado"
  const span = firstKey && lastKey ? `-${firstKey}-a-${lastKey}` : ""
  return `estatisticas-${slug}${span}.${extension}`
}

/**
 * Totais de janela (Hoje/Semana/Mês/30/90 dias) são calculados sobre os
 * buckets JÁ filtrados. Se a janela não cabe inteira no período selecionado,
 * o valor é parcial e o rótulo precisa dizer isso; se a janela nem encosta
 * no período (ex.: "Hoje" num personalizado do mês passado, valor 0 por
 * construção), o total é omitido (`null`) em vez de fingir um zero real.
 */
export function qualifyWindowTotalLabel(
  label: string,
  windowStartKey: string,
  windowEndKey: string,
  periodFirstKey: string | null,
  periodLastKey: string | null,
): string | null {
  if (!periodFirstKey || !periodLastKey) return null
  if (windowEndKey < periodFirstKey || windowStartKey > periodLastKey) return null
  if (windowStartKey >= periodFirstKey && windowEndKey <= periodLastKey) return label
  return `${label} (parcial no período selecionado)`
}

export const PARTIAL_WINDOW_NOTE =
  "Totais de janela marcados como parciais (Hoje, Semana, Mês, Últimos 30/90 dias) somam só os dias dentro do período selecionado, não a janela inteira."

/**
 * Avisos de truncamento de leitura. As sessões são lidas da mais antiga para
 * a mais recente (o corte perde as mais recentes); as tentativas, da mais
 * recente para a mais antiga (o corte perde as mais antigas).
 */
export function buildTruncationWarnings(input: {
  // undefined = payload sem a sinalização (leitura antiga/sem corte
  // detectado) — tratado igual a false, nunca como truncamento.
  sessionsTruncated?: boolean | undefined
  sessionsLimit?: number | undefined
  attemptsTruncated?: boolean | undefined
  attemptsLimit?: number | undefined
}): string[] {
  const warnings: string[] = []
  const fmtLimit = (n: number | undefined) =>
    (n ?? 50000).toLocaleString("pt-BR")
  if (input.sessionsTruncated) {
    warnings.push(
      `A leitura de sessões atingiu o limite de ${fmtLimit(input.sessionsLimit)} sessões: ` +
        "só as mais antigas entraram e sessões mais recentes podem ter ficado fora. " +
        "Os números abaixo podem estar incompletos.",
    )
  }
  if (input.attemptsTruncated) {
    warnings.push(
      `A leitura de tentativas de questões atingiu o limite de ${fmtLimit(input.attemptsLimit)} tentativas: ` +
        "só as mais recentes entraram e tentativas mais antigas podem ter ficado fora. " +
        "Os números de questões abaixo podem estar incompletos.",
    )
  }
  return warnings
}

// ─── CSV ────────────────────────────────────────────────────────────────────

/**
 * Célula de CSV com separador ";": texto com ";", aspas ou quebra de linha
 * vai entre aspas (aspas internas dobradas), para um nome de disciplina como
 * `Direito; Civil "I"` não deslocar as colunas. Texto que uma planilha
 * leria como fórmula (=, +, -, @ no início) ganha apóstrofo na frente.
 * Número decimal sai com vírgula, como o Excel pt-BR espera com ";".
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return ""
    return String(value).replace(".", ",")
  }
  let text = value
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[;"\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

export function csvRow(cells: readonly (string | number | null | undefined)[]): string {
  return cells.map(csvCell).join(";")
}

export interface StatisticsCsvDay {
  date: string
  minutes: number
  sessions: number
  questions: number
  correct: number
  wrong: number
  accuracy: number | null
  focusAvg: number | null
  pages: number
  flashcards: number
}

export interface StatisticsCsvDiscipline {
  name: string
  minutes: number
  sessions: number
  questions: number
  correct: number
  accuracy: number | null
  /** Tendência já em texto honesto (ver statistics-trend-labels). */
  trendLabel: string
  /** Classificação já traduzida como na tela. */
  classificationLabel: string
  attentionScore: number
}

export interface StatisticsCsvInput {
  periodLabel: string
  filtersLabel: string | null
  generatedAtLabel: string
  notes: string[]
  days: StatisticsCsvDay[]
  disciplines: StatisticsCsvDiscipline[]
}

/**
 * CSV completo: cabeçalho com período/filtros/geração/avisos (antes o arquivo
 * não dizia de onde os números vieram), depois as mesmas linhas por dia e
 * por disciplina da tela/PDF.
 */
export function buildStatisticsCsv(input: StatisticsCsvInput): string {
  const lines: string[] = [
    csvRow(["periodo", input.periodLabel]),
    csvRow(["filtros", input.filtersLabel ?? "Sem filtros além do período"]),
    csvRow(["gerado_em", input.generatedAtLabel]),
    ...input.notes.map((note) => csvRow(["aviso", note])),
    "",
    "data;minutos;sessoes;questoes;acertos;erros;acuracia_pct;foco_pct;paginas;flashcards",
  ]
  for (const b of input.days) {
    lines.push(
      csvRow([
        b.date,
        Math.round(b.minutes),
        b.sessions,
        b.questions,
        b.correct,
        b.wrong,
        b.accuracy === null ? "" : Math.round(b.accuracy),
        b.focusAvg === null ? "" : Math.round(b.focusAvg),
        b.pages,
        b.flashcards,
      ]),
    )
  }
  lines.push("")
  lines.push(
    "disciplina;minutos;sessoes;questoes;acertos;acuracia_pct;tendencia;classificacao;score_atencao",
  )
  for (const d of input.disciplines) {
    lines.push(
      csvRow([
        d.name,
        Math.round(d.minutes),
        d.sessions,
        d.questions,
        d.correct,
        d.accuracy === null ? "" : Math.round(d.accuracy),
        d.trendLabel,
        d.classificationLabel,
        d.attentionScore,
      ]),
    )
  }
  return lines.join("\n")
}
