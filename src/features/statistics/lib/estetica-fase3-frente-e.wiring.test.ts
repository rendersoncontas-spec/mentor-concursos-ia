import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Fase 3 da estética (frente E) — redução de espaços vazios nas telas das
 * frentes A/B/C, sem espremer: tokens da Fase 2 (seção space-y-5, cartão
 * p-4, rounded-lg) são o piso.
 *
 * Teste de "wiring" (padrão do projeto): as garantias de layout são
 * travadas na fonte.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

const ROOT_FILES = [
  "src/features/planos/components/planos-view.tsx",
  "src/features/biblioteca/components/biblioteca-view.tsx",
  "src/features/concursos/components/concursos-manager-view.tsx",
  "src/features/statistics/components/statistics-center-view.tsx",
  "src/features/ranking/components/ranking-view.tsx",
  "src/features/edital/components/edital-accordion.tsx",
]

describe("frente E — respiro inferior único (sem pb-8 duplicado na raiz)", () => {
  it("raízes das telas não somam pb-8 ao respiro do <main>", () => {
    for (const file of ROOT_FILES) {
      const source = readSource(file)
      // A2: a Biblioteca (tela densa de lista) apertou a raiz para
      // space-y-4 de propósito. Auditoria visual 29/12/2026: Estatísticas
      // e Ranking apertaram a raiz para space-y-3.5 (Estatísticas com
      // print:space-y-3); Planos, Concursos e Edital mantêm space-y-5.
      // Nenhuma raiz soma pb-8 ao respiro do <main>.
      const rootToken = file.includes("biblioteca")
        ? /className="space-y-4"/
        : file.includes("statistics")
          ? /className="space-y-3\.5 print:space-y-3"/
          : file.includes("ranking")
            ? /className="space-y-3\.5"/
            : /className="space-y-5"/
      assert.doesNotMatch(source, /space-y-(?:3\.5|[45]) pb-8/, `${file} não deve ter pb-8 na raiz`)
      assert.match(source, rootToken, `${file} mantém o token da raiz`)
    }
  })
})

describe("frente E — estados vazios/erro sem altura artificial", () => {
  it("histórico, planejamento e ranking sem py-12/py-16 nos vazios", () => {
    const history = readSource("src/features/history/components/history-view.tsx")
    assert.doesNotMatch(history, /justify-center py-12/)
    assert.match(history, /justify-center py-8/)

    const planning = readSource("src/features/planejamento/components/planning-view.tsx")
    assert.doesNotMatch(planning, /py-12 flex|my-auto py-16/)

    const ranking = readSource("src/features/ranking/components/ranking-view.tsx")
    assert.doesNotMatch(ranking, /px-4 py-12/)
  })

  it("importador de edital: upload py-6 e análise py-10 (antes py-8/py-16)", () => {
    const importer = readSource("src/features/edital-importer/components/edital-importer.tsx")
    assert.match(importer, /border-dashed px-6 py-6/)
    assert.doesNotMatch(importer, /gap-3 py-16/)
  })

  it("pedir edital: token space-y-5/p-4/rounded-lg e sem my-4 duplicado", () => {
    const pedir = readSource("src/features/editais/components/pedir-edital-view.tsx")
    assert.doesNotMatch(pedir, /space-y-6/)
    assert.doesNotMatch(pedir, /p-6 flex flex-col[^"]*my-4/)
    assert.match(pedir, /rounded-lg border bg-card p-4/)
  })
})

describe("frente E — largura aproveitada no desktop", () => {
  it("catálogo de concursos: modelo único atravessa a grade", () => {
    const concursos = readSource("src/features/concursos/components/concursos-manager-view.tsx")
    assert.match(concursos, /CONCURSO_CATALOG\.length === 1/)
    assert.match(concursos, /sm:col-span-2 xl:col-span-3/)
  })

  it("mentor: listas com mais de um item em duas colunas (lg)", () => {
    const mentor = readSource("src/features/mentor/components/mentor-overview.tsx")
    assert.match(mentor, /insights\.length > 1 \? "lg:grid-cols-2"/)
    assert.match(mentor, /items\.length > 1 \? "lg:grid-cols-2"/)
  })

  it("biblioteca: busca mais larga no desktop (max-w-lg)", () => {
    const biblioteca = readSource("src/features/biblioteca/components/biblioteca-view.tsx")
    assert.match(biblioteca, /sm:max-w-md lg:max-w-lg/)
  })
})
