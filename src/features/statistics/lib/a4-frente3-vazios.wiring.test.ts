import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * A4 frente 3 — vazios restantes, skeletons e listas com janela nas telas
 * de Ciclos, Biblioteca, Revisões, Planos, Estatísticas (alturas de
 * gráfico) e resultado de simulado.
 *
 * Teste de "wiring" (padrão do projeto): trava as garantias na fonte —
 * sem altura artificial nos vazios corrigidos, skeleton presente
 * espelhando o layout e janela com total visível + caminho para expandir.
 * Não trava pixel exato.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

const CICLOS = "src/features/study-cycle/components/study-cycles-view.tsx"
const BIBLIOTECA = "src/features/biblioteca/components/biblioteca-view.tsx"
const REVIEWS = "src/features/reviews/components/reviews-view.tsx"
const PLANOS = "src/features/planos/components/planos-view.tsx"
// Fase 4D (qualidade): helpers/subcomponentes saíram da view para
// arquivos irmãos; a trava lê o conjunto inteiro (format + view +
// sections) com exatamente as mesmas asserções de antes da extração.
const STATS_FILES = [
  "src/features/statistics/components/statistics-center-format.ts",
  "src/features/statistics/components/statistics-center-view.tsx",
  "src/features/statistics/components/statistics-center-sections.tsx"
]
function readStats(): string {
  return STATS_FILES.map(readSource).join("\n")
}
const CHARTS = "src/features/statistics/components/statistics-charts.tsx"
const SIMULADO = "src/features/simulados/components/simulado-result.tsx"

describe("A4 frente 3 — Ciclos: órfão, janela e vazio compacto", () => {
  it("1 ciclo atravessa a grade e 2 dividem a largura (sem célula vazia)", () => {
    const source = readSource(CICLOS)
    assert.match(source, /cycles\.length === 2 && "sm:grid-cols-2"/)
    assert.match(source, /cycles\.length > 2 && "sm:grid-cols-2 lg:grid-cols-3"/)
  })

  it("lista com janela: fatia, total visível e mostrar mais", () => {
    const source = readSource(CICLOS)
    assert.match(source, /cycles\.slice\(0, visibleCycleCount\)/)
    assert.match(source, /Mostrando \{Math\.min\(visibleCycleCount, cycles\.length\)\} de \{cycles\.length\}/)
    assert.match(source, /Mostrar mais ciclos/)
  })

  it("vazio sem altura artificial (compact) e skeleton com cabeçalho da lista", () => {
    const source = readSource(CICLOS)
    assert.match(source, /<EmptyState\s+compact/)
    assert.match(source, /Cabeçalho da lista espelhado/)
    assert.match(source, /role="status" aria-label="Carregando seus ciclos de estudo"/)
  })

  it("modais de ciclo no token p-6 (p-4 no celular), sem p-5", () => {
    for (const file of [
      "src/features/study-cycle/components/create-cycle-modal.tsx",
      "src/features/study-cycle/components/edit-cycle-modal.tsx",
    ]) {
      const source = readSource(file)
      assert.match(source, /p-4 sm:p-6/, `${file} usa o token do modal`)
      assert.doesNotMatch(source, /sm:p-5/, `${file} sem p-5 fora do token`)
    }
  })
})

describe("A4 frente 3 — Biblioteca: faixa cheia, janela e skeleton", () => {
  it("faixa-resumo com 4 métricas reais (inclui disciplinas distintas)", () => {
    const source = readSource(BIBLIOTECA)
    assert.match(source, /grid grid-cols-2 border-y border-border sm:grid-cols-4/)
    assert.match(source, /new Set\(materials\.map\(\(m\) => m\.disciplineName\.trim\(\)\)/)
    assert.doesNotMatch(source, /grid grid-cols-3 border-y/)
  })

  it("carregando, a faixa é skeleton (não mostra zeros) e a tabela espelha a grade", () => {
    const source = readSource(BIBLIOTECA)
    assert.match(source, /isLoading \? \(\s*<div aria-hidden className="grid grid-cols-2/)
    assert.match(source, /md:grid-cols-\[minmax\(0,2fr\)_minmax\(0,1fr\)_110px_100px_128px\]/)
  })

  it("materiais com janela: fatia, total filtrado e mostrar mais; busca reinicia a janela", () => {
    const source = readSource(BIBLIOTECA)
    assert.match(source, /filteredMaterials\.slice\(0, visibleMaterialCount\)/)
    assert.match(source, /Mostrar mais materiais/)
    assert.match(source, /setVisibleMaterialCount\(20\)/)
  })

  it("vazios compactos e modal sem respiro duplicado (pt-2)", () => {
    const source = readSource(BIBLIOTECA)
    assert.equal(source.match(/<EmptyState\s+compact/g)?.length, 2)
    assert.doesNotMatch(source, /space-y-4 pt-2/)
  })
})

describe("A4 frente 3 — Revisões: janela por seção e vazio compacto", () => {
  it("fila, próximas, suspensas e arquivadas renderizam em janela", () => {
    const source = readSource(REVIEWS)
    assert.match(source, /visibleDue\.slice\(0, visibleCounts\.due\)/)
    assert.match(source, /visibleUpcoming\.slice\(0, visibleCounts\.upcoming\)/)
    assert.match(source, /suspended\.slice\(0, visibleCounts\.suspended\)/)
    assert.match(source, /archived\.slice\(0, visibleCounts\.archived\)/)
  })

  it("rodapé da janela mostra total e caminho para expandir; filtro reinicia", () => {
    const source = readSource(REVIEWS)
    assert.match(source, /function ShowMoreFooter/)
    assert.match(source, /Mostrando \{shown\} de \{total\}/)
    assert.match(source, /Mostrar mais/)
    assert.match(source, /due: REVIEW_PAGE_SIZE,\s+upcoming: REVIEW_PAGE_SIZE/)
  })

  it("vazio sob a fila sem altura artificial (compact)", () => {
    const source = readSource(REVIEWS)
    assert.equal(source.match(/<EmptyState\s+compact/g)?.length, 2)
  })
})

describe("A4 frente 3 — Planos: janela, vazio único e modal no token", () => {
  it("outros planos e disciplinas do modal com janela e total", () => {
    const source = readSource(PLANOS)
    assert.match(source, /otherPlans\.slice\(0, visibleOtherPlanCount\)/)
    assert.match(source, /Mostrar mais planos/)
    assert.match(source, /selectedPlan\.disciplines\.slice\(0, visibleModalDisciplineCount\)/)
    assert.match(source, /Mostrar mais disciplinas/)
  })

  it("sem nenhum plano não empilha dois vazios; vazio compacto", () => {
    const source = readSource(PLANOS)
    assert.match(source, /\{plans\.length > 0 && \(\s*<section aria-labelledby="outros-planos"/)
    assert.match(source, /<EmptyState\s+compact/)
    assert.doesNotMatch(source, /px-4 py-5 text-center/)
  })

  it("faixa de métricas em skeleton ao carregar e modal no token p-6", () => {
    const source = readSource(PLANOS)
    assert.match(source, /isLoading \? \(\s*<MetricStrip aria-hidden>/)
    assert.match(source, /bg-slate-900 p-4 sm:p-6/)
    assert.match(source, /bg-background p-4 sm:p-6/)
  })
})

describe("A4 frente 3 — Estatísticas: gráfico proporcional e vazio enxuto", () => {
  it("alturas de gráfico proporcionais à tela (menores no celular)", () => {
    const source = readStats()
    assert.match(source, /className="h-44 sm:h-56"/)
    assert.match(source, /className="h-40 sm:h-48"/)
    // Auditoria visual 29/12/2026: gráfico principal mais baixo no
    // celular (h-44), mantendo sm:h-60 no desktop.
    assert.match(source, /className="h-44 sm:h-60"/)
    assert.doesNotMatch(source, /className="h-56"/)
    assert.doesNotMatch(source, /className="h-48"/)
    assert.doesNotMatch(source, /className="h-60"/)
  })

  it("skeleton do gráfico na mesma altura proporcional", () => {
    const source = readStats()
    assert.match(source, /<Skeleton className="h-48 w-full rounded-lg sm:h-60" \/>/)
  })

  it("vazio de gráfico sem altura artificial", () => {
    const source = readSource(CHARTS)
    assert.doesNotMatch(source, /min-h-24[^"]*py-8/)
    // Auditoria visual 29/12/2026: vazio ainda mais enxuto, px-3 py-4.
    assert.match(source, /rounded-lg px-3 py-4/)
  })
})

describe("A4 frente 3 — resultado de simulado no padrão de espaçamento", () => {
  it("seções space-y-5 e cartões p-4 rounded-lg, sem respiro duplicado", () => {
    const source = readSource(SIMULADO)
    assert.match(source, /className="space-y-5 max-w-4xl mx-auto"/)
    assert.doesNotMatch(source, /space-y-6/)
    assert.doesNotMatch(source, /rounded-xl/)
    assert.doesNotMatch(source, /pb-6/)
    assert.doesNotMatch(source, /bg-card p-5/)
  })

  it("disciplina única atravessa a grade; tópicos e gabarito com janela", () => {
    const source = readSource(SIMULADO)
    assert.match(source, /byDiscipline\.length > 1 && "sm:grid-cols-2"/)
    assert.match(source, /byTopic\.slice\(0, visibleTopicCount\)/)
    assert.match(source, /questions\.slice\(0, visibleQuestionCount\)/)
    assert.match(source, /Mostrar mais tópicos/)
    assert.match(source, /Mostrar mais questões/)
  })
})

describe("A4 frente 3 — skeletons de rota espelhando o layout real", () => {
  it("ciclos: painel + grade de cartões, sem bloco/tabela genéricos", () => {
    const source = readSource("src/app/(protected)/ciclos/loading.tsx")
    assert.match(source, /grid gap-3 sm:grid-cols-2 lg:grid-cols-3/)
    assert.doesNotMatch(source, /className="h-64/)
  })

  it("biblioteca: ferramentas + faixa + tabela na grade real", () => {
    const source = readSource("src/app/(protected)/biblioteca/loading.tsx")
    assert.match(source, /grid grid-cols-2 border-y border-border sm:grid-cols-4/)
    assert.match(source, /md:grid-cols-\[minmax\(0,2fr\)_minmax\(0,1fr\)_110px_100px_128px\]/)
  })

  it("planos: cabeçalho real da página + faixa + duas regiões", () => {
    const source = readSource("src/app/(protected)/planos/loading.tsx")
    assert.match(source, /<PageHeader/)
    assert.match(source, /lg:grid-cols-\[minmax\(0,1fr\)_minmax\(260px,340px\)\]/)
  })

  it("estatísticas: filtros + faixas + gráfico proporcional", () => {
    const source = readSource("src/app/(protected)/estatisticas/loading.tsx")
    assert.match(source, /h-48 w-full rounded-lg sm:h-60/)
    assert.doesNotMatch(source, /className="h-64/)
  })
})
