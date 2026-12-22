/**
 * Item 12 da P2 — exportação em PDF das Estatísticas.
 *
 * Antes o botão "PDF" só chamava `window.print()`: nenhum arquivo era
 * gerado, e onde o diálogo de impressão é bloqueado/suprimido (webview,
 * navegador embutido, auditoria automatizada) o clique parecia morto.
 *
 * Não há biblioteca de geração de PDF instalada (`pdf-parse` só LÊ PDF) e
 * não vamos adicionar dependência nova para isto: este módulo monta um PDF
 * válido (A4, fontes padrão Helvetica/Helvetica-Bold, WinAnsiEncoding para
 * os acentos do pt-BR) a partir dos MESMOS números já calculados para a
 * tela e para o CSV — ele não recalcula nada, só formata o que recebe.
 * Quem chama baixa o resultado como Blob, igual ao CSV.
 */

export interface StatisticsPdfTotal {
  label: string
  value: string
}

export interface StatisticsPdfDiscipline {
  name: string
  /** Tempo já formatado como na tela (ex.: "12h 30min"). */
  timeLabel: string
  sessions: number
  questions: number
  correct: number
  /** Acurácia já formatada como na tela (ex.: "75%" ou "—"). */
  accuracyLabel: string
  /** Classificação já traduzida como na tela (ex.: "Atenção"). */
  classificationLabel: string
}

export interface StatisticsPdfDay {
  /** Data já formatada (ex.: "22/12/2026"). */
  dateLabel: string
  minutes: number
  sessions: number
  questions: number
  correct: number
  wrong: number
  accuracyLabel: string
  focusLabel: string
  pages: number
  flashcards: number
}

export interface StatisticsPdfData {
  /** Ex.: "Últimos 90 dias (24/09/2026 a 22/12/2026)". */
  periodLabel: string
  /** Filtros ativos além do período (disciplina/tipo), ou null. */
  filtersLabel: string | null
  /** Ex.: "22/12/2026 às 11:04 (America/Sao Paulo)". */
  generatedAtLabel: string
  totals: StatisticsPdfTotal[]
  disciplines: StatisticsPdfDiscipline[]
  days: StatisticsPdfDay[]
  /** Avisos honestos (ex.: leitura de questões indisponível). */
  notes: string[]
}

// ─── Geometria da página (A4 em pontos) ─────────────────────────────────────

const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
const MARGIN = 42
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const TOP_Y = PAGE_HEIGHT - MARGIN
const BOTTOM_Y = MARGIN + 18 // espaço para o rodapé com o número da página

interface TextOp {
  kind: "text"
  x: number
  y: number
  text: string
  size: number
  bold: boolean
  gray: number
  align: "left" | "right"
}

interface LineOp {
  kind: "line"
  x1: number
  x2: number
  y: number
  gray: number
}

type DrawOp = TextOp | LineOp

/** Largura aproximada de um texto em Helvetica (para alinhar à direita). */
function approxTextWidth(text: string, size: number, bold: boolean): number {
  let units = 0
  for (const ch of text) {
    if ("ilj.,:;'| ft".includes(ch)) units += 0.3
    else if ("mwMW".includes(ch)) units += 0.85
    else if (ch >= "A" && ch <= "Z") units += 0.66
    else if (ch >= "0" && ch <= "9") units += 0.556
    else units += 0.5
  }
  return units * size * (bold ? 1.03 : 1)
}

function truncate(text: string, maxWidth: number, size: number, bold = false): string {
  if (approxTextWidth(text, size, bold) <= maxWidth) return text
  let out = text
  while (out.length > 1 && approxTextWidth(out + "…", size, bold) > maxWidth) {
    out = out.slice(0, -1)
  }
  return out.trimEnd() + "…"
}

/** Quebra um texto longo em linhas que cabem na largura dada. */
function wrapText(text: string, maxWidth: number, size: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ""
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (current && approxTextWidth(candidate, size, false) > maxWidth) {
      lines.push(current)
      current = word
    } else {
      current = candidate
    }
  }
  if (current) lines.push(current)
  return lines.length > 0 ? lines : [""]
}

// ─── Montagem das páginas ───────────────────────────────────────────────────

class PageBuilder {
  pages: DrawOp[][] = []
  private ops: DrawOp[] = []
  y = TOP_Y

  constructor() {
    this.pages.push(this.ops)
  }

  newPage() {
    this.ops = []
    this.pages.push(this.ops)
    this.y = TOP_Y
  }

  /** Garante espaço vertical; quebra de página se não couber. */
  ensure(height: number) {
    if (this.y - height < BOTTOM_Y) this.newPage()
  }

  text(
    text: string,
    opts: {
      x?: number
      size?: number
      bold?: boolean
      gray?: number
      align?: "left" | "right"
      dy?: number
    } = {},
  ) {
    const size = opts.size ?? 10
    this.y -= opts.dy ?? size + 4
    this.ops.push({
      kind: "text",
      x: opts.x ?? MARGIN,
      y: this.y,
      text,
      size,
      bold: opts.bold ?? false,
      gray: opts.gray ?? 0.1,
      align: opts.align ?? "left",
    })
  }

  /** Texto numa posição absoluta da linha atual (não avança o cursor). */
  cell(
    text: string,
    x: number,
    opts: { size?: number; bold?: boolean; gray?: number; align?: "left" | "right" } = {},
  ) {
    this.ops.push({
      kind: "text",
      x,
      y: this.y,
      text,
      size: opts.size ?? 9,
      bold: opts.bold ?? false,
      gray: opts.gray ?? 0.1,
      align: opts.align ?? "left",
    })
  }

  rule(gray = 0.82, dy = 6) {
    this.y -= dy
    this.ops.push({ kind: "line", x1: MARGIN, x2: MARGIN + CONTENT_WIDTH, y: this.y, gray })
  }

  gap(height: number) {
    this.y -= height
  }
}

interface Column {
  header: string
  /** Largura da coluna em pontos. */
  width: number
  align: "left" | "right"
}

function drawTableHeader(page: PageBuilder, columns: Column[]) {
  page.ensure(30)
  page.y -= 13
  let x = MARGIN
  columns.forEach((col, i) => {
    page.cell(col.header, col.align === "right" ? x + col.width : x + (i > 0 ? 8 : 0), {
      size: 8,
      bold: true,
      gray: 0.42,
      align: col.align,
    })
    x += col.width
  })
  page.rule(0.75, 5)
}

function drawTableRow(page: PageBuilder, columns: Column[], values: string[], zebra: boolean) {
  page.ensure(16)
  page.y -= 13.5
  let x = MARGIN
  columns.forEach((col, i) => {
    const value = truncate(values[i] ?? "", col.width - (i > 0 && col.align === "left" ? 14 : 6), 8.7)
    page.cell(value, col.align === "right" ? x + col.width : x + (i > 0 ? 8 : 0), {
      size: 8.7,
      gray: zebra ? 0.25 : 0.08,
      align: col.align,
    })
    x += col.width
  })
}

function sectionTitle(page: PageBuilder, title: string) {
  page.ensure(34)
  page.gap(14)
  page.text(title, { size: 12.5, bold: true, dy: 16 })
  page.rule(0.85, 5)
}

function buildPages(data: StatisticsPdfData): DrawOp[][] {
  const page = new PageBuilder()

  // Cabeçalho
  page.text("Mentor Concursos IA", { size: 10, bold: true, gray: 0.42, dy: 12 })
  page.text("Estatísticas de estudo", { size: 20, bold: true, dy: 26 })
  page.text(`Período: ${data.periodLabel}`, { size: 10.5, dy: 17 })
  if (data.filtersLabel) {
    page.text(`Filtros: ${data.filtersLabel}`, { size: 10.5, dy: 15 })
  }
  page.text(`Gerado em ${data.generatedAtLabel}`, { size: 9, gray: 0.42, dy: 14 })
  page.rule(0.7, 8)

  for (const note of data.notes) {
    for (const line of wrapText(`Aviso: ${note}`, CONTENT_WIDTH, 9)) {
      page.ensure(14)
      page.text(line, { size: 9, gray: 0.35, dy: 13 })
    }
  }

  // Totais (duas colunas: rótulo à esquerda, valor em negrito à direita)
  sectionTitle(page, "Totais do período")
  if (data.totals.length === 0) {
    page.text("Sem totais para o período selecionado.", { size: 9.5, gray: 0.42 })
  }
  const colWidth = CONTENT_WIDTH / 2
  for (let i = 0; i < data.totals.length; i += 2) {
    page.ensure(18)
    page.y -= 16
    for (let j = 0; j < 2; j++) {
      const total = data.totals[i + j]
      if (!total) continue
      const x = MARGIN + j * colWidth
      page.cell(truncate(total.label, colWidth - 92, 9.5), x, { size: 9.5, gray: 0.38 })
      page.cell(total.value, x + colWidth - 14, { size: 10, bold: true, align: "right" })
    }
  }

  // Por disciplina — mesmos números da tela e do CSV
  sectionTitle(page, "Por disciplina")
  const disciplineColumns: Column[] = [
    { header: "Disciplina", width: 146, align: "left" },
    { header: "Tempo", width: 60, align: "right" },
    { header: "Sessões", width: 50, align: "right" },
    { header: "Questões", width: 56, align: "right" },
    { header: "Acertos", width: 50, align: "right" },
    { header: "Acurácia", width: 54, align: "right" },
    { header: "Classificação", width: CONTENT_WIDTH - 416, align: "left" },
  ]
  if (data.disciplines.length === 0) {
    page.text("Nenhuma disciplina com estudo no período selecionado.", {
      size: 9.5,
      gray: 0.42,
    })
  } else {
    drawTableHeader(page, disciplineColumns)
    data.disciplines.forEach((d, index) => {
      if (page.y - 16 < BOTTOM_Y) {
        page.newPage()
        drawTableHeader(page, disciplineColumns)
      }
      drawTableRow(
        page,
        disciplineColumns,
        [
          d.name,
          d.timeLabel,
          String(d.sessions),
          String(d.questions),
          String(d.correct),
          d.accuracyLabel,
          d.classificationLabel,
        ],
        index % 2 === 1,
      )
    })
  }

  // Por dia — as mesmas linhas do CSV
  sectionTitle(page, "Por dia")
  const dayColumns: Column[] = [
    { header: "Data", width: 68, align: "left" },
    { header: "Minutos", width: 48, align: "right" },
    { header: "Sessões", width: 48, align: "right" },
    { header: "Questões", width: 54, align: "right" },
    { header: "Acertos", width: 48, align: "right" },
    { header: "Erros", width: 40, align: "right" },
    { header: "Acurácia", width: 52, align: "right" },
    { header: "Foco", width: 40, align: "right" },
    { header: "Páginas", width: 48, align: "right" },
    { header: "Flashcards", width: CONTENT_WIDTH - 446, align: "right" },
  ]
  if (data.days.length === 0) {
    page.text("Nenhum dia no período selecionado.", { size: 9.5, gray: 0.42 })
  } else {
    drawTableHeader(page, dayColumns)
    data.days.forEach((d, index) => {
      if (page.y - 16 < BOTTOM_Y) {
        page.newPage()
        drawTableHeader(page, dayColumns)
      }
      drawTableRow(
        page,
        dayColumns,
        [
          d.dateLabel,
          String(Math.round(d.minutes)),
          String(d.sessions),
          String(d.questions),
          String(d.correct),
          String(d.wrong),
          d.accuracyLabel,
          d.focusLabel,
          String(d.pages),
          String(d.flashcards),
        ],
        index % 2 === 1,
      )
    })
  }

  page.gap(16)
  page.ensure(16)
  page.text("Números gerados a partir das mesmas sessões e tentativas exibidas na tela.", {
    size: 8.5,
    gray: 0.45,
  })

  // Rodapé com número da página em todas as páginas
  page.pages.forEach((ops, index) => {
    ops.push({
      kind: "text",
      x: MARGIN + CONTENT_WIDTH,
      y: MARGIN - 6,
      text: `Página ${index + 1} de ${page.pages.length}`,
      size: 8,
      bold: false,
      gray: 0.5,
      align: "right",
    })
  })

  return page.pages
}

// ─── Serialização PDF (WinAnsi / cp1252) ────────────────────────────────────

/** Caracteres fora do Latin-1 que o WinAnsiEncoding cobre. */
const WIN_ANSI_EXTRA: Record<string, number> = {
  "€": 0x80,
  "‚": 0x82,
  "„": 0x84,
  "…": 0x85,
  "†": 0x86,
  "‡": 0x87,
  "ˆ": 0x88,
  "‰": 0x89,
  "Š": 0x8a,
  "‹": 0x8b,
  "Œ": 0x8c,
  "Ž": 0x8e,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "•": 0x95,
  "–": 0x96,
  "—": 0x97,
  "˜": 0x98,
  "™": 0x99,
  "š": 0x9a,
  "›": 0x9b,
  "œ": 0x9c,
  "ž": 0x9e,
  "Ÿ": 0x9f,
}

function encodeWinAnsi(text: string): number[] {
  const bytes: number[] = []
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0x3f
    const extra = WIN_ANSI_EXTRA[ch]
    if (code < 0x80) bytes.push(code)
    else if (code >= 0xa0 && code <= 0xff) bytes.push(code)
    else if (extra !== undefined) bytes.push(extra)
    else bytes.push(0x3f) // "?" — nunca quebra o arquivo por um caractere exótico
  }
  return bytes
}

/** String literal do PDF: escapa parênteses/barra e usa octal fora do ASCII. */
function pdfString(text: string): string {
  let out = "("
  for (const byte of encodeWinAnsi(text)) {
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      out += "\\" + String.fromCharCode(byte)
    } else if (byte >= 0x20 && byte < 0x7f) {
      out += String.fromCharCode(byte)
    } else {
      out += "\\" + byte.toString(8).padStart(3, "0")
    }
  }
  return out + ")"
}

function num(value: number): string {
  return Number(value.toFixed(2)).toString()
}

function contentStream(ops: DrawOp[]): string {
  const parts: string[] = []
  for (const op of ops) {
    if (op.kind === "line") {
      parts.push(
        `${num(op.gray)} G 0.6 w ${num(op.x1)} ${num(op.y)} m ${num(op.x2)} ${num(op.y)} l S`,
      )
    } else {
      const width = approxTextWidth(op.text, op.size, op.bold)
      const x = op.align === "right" ? op.x - width : op.x
      parts.push(
        `BT /${op.bold ? "F2" : "F1"} ${num(op.size)} Tf ${num(op.gray)} g ` +
          `${num(x)} ${num(op.y)} Td ${pdfString(op.text)} Tj ET`,
      )
    }
  }
  return parts.join("\n")
}

/**
 * Monta o PDF completo e devolve os bytes prontos para baixar.
 * Lança erro se não houver nada para exportar — quem chama mostra o aviso,
 * em vez de baixar um arquivo vazio em silêncio.
 */
export function buildStatisticsPdf(data: StatisticsPdfData): Uint8Array<ArrayBuffer> {
  if (data.totals.length === 0 && data.disciplines.length === 0 && data.days.length === 0) {
    throw new Error("Não há estatísticas para exportar no período selecionado.")
  }

  const pages = buildPages(data)

  // Objetos: 1 catálogo, 2 páginas, 3/4 fontes, depois página+conteúdo por folha.
  const objects: string[] = []
  const pageObjectIds = pages.map((_, i) => 5 + i * 2)
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>"
  objects[2] =
    `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] ` +
    `/Count ${pages.length} >>`
  objects[3] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  objects[4] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
  pages.forEach((ops, i) => {
    const stream = contentStream(ops)
    const pageId = 5 + i * 2
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE_WIDTH)} ${num(PAGE_HEIGHT)}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })

  // O conteúdo é ASCII puro (acentos viram escape octal), então o
  // comprimento em caracteres é o comprimento em bytes — offsets exatos.
  let pdf = "%PDF-1.4\n"
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = pdf.length
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xrefStart = pdf.length
  pdf += `xref\n0 ${objects.length}\n`
  pdf += "0000000000 65535 f \n"
  for (let id = 1; id < objects.length; id++) {
    pdf += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`
  }
  pdf +=
    `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`

  const bytes = new Uint8Array(pdf.length)
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff
  return bytes
}
