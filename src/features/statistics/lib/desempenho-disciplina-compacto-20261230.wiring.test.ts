// Desempenho por disciplina compacto — 30/12/2026 (decisão do dono, com
// print: "jeito de ver isso ficou muito ruim"). Trava os tokens do layout:
// tendência só seta + valor numa linha (explicação no cabeçalho/tooltip),
// grade com disciplina limitada e colunas numéricas apertadas alinhadas
// em tabular-nums, linhas baixas, celular com métricas numa linha só e
// badge de situação curto. Fórmulas/documentação curta continuam no
// subtítulo. Sem harness de renderização, a garantia é estrutural.
// Disparo do vigia em 30/12/2026 11:33 (America/Sao_Paulo): mudança real
// datada para rodar testes/tsc/lint/build das três levas de hoje
// (hambúrguer, data da prova e desempenho compacto) numa rodada só.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const sections = read(
  "src/features/statistics/components/statistics-center-sections.tsx",
)
const charts = read("src/features/statistics/components/statistics-charts.tsx")

const section = sections.slice(
  sections.indexOf("export function DisciplinasSection"),
  sections.indexOf("function SimuladoDisciplineSummary"),
)
const chip = sections.slice(sections.indexOf("function TendenciaChip"))

const GRID =
  "md:grid-cols-[minmax(0,20rem)_4.5rem_3.5rem_4rem_3rem_6.5rem_8.5rem]"

describe("desempenho por disciplina compacto (30/12/2026)", () => {
  it("grade apertada igual no cabeçalho e nas linhas, sem metade vazia", () => {
    assert.equal(section.split(GRID).length - 1, 1)
    assert.ok(
      section.includes(
        "grid-cols-[minmax(0,20rem)_4.5rem_3.5rem_4rem_3rem_6.5rem_8.5rem]",
      ),
    )
    assert.ok(section.split("justify-between").length - 1 >= 2)
    assert.doesNotMatch(section, /5\.5rem_4\.5rem_4\.5rem_4rem_5\.5rem_10rem/)
    assert.doesNotMatch(section, /minmax\(0,1fr\)_5\.5rem/)
  })

  it("tendência só seta + valor numa linha, explicação no tooltip", () => {
    assert.ok(chip.includes("disciplineTrendShortLabel(input)"))
    assert.ok(chip.includes("whitespace-nowrap"))
    assert.ok(chip.includes("tabular-nums"))
    assert.ok(chip.includes("title={`Tendência de tempo: ${fullLabel}`}"))
    assert.ok(
      section.includes(
        'title="Tendência de tempo: 2ª metade do período em relação à 1ª metade"',
      ),
    )
  })

  it("linhas baixas e números alinhados em tabular-nums", () => {
    assert.ok(section.includes("px-3 py-1.5 hover:bg-muted/40"))
    assert.doesNotMatch(section, /px-3 py-2 hover:bg-muted\/40/)
    assert.ok(
      section.includes(
        "hidden md:block text-right text-xs font-semibold tabular-nums whitespace-nowrap",
      ),
    )
    assert.ok(section.split("tabular-nums").length - 1 >= 5)
  })

  it("celular: métricas e tendência numa linha só, sem linha extra", () => {
    assert.ok(section.includes("truncate text-[11px] tabular-nums"))
    assert.ok(section.includes("quest. ·"))
    assert.doesNotMatch(section, /Linha mobile 2/)
    assert.doesNotMatch(section, /mt-0\.5 flex items-center justify-between md:hidden/)
  })

  it("situação com badge curto e fórmula documentada no subtítulo", () => {
    assert.ok(charts.includes('label: "Desenvolvendo"'))
    assert.ok(charts.includes('title: "Em desenvolvimento"'))
    assert.ok(
      section.includes(
        "Tendência = tempo da 2ª metade vs 1ª metade do período",
      ),
    )
    assert.ok(section.includes("Acurácia = acertos ÷ questões"))
  })
})
