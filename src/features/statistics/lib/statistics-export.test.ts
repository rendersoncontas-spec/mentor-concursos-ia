import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import {
  buildExportFileName,
  buildExportPeriodLabel,
  buildStatisticsCsv,
  buildTruncationWarnings,
  csvCell,
  qualifyWindowTotalLabel,
} from "./statistics-export"

/**
 * Fase A1 (frente exportação) — período verdadeiro, CSV que não quebra e
 * aviso de truncamento viajando junto com os números.
 */

describe("rótulo do período exportado", () => {
  it("período filtrado não é chamado de Mês nem de 90 dias", () => {
    const label = buildExportPeriodLabel({
      range: "7",
      firstKey: "2026-12-16",
      lastKey: "2026-12-22",
    })
    assert.equal(label, "Últimos 7 dias (16/12/2026 a 22/12/2026)")
    assert.doesNotMatch(label, /Mês|90 dias/)
  })

  it("personalizado mostra as datas escolhidas; Tudo diz o histórico e o intervalo", () => {
    assert.equal(
      buildExportPeriodLabel({ range: "custom", firstKey: "2026-11-01", lastKey: "2026-11-10" }),
      "Período personalizado (01/11/2026 a 10/11/2026)",
    )
    assert.equal(
      buildExportPeriodLabel({ range: "all", firstKey: "2025-01-05", lastKey: "2026-12-22" }),
      "Todo o histórico (registros de 05/01/2025 a 22/12/2026)",
    )
    assert.equal(
      buildExportPeriodLabel({ range: "all", firstKey: null, lastKey: null }),
      "Todo o histórico (sem registros)",
    )
    assert.equal(
      buildExportPeriodLabel({ range: "custom", firstKey: null, lastKey: null }),
      "Período personalizado (datas não informadas)",
    )
  })

  it("nome do arquivo reflete o filtro real", () => {
    assert.equal(
      buildExportFileName({
        range: "7",
        firstKey: "2026-12-16",
        lastKey: "2026-12-22",
        extension: "csv",
      }),
      "estatisticas-ultimos-7-dias-2026-12-16-a-2026-12-22.csv",
    )
    assert.equal(
      buildExportFileName({
        range: "custom",
        firstKey: "2026-11-01",
        lastKey: "2026-11-10",
        extension: "pdf",
      }),
      "estatisticas-periodo-personalizado-2026-11-01-a-2026-11-10.pdf",
    )
    assert.equal(
      buildExportFileName({ range: "all", firstKey: null, lastKey: null, extension: "pdf" }),
      "estatisticas-todo-o-historico.pdf",
    )
  })
})

describe("totais de janela dentro do período filtrado", () => {
  it("janela inteira dentro do período mantém o rótulo", () => {
    assert.equal(
      qualifyWindowTotalLabel("Mês", "2026-12-01", "2026-12-22", "2026-09-24", "2026-12-22"),
      "Mês",
    )
  })

  it("janela maior que o filtro sai marcada como parcial", () => {
    assert.equal(
      qualifyWindowTotalLabel(
        "Últimos 90 dias",
        "2026-09-24",
        "2026-12-22",
        "2026-12-16",
        "2026-12-22",
      ),
      "Últimos 90 dias (parcial no período selecionado)",
    )
    assert.equal(
      qualifyWindowTotalLabel("Mês", "2026-12-01", "2026-12-22", "2026-12-16", "2026-12-22"),
      "Mês (parcial no período selecionado)",
    )
  })

  it("janela fora do período é omitida, não vira zero fingido", () => {
    assert.equal(
      qualifyWindowTotalLabel("Hoje", "2026-12-22", "2026-12-22", "2026-11-01", "2026-11-10"),
      null,
    )
    assert.equal(qualifyWindowTotalLabel("Hoje", "2026-12-22", "2026-12-22", null, null), null)
  })
})

describe("CSV escapando separador, aspas e quebra de linha", () => {
  it("célula com ; aspas ou quebra de linha vai entre aspas", () => {
    assert.equal(csvCell('Direito; Civil "I"'), '"Direito; Civil ""I"""')
    assert.equal(csvCell("Linha 1\nLinha 2"), '"Linha 1\nLinha 2"')
    assert.equal(csvCell("Português"), "Português")
    assert.equal(csvCell(12.5), "12,5")
    assert.equal(csvCell(null), "")
    assert.equal(csvCell("=SOMA(A1:A2)"), "'=SOMA(A1:A2)")
  })

  it("disciplina com ponto e vírgula não desloca as colunas", () => {
    const csv = buildStatisticsCsv({
      periodLabel: "Últimos 7 dias (16/12/2026 a 22/12/2026)",
      filtersLabel: null,
      generatedAtLabel: "22/12/2026 às 15:00 (America/Sao Paulo)",
      notes: [],
      days: [],
      disciplines: [
        {
          name: 'Direito; Civil "I"\nParte geral',
          minutes: 90,
          sessions: 2,
          questions: 10,
          correct: 7,
          accuracy: 70,
          trendLabel: "▲ +12,5% vs 1ª metade",
          classificationLabel: "Atenção",
          attentionScore: 42,
        },
      ],
    })
    assert.match(csv, /^periodo;Últimos 7 dias \(16\/12\/2026 a 22\/12\/2026\)$/m)
    assert.match(csv, /^filtros;Sem filtros além do período$/m)
    assert.ok(
      csv.includes('"Direito; Civil ""I""\nParte geral";90;2;10;7;70;'),
      "nome escapado e colunas seguintes no lugar",
    )
  })

  it("avisos entram no cabeçalho do CSV", () => {
    const csv = buildStatisticsCsv({
      periodLabel: "Todo o histórico (sem registros)",
      filtersLabel: "Disciplina: Português",
      generatedAtLabel: "22/12/2026 às 15:00 (America/Sao Paulo)",
      notes: ["A leitura de sessões atingiu o limite."],
      days: [],
      disciplines: [],
    })
    assert.match(csv, /^aviso;A leitura de sessões atingiu o limite\.$/m)
    assert.match(csv, /^filtros;Disciplina: Português$/m)
  })
})

describe("avisos de truncamento", () => {
  it("sessões cortadas avisam que as recentes podem ter ficado fora", () => {
    const warnings = buildTruncationWarnings({ sessionsTruncated: true, sessionsLimit: 50000 })
    assert.equal(warnings.length, 1)
    const [warning] = warnings
    assert.ok(warning)
    assert.match(warning, /limite de 50\.000 sessões/)
    assert.match(warning, /mais recentes podem ter ficado fora/)
    assert.match(warning, /incompletos/)
  })

  it("tentativas cortadas avisam que as antigas podem ter ficado fora", () => {
    const warnings = buildTruncationWarnings({ attemptsTruncated: true, attemptsLimit: 50000 })
    assert.equal(warnings.length, 1)
    const [warning] = warnings
    assert.ok(warning)
    assert.match(warning, /limite de 50\.000 tentativas/)
    assert.match(warning, /mais antigas podem ter ficado fora/)
  })

  it("sem truncamento, nenhum aviso", () => {
    assert.deepEqual(buildTruncationWarnings({}), [])
    assert.deepEqual(
      buildTruncationWarnings({ sessionsTruncated: false, attemptsTruncated: false }),
      [],
    )
  })
})

describe("fiação na tela e na leitura (truncamento avisado)", () => {
  const read = (...parts: string[]) =>
    fs.readFileSync(path.join(process.cwd(), ...parts), "utf-8")
  const view = read(
    "src",
    "features",
    "statistics",
    "components",
    "statistics-center-view.tsx",
  )
  const action = read(
    "src",
    "application",
    "study-analytics",
    "statistics-center.action.ts",
  )

  it("a action detecta o corte com uma linha sentinela e sinaliza no payload", () => {
    assert.match(action, /maxRows: SESSIONS_LIMIT \+ 1/)
    assert.match(action, /maxRows: ATTEMPTS_LIMIT \+ 1/)
    assert.match(action, /sessionsTruncated/)
    assert.match(action, /attemptsTruncated/)
  })

  it("a tela avisa o truncamento e exporta com período/nome verdadeiros", () => {
    assert.match(view, /buildTruncationWarnings\(/)
    assert.match(view, /truncationWarnings\.map\(/)
    assert.match(view, /buildStatisticsCsv\(/)
    assert.match(view, /buildExportPeriodLabel\(/)
    assert.match(view, /buildExportFileName\(/)
    assert.match(view, /qualifyWindowTotalLabel\(/)
  })
})
