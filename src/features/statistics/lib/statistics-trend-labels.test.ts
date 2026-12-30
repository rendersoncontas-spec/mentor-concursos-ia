import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import {
  comparisonDeltaLabel,
  comparisonDeltaShortLabel,
  disciplineTrendLabel,
  disciplineTrendShortLabel,
  formatSignedMinutes,
  reportDeltaLabel,
} from "./statistics-trend-labels"

/**
 * Fase A1 (frente tendência) — nada de "Tendência +2792%" nem "vs. anterior
 * +1825" sem unidade: percentual só com base suficiente, variação sempre
 * com unidade, e texto honesto quando não há base de comparação.
 */

describe("tendência da disciplina", () => {
  it("base pequena não gera percentual absurdo: sai o tempo absoluto", () => {
    // 1ª metade com 1 min, 2ª com ~29 min = +2792% no cálculo do motor.
    const label = disciplineTrendLabel({
      trendDirection: "UP",
      deltaPct: 2792,
      firstHalfMinutes: 1,
      secondHalfMinutes: 29,
    })
    assert.equal(label, "▲ +28min em relação à 1ª metade")
    assert.doesNotMatch(label, /%/)
  })

  it("base suficiente mas magnitude absurda também sai em tempo absoluto", () => {
    const label = disciplineTrendLabel({
      trendDirection: "UP",
      deltaPct: 2792,
      firstHalfMinutes: 65,
      secondHalfMinutes: 65 + 1825,
    })
    assert.equal(label, "▲ +30h 25min em relação à 1ª metade")
  })

  it("base suficiente e magnitude legível: percentual pt-BR com vírgula", () => {
    assert.equal(
      disciplineTrendLabel({
        trendDirection: "UP",
        deltaPct: 12.5,
        firstHalfMinutes: 400,
        secondHalfMinutes: 450,
      }),
      "▲ +12,5% em relação à 1ª metade",
    )
    assert.equal(
      disciplineTrendLabel({
        trendDirection: "DOWN",
        deltaPct: -20,
        firstHalfMinutes: 500,
        secondHalfMinutes: 400,
      }),
      "▼ -20% em relação à 1ª metade",
    )
  })

  it("sem base no motor é 'sem base de comparação', nunca 'estável' disfarçado", () => {
    assert.equal(
      disciplineTrendLabel({
        trendDirection: "STABLE",
        deltaPct: null,
        firstHalfMinutes: 0,
        secondHalfMinutes: 120,
      }),
      "sem base de comparação",
    )
  })

  it("estável de verdade continua estável", () => {
    assert.equal(
      disciplineTrendLabel({
        trendDirection: "STABLE",
        deltaPct: 2,
        firstHalfMinutes: 500,
        secondHalfMinutes: 510,
      }),
      "■ estável",
    )
  })
})

describe("tendência curta da tabela (30/12/2026)", () => {
  it("só seta + valor, sem a explicação que quebrava em 3 linhas", () => {
    assert.equal(
      disciplineTrendShortLabel({
        trendDirection: "UP",
        deltaPct: 12.5,
        firstHalfMinutes: 400,
        secondHalfMinutes: 450,
      }),
      "▲ +12,5%",
    )
    assert.equal(
      disciplineTrendShortLabel({
        trendDirection: "DOWN",
        deltaPct: -20,
        firstHalfMinutes: 500,
        secondHalfMinutes: 400,
      }),
      "▼ -20%",
    )
    assert.equal(
      disciplineTrendShortLabel({
        trendDirection: "UP",
        deltaPct: 2792,
        firstHalfMinutes: 65,
        secondHalfMinutes: 65 + 1825,
      }),
      "▲ +30h 25min",
    )
  })

  it("estável e sem base continuam honestos no curto", () => {
    assert.equal(
      disciplineTrendShortLabel({
        trendDirection: "STABLE",
        deltaPct: 2,
        firstHalfMinutes: 500,
        secondHalfMinutes: 510,
      }),
      "■ estável",
    )
    assert.equal(
      disciplineTrendShortLabel({
        trendDirection: "STABLE",
        deltaPct: null,
        firstHalfMinutes: 0,
        secondHalfMinutes: 120,
      }),
      "— sem base",
    )
  })
})

describe("variação vs período anterior com unidade", () => {
  it("minutos viram tempo legível, não '+1825' pelado", () => {
    assert.equal(
      comparisonDeltaLabel({ delta: 1825, previous: 900, unit: "minutes" }),
      "+30h 25min",
    )
    assert.equal(comparisonDeltaLabel({ delta: -45, previous: 90, unit: "minutes" }), "-45min")
    assert.equal(formatSignedMinutes(60), "+1h")
    assert.equal(formatSignedMinutes(61), "+1h 01min")
  })

  it("plurais corretos e decimal com vírgula", () => {
    assert.equal(
      comparisonDeltaLabel({ delta: 1, previous: 5, unit: "questions" }),
      "+1 questão",
    )
    assert.equal(
      comparisonDeltaLabel({ delta: 12, previous: 5, unit: "questions" }),
      "+12 questões",
    )
    assert.equal(
      comparisonDeltaLabel({ delta: -1, previous: 3, unit: "sessions" }),
      "-1 sessão",
    )
    assert.equal(comparisonDeltaLabel({ delta: 2, previous: 1, unit: "days" }), "+2 dias")
    assert.equal(
      comparisonDeltaLabel({ delta: 3.5, previous: 10, unit: "questions" }),
      "+3,5 questões",
    )
    assert.equal(comparisonDeltaLabel({ delta: 4.25, previous: 70, unit: "pp" }), "+4,3 p.p.")
  })

  it("sem base anterior avisa em vez de inventar percentual", () => {
    assert.equal(
      comparisonDeltaLabel({ delta: 1825, previous: 0, unit: "minutes" }),
      "+30h 25min (sem base no período anterior)",
    )
    assert.equal(
      comparisonDeltaLabel({ delta: 10, previous: null, unit: "questions" }),
      "+10 questões (sem base no período anterior)",
    )
  })

  it("sem comparação e igual têm texto próprio", () => {
    assert.equal(comparisonDeltaLabel({ delta: null, previous: null, unit: "minutes" }), "sem comparação")
    assert.equal(comparisonDeltaLabel({ delta: 0, previous: 100, unit: "minutes" }), "igual")
  })

  it("curto do Eu × Eu: só valor numa linha, unidade no cabeçalho", () => {
    assert.equal(comparisonDeltaShortLabel({ delta: 12, previous: 5, unit: "questions" }), "+12")
    assert.equal(comparisonDeltaShortLabel({ delta: -1, previous: 3, unit: "sessions" }), "-1")
    assert.equal(comparisonDeltaShortLabel({ delta: 3.5, previous: 10, unit: "questions" }), "+3,5")
    assert.equal(comparisonDeltaShortLabel({ delta: 1825, previous: 900, unit: "minutes" }), "+30h 25min")
    assert.equal(comparisonDeltaShortLabel({ delta: 4.25, previous: 70, unit: "pp" }), "+4,3 p.p.")
  })

  it("curto sem base não trunca a explicação: vira 'sem base'", () => {
    assert.equal(comparisonDeltaShortLabel({ delta: 1825, previous: 0, unit: "minutes" }), "sem base")
    assert.equal(comparisonDeltaShortLabel({ delta: 10, previous: null, unit: "questions" }), "sem base")
    assert.equal(comparisonDeltaShortLabel({ delta: null, previous: null, unit: "minutes" }), "—")
    assert.equal(comparisonDeltaShortLabel({ delta: 0, previous: 100, unit: "minutes" }), "igual")
  })
})

describe("delta dos resumos semanal/mensal reescrito com unidade", () => {
  it("tempo sem unidade vira horas/minutos", () => {
    assert.equal(reportDeltaLabel("tempo", "+1825 ▲"), "▲ +30h 25min")
    assert.equal(reportDeltaLabel("pausa", "-30 ▼"), "▼ -30min")
  })

  it("contagens ganham a unidade da linha, com plural", () => {
    assert.equal(reportDeltaLabel("questoes", "+1 ▲"), "▲ +1 questão")
    assert.equal(reportDeltaLabel("sessoes", "-2 ▼"), "▼ -2 sessões")
    assert.equal(reportDeltaLabel("dias", "+3 ▲"), "▲ +3 dias")
    assert.equal(reportDeltaLabel("paginas", "+10 ▲"), "▲ +10 páginas")
    assert.equal(reportDeltaLabel("flashcards", "+1 ▲"), "▲ +1 flashcard")
    assert.equal(reportDeltaLabel("acertos", "+5 ▲"), "▲ +5 acertos")
  })

  it("acurácia/foco em p.p. com vírgula; sem base e zero honestos", () => {
    assert.equal(reportDeltaLabel("acuraciia", "+5pp ▲"), "▲ +5 p.p.")
    assert.equal(reportDeltaLabel("foco", "-3pp ▼"), "▼ -3 p.p.")
    assert.equal(reportDeltaLabel("acuraciia", "—"), "sem base de comparação")
    assert.equal(reportDeltaLabel("tempo", "0 ■"), "■ igual")
  })
})

describe("fiação na tela", () => {
  // Fase 4D: view dividida (sections/format); a trava lê o conjunto.
  const view = [
    "statistics-center-view.tsx",
    "statistics-center-sections.tsx",
    "statistics-center-format.ts",
  ]
    .map((f) =>
      fs.readFileSync(
        path.join(process.cwd(), "src", "features", "statistics", "components", f),
        "utf-8",
      ),
    )
    .join("\n")
  const charts = fs.readFileSync(
    path.join(
      process.cwd(),
      "src",
      "features",
      "statistics",
      "components",
      "statistics-charts.tsx",
    ),
    "utf-8",
  )

  it("chip de tendência usa o rótulo honesto com as metades da disciplina", () => {
    assert.match(view, /disciplineTrendLabel\(/)
    assert.match(view, /firstHalfMinutes=\{d\.firstHalfMinutes\}/)
    assert.doesNotMatch(view, /Math\.round\(delta\)\}%\}/)
  })

  it("comparações e resumos mostram unidade", () => {
    assert.match(view, /unit=\{CMP_UNITS\[c\.key\]\}/)
    assert.match(view, /reportDeltaLabel\(r\.id, r\.deltaLabel\)/)
    assert.match(charts, /comparisonDeltaLabel\(/)
    assert.match(charts, /comparisonDeltaShortLabel\(/)
  })
})
