import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import { pluralize, pluralWord } from "../../../lib/plural"
import { formatAccumulated } from "../../ranking/lib/ranking-engine"

/**
 * Fase 3 da estética (frente C) — plurais, decimais pt-BR e texto legível
 * nas telas de estatísticas, mentor, concursos, planos, edital, ranking e
 * biblioteca.
 *
 * Teste de "wiring" (padrão do projeto): sem renderização React aqui, as
 * garantias de texto exibido são travadas na fonte + no comportamento do
 * helper de pluralização (contagens 0, 1 e 2).
 */

const PARTITION_FILES = [
  "src/features/statistics/components/statistics-center-view.tsx",
  "src/features/statistics/components/statistics-charts.tsx",
  "src/features/mentor/components/mentor-overview.tsx",
  "src/features/concursos/components/concursos-manager-view.tsx",
  "src/features/planos/components/planos-view.tsx",
  "src/features/edital/components/edital-accordion.tsx",
  "src/features/edital-importer/components/edital-importer.tsx",
  "src/features/editais/components/pedir-edital-view.tsx",
  "src/features/biblioteca/components/biblioteca-view.tsx",
  "src/features/ranking/components/ranking-view.tsx",
  "src/features/ranking/components/public-study-profile-modal.tsx",
]

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

describe("frente C — helper de pluralização (0, 1 e 2)", () => {
  it("pluralize concorda em 0, 1 e 2", () => {
    assert.equal(pluralize(0, "dia", "dias"), "0 dias")
    assert.equal(pluralize(1, "dia", "dias"), "1 dia")
    assert.equal(pluralize(2, "dia", "dias"), "2 dias")
    assert.equal(pluralize(1, "questão", "questões"), "1 questão")
    assert.equal(pluralize(1, "disciplina", "disciplinas"), "1 disciplina")
    assert.equal(pluralize(1, "matéria", "matérias"), "1 matéria")
    assert.equal(pluralize(1, "bloco", "blocos"), "1 bloco")
    assert.equal(pluralize(1, "ativo", "ativos"), "1 ativo")
    assert.equal(pluralize(2, "ativo", "ativos"), "2 ativos")
  })

  it("pluralWord concorda com particípio/adjetivo", () => {
    assert.equal(pluralWord(1, "tópico concluído", "tópicos concluídos"), "tópico concluído")
    assert.equal(pluralWord(0, "tópico concluído", "tópicos concluídos"), "tópicos concluídos")
    assert.equal(pluralWord(1, "acumulada", "acumuladas"), "acumulada")
    assert.equal(pluralWord(2, "acumulada", "acumuladas"), "acumuladas")
  })

  it("formatAccumulated do ranking concorda (1 questão/página)", () => {
    assert.equal(formatAccumulated(1, "QUESTOES"), "1 questão")
    assert.equal(formatAccumulated(2, "QUESTOES"), "2 questões")
    assert.equal(formatAccumulated(1, "PAGINAS"), "1 página")
    assert.equal(formatAccumulated(0, "PAGINAS"), "0 páginas")
  })
})

describe("frente C — plurais fixos removidos das telas", () => {
  it("concursos: 'Falta 1 dia', '1 disciplina:' e '1 ativo'", () => {
    const source = readSource("src/features/concursos/components/concursos-manager-view.tsx")
    assert.match(source, /"Falta 1 dia"/)
    assert.doesNotMatch(source, /Faltam \$\{concurso\.days_remaining\} dias/)
    assert.match(source, /pluralize\(template\.disciplines\.length, "disciplina", "disciplinas"\)\}: /)
    assert.match(source, /pluralize\(activeCount, "ativo", "ativos"\)/)
  })

  it("planos: matérias/blocos/disciplinas com pluralize", () => {
    const source = readSource("src/features/planos/components/planos-view.tsx")
    assert.match(source, /pluralize\(plan\.disciplinesCount, "matéria", "matérias"\)/)
    assert.match(source, /pluralize\(d\.itemsCount, "bloco", "blocos"\)/)
    assert.doesNotMatch(source, /\{plan\.disciplinesCount\} matérias/)
    assert.doesNotMatch(source, /\{d\.itemsCount\} blocos/)
  })

  it("edital: '1 de N tópico concluído' e acertos/erros/questões", () => {
    const source = readSource("src/features/edital/components/edital-accordion.tsx")
    assert.match(
      source,
      /pluralWord\(completedTopicsCount, "tópico concluído", "tópicos concluídos"\)/,
    )
    assert.match(source, /pluralWord\(totalCorrect, "acerto", "acertos"\)/)
    assert.match(source, /pluralWord\(totalWrong, "erro", "erros"\)/)
    assert.match(source, /pluralWord\(totalQuestions, "questão", "questões"\)/)
  })

  it("estatísticas: tooltip de questões/páginas/sessões com plural", () => {
    const source = readSource("src/features/statistics/components/statistics-charts.tsx")
    assert.match(source, /pluralWord\(b\.questions, "questão", "questões"\)/)
    assert.match(source, /pluralize\(b\.pages, "página", "páginas"\)/)
    assert.match(source, /pluralize\(b\.sessions, "sessão", "sessões"\)/)
    assert.doesNotMatch(source, /\$\{b\.pages\} páginas/)
    assert.doesNotMatch(source, /\$\{b\.sessions\} sessões/)
  })

  it("ranking: '1 questão acumulada' e modal de perfil '1 dia/1 questão'", () => {
    const ranking = readSource("src/features/ranking/components/ranking-view.tsx")
    assert.match(ranking, /pluralWord\(student\.questions, "acumulada", "acumuladas"\)/)
    assert.doesNotMatch(ranking, /metricValueFor\(student, metric\) : "0"\} acumulados/)

    const modal = readSource("src/features/ranking/components/public-study-profile-modal.tsx")
    // Fase 1 ranking seguro: o modal só exibe `currentProfile` (perfil do
    // userId atual); a garantia de plural é a mesma, sobre a fonte nova.
    assert.match(modal, /pluralWord\(currentProfile\.stats\?\.currentStreak \?\? 0, "dia", "dias"\)/)
    assert.match(modal, /pluralize\(d\.totalQuestions, "questão", "questões"\)/)
    assert.doesNotMatch(modal, /\{d\.totalQuestions\} questões/)
    assert.doesNotMatch(modal, /longestStreak \?\? 0\}d/)
  })

  it("mentor e pedir-edital: simulado(s) e pedido(s)", () => {
    const mentor = readSource("src/features/mentor/components/mentor-overview.tsx")
    assert.match(mentor, /pluralize\(simulations\.count, "simulado", "simulados"\)/)

    const pedir = readSource("src/features/editais/components/pedir-edital-view.tsx")
    assert.match(pedir, /pluralize\(filteredRequests\.length, "pedido", "pedidos"\)/)
  })
})

describe("frente C — decimais pt-BR", () => {
  it("média semanal: vírgula decimal e singular até 1 ('0,3 dia')", () => {
    const source = readSource("src/features/statistics/components/statistics-center-view.tsx")
    assert.match(source, /frequency\.weeklyAvgDays\.toLocaleString\("pt-BR"/)
    assert.match(source, /weeklyAvgDays > 0 && frequency\.weeklyAvgDays <= 1 \? "dia" : "dias"/)
    assert.doesNotMatch(source, /weeklyAvgDays\.toFixed\(1\)/)
    // O formato em si: 0.3 -> "0,3" em pt-BR.
    assert.equal(
      (0.3).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
      "0,3",
    )
  })

  it("percentuais formatados com vírgula (planos, modal, ranking, edital)", () => {
    const planos = readSource("src/features/planos/components/planos-view.tsx")
    assert.match(planos, /toLocaleString\("pt-BR", \{ maximumFractionDigits: 1 \}\)/)
    assert.doesNotMatch(planos, /\$\{(?:activePlan|selectedPlan)\.adherencePercentage\}%/)

    const modal = readSource("src/features/ranking/components/public-study-profile-modal.tsx")
    assert.match(modal, /formatPercent\(currentProfile\.stats\.accuracyPercentage\)/)
    assert.doesNotMatch(modal, /\$\{(?:profile|currentProfile)\.stats\.accuracyPercentage\}%/)

    const ranking = readSource("src/features/ranking/components/ranking-view.tsx")
    assert.match(ranking, /percentage\.toLocaleString\("pt-BR"/)

    const edital = readSource("src/features/edital/components/edital-accordion.tsx")
    assert.match(edital, /overallProgressPercentage\.toLocaleString\("pt-BR"/)
    // Fase 3C: o percentual gravado é clampado antes de formatar.
    assert.match(edital, /storedAccuracy\.toLocaleString\("pt-BR"/)
  })
})

describe("frente C — texto legível e acabamento", () => {
  it("nenhum text-[10px] nem tick de gráfico em 10px na partição", () => {
    for (const file of PARTITION_FILES) {
      const source = readSource(file)
      assert.doesNotMatch(source, /text-\[10px\]/, `${file} não deve ter text-[10px]`)
      assert.doesNotMatch(source, /fontSize: 10\b/, `${file} não deve ter tick em 10px`)
    }
  })

  it("linha ativa de concurso com borda compensada (sem deslocar 2px)", () => {
    const source = readSource("src/features/concursos/components/concursos-manager-view.tsx")
    assert.match(source, /border-l-2 border-l-transparent/)
    assert.match(source, /concurso\.is_active && "border-l-primary"/)
    assert.doesNotMatch(source, /concurso\.is_active && "border-l-2 border-l-primary"/)
  })

  it("truncate com title onde o nome some no mobile", () => {
    const concursos = readSource("src/features/concursos/components/concursos-manager-view.tsx")
    assert.match(concursos, /truncate" title=\{concurso\.name\}/)

    const biblioteca = readSource("src/features/biblioteca/components/biblioteca-view.tsx")
    assert.match(biblioteca, /title=\{item\.title\}/)
    assert.match(biblioteca, /title=\{item\.disciplineName \|\| undefined\}/)

    const ranking = readSource("src/features/ranking/components/ranking-view.tsx")
    assert.match(ranking, /title=\{cleanStudentName\(student\.name\)\}/)
  })
})
