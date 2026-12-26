import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  accuracyBarColor,
  calendarDayTextClass,
  getIntensityClass,
  intensityLevel,
  intensityTextClass,
  questoesDiffLabel,
  targetDisplayText,
  unavailablePctText,
} from "./dashboard-widget-shared"

/**
 * Fase 4D (qualidade) — comportamento dos helpers puros extraídos de
 * dashboard-widget-catalog.tsx, incluindo os textos de indisponibilidade da
 * Fase I.9 (falha de leitura nunca vira zero/"sem meta"/"livre").
 */

describe("targetDisplayText (Fase I.9)", () => {
  it("meta indisponível é distinta de ausência real de meta", () => {
    assert.equal(targetDisplayText(true, 50), "indisponível")
    assert.equal(targetDisplayText(true, null), "indisponível")
    assert.equal(targetDisplayText(false, null), "—")
    assert.equal(targetDisplayText(false, 50), 50)
    assert.equal(targetDisplayText(false, 0), 0)
  })
})

describe("unavailablePctText (Fase I.9/3a)", () => {
  it("indisponível e sem base têm textos próprios; percentual sem teto", () => {
    assert.equal(unavailablePctText(true, 80), "indisponível")
    assert.equal(unavailablePctText(false, null), "—")
    assert.match(unavailablePctText(false, 180), /180/)
    assert.match(unavailablePctText(false, 180), /%/)
  })
})

describe("questoesDiffLabel (Fase I.9)", () => {
  it("ordem dos estados: questões > meta > sem meta > diferença", () => {
    assert.equal(questoesDiffLabel(true, true, 5), "Indisponível")
    assert.equal(questoesDiffLabel(false, true, 5), "Meta indisponível")
    assert.equal(questoesDiffLabel(false, false, null), "Sem meta")
    assert.equal(questoesDiffLabel(false, false, 0), "+0 acima")
    assert.equal(questoesDiffLabel(false, false, 3), "+3 acima")
    assert.equal(questoesDiffLabel(false, false, -4), "-4 para meta")
  })
})

describe("accuracyBarColor", () => {
  it("sem questões neutra; >=50 marca; abaixo atenção", () => {
    assert.equal(accuracyBarColor(null), "bg-muted-foreground/30")
    assert.equal(accuracyBarColor(50), "bg-primary")
    assert.equal(accuracyBarColor(49.9), "bg-accent")
  })
})

describe("intensidade do calendário", () => {
  it("faixas de minutos por nível", () => {
    assert.equal(intensityLevel(0), -1)
    assert.equal(intensityLevel(59), 0)
    assert.equal(intensityLevel(60), 1)
    assert.equal(intensityLevel(179), 1)
    assert.equal(intensityLevel(180), 2)
    assert.equal(intensityLevel(299), 2)
    assert.equal(intensityLevel(300), 3)
    assert.equal(intensityLevel(479), 3)
    assert.equal(intensityLevel(480), 4)
  })

  it("classe da célula e do texto (nível máximo usa contraste do primário)", () => {
    assert.match(getIntensityClass(0), /bg-transparent/)
    assert.equal(getIntensityClass(480), "bg-primary")
    assert.equal(intensityTextClass(480), "text-primary-foreground")
    assert.equal(intensityTextClass(60), "text-foreground")
  })

  it("número do dia: estudado usa cor do nível; hoje sem estudo, primário", () => {
    assert.equal(calendarDayTextClass(480, true), "text-primary-foreground")
    assert.equal(calendarDayTextClass(60, false), "text-foreground")
    assert.equal(calendarDayTextClass(0, true), "text-primary")
    assert.equal(calendarDayTextClass(0, false), "text-muted-foreground")
  })
})
