import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import { buildStatisticsPdf, type StatisticsPdfData } from "./statistics-pdf"

/**
 * Item 12 da P2 — exportação em PDF das Estatísticas.
 * Antes o botão "PDF" só chamava `window.print()`: nenhum arquivo era
 * gerado e, onde o diálogo de impressão é suprimido, o clique parecia
 * morto (auditoria de 22/12/2026). Agora o PDF é montado no cliente, sem
 * dependência nova, com os mesmos números da tela/CSV.
 */

function sampleData(overrides: Partial<StatisticsPdfData> = {}): StatisticsPdfData {
  return {
    periodLabel: "Últimos 90 dias (24/09/2026 a 22/12/2026)",
    filtersLabel: "Disciplina: Língua Portuguesa",
    generatedAtLabel: "22/12/2026 às 11:04 (America/Sao Paulo)",
    totals: [
      { label: "Tempo total no período", value: "123h 45min" },
      { label: "Questões", value: "2.345" },
      { label: "Acurácia", value: "72%" },
    ],
    disciplines: [
      {
        name: "Língua Portuguesa",
        timeLabel: "40h 10min",
        sessions: 60,
        questions: 900,
        correct: 700,
        accuracyLabel: "78%",
        classificationLabel: "Em desenvolvimento",
      },
      {
        name: "Direito Constitucional",
        timeLabel: "30h 00min",
        sessions: 40,
        questions: 600,
        correct: 360,
        accuracyLabel: "60%",
        classificationLabel: "Atenção",
      },
    ],
    days: [
      {
        dateLabel: "22/12/2026",
        minutes: 95.4,
        sessions: 3,
        questions: 40,
        correct: 30,
        wrong: 10,
        accuracyLabel: "75%",
        focusLabel: "82%",
        pages: 12,
        flashcards: 20,
      },
    ],
    notes: [],
    ...overrides,
  }
}

/** Bytes do PDF como texto, com os escapes octais do WinAnsi desfeitos. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1")
  return raw
    .replace(/\\([0-7]{3})/g, (_, octal: string) =>
      String.fromCharCode(parseInt(octal, 8)),
    )
    .replace(/\\([()\\])/g, "$1")
}

describe("buildStatisticsPdf — arquivo válido", () => {
  it("começa com %PDF, termina com %%EOF e a xref aponta para os objetos", () => {
    const bytes = buildStatisticsPdf(sampleData())
    const raw = Buffer.from(bytes).toString("latin1")
    assert.ok(raw.startsWith("%PDF-1.4\n"))
    assert.ok(raw.trimEnd().endsWith("%%EOF"))

    const xref = raw.slice(raw.lastIndexOf("\nxref\n"))
    const entries = [...xref.matchAll(/^(\d{10}) 00000 n $/gm)]
    assert.ok(entries.length >= 5, "xref deveria listar os objetos")
    entries.forEach((entry, index) => {
      const offset = Number(entry[1])
      assert.ok(
        raw.startsWith(`${index + 1} 0 obj`, offset),
        `offset do objeto ${index + 1} deveria apontar para "${index + 1} 0 obj"`,
      )
    })
  })

  it("período, totais e disciplinas entram com os números recebidos", () => {
    const text = pdfText(buildStatisticsPdf(sampleData()))
    assert.match(text, /Estatísticas de estudo/)
    assert.match(text, /Período: Últimos 90 dias \(24\/09\/2026 a 22\/12\/2026\)/)
    assert.match(text, /Filtros: Disciplina: Língua Portuguesa/)
    assert.match(text, /Tempo total no período/)
    assert.match(text, /123h 45min/)
    assert.match(text, /2\.345/)
    assert.match(text, /Língua Portuguesa/)
    assert.match(text, /40h 10min/)
    assert.match(text, /Em desenvolvimento/)
    assert.match(text, /Direito Constitucional/)
    assert.match(text, /Atenção/)
    // Linha do dia: minutos arredondados como no CSV (95.4 -> 95)
    assert.match(text, /22\/12\/2026/)
    assert.match(text, /\(95\) Tj/)
    assert.match(text, /Página 1 de 1/)
  })

  it("acentos e caracteres especiais não quebram o arquivo", () => {
    const bytes = buildStatisticsPdf(
      sampleData({
        disciplines: [
          {
            name: "Direito (Civil) \\ Penal — çãõé",
            timeLabel: "1h 00min",
            sessions: 1,
            questions: 2,
            correct: 1,
            accuracyLabel: "50%",
            classificationLabel: "Crítico",
          },
        ],
      }),
    )
    const raw = Buffer.from(bytes).toString("latin1")
    assert.ok(raw.includes("\\(Civil\\)"), "parênteses precisam ser escapados")
    assert.ok(raw.trimEnd().endsWith("%%EOF"))
    assert.match(pdfText(bytes), /Crítico/)
  })

  it("muitos dias paginam e repetem o cabeçalho da tabela", () => {
    const days = Array.from({ length: 200 }, (_, i) => ({
      dateLabel: `${String((i % 28) + 1).padStart(2, "0")}/10/2026`,
      minutes: 60,
      sessions: 2,
      questions: 20,
      correct: 15,
      wrong: 5,
      accuracyLabel: "75%",
      focusLabel: "80%",
      pages: 10,
      flashcards: 5,
    }))
    const text = pdfText(buildStatisticsPdf(sampleData({ days })))
    const pageCount = [...text.matchAll(/\/Type \/Page[^s]/g)].length
    assert.ok(pageCount > 1, `esperava várias páginas, veio ${pageCount}`)
    assert.ok([...text.matchAll(/Flashcards/g)].length >= 2, "cabeçalho repetido")
    assert.match(text, new RegExp(`Página ${pageCount} de ${pageCount}`))
  })

  it("sem nada para exportar, lança erro em vez de baixar arquivo vazio", () => {
    assert.throws(
      () =>
        buildStatisticsPdf(
          sampleData({ totals: [], disciplines: [], days: [] }),
        ),
      /Não há estatísticas para exportar/,
    )
  })
})

describe("botão PDF das Estatísticas — fiação na tela", () => {
  const viewSource = fs.readFileSync(
    path.join(
      process.cwd(),
      "src",
      "features",
      "statistics",
      "components",
      "statistics-center-view.tsx",
    ),
    "utf-8",
  )

  it("gera e baixa um .pdf de verdade, sem depender de window.print", () => {
    assert.match(viewSource, /buildStatisticsPdf\(/)
    assert.match(viewSource, /application\/pdf/)
    // Fase A1: o nome do arquivo reflete o período filtrado, não só a data.
    assert.match(viewSource, /extension: "pdf"/)
    assert.match(viewSource, /buildExportFileName\(/)
    assert.match(viewSource, /onClick=\{exportPDF\}/)
    assert.doesNotMatch(viewSource, /window\.print\(\)/)
  })

  it("usa os mesmos buckets/disciplineStats do CSV e avisa se falhar", () => {
    assert.match(viewSource, /disciplines: disciplineStats\.map\(/)
    assert.match(viewSource, /days: buckets\.map\(/)
    assert.match(viewSource, /toast\.error\(/)
    assert.match(viewSource, /Não foi possível gerar o PDF/)
  })
})
