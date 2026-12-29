import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

/**
 * Fase 2 da estética (ordem e espaçamento) — Frente C.
 *
 * Trava o que é travável por leitura de fonte nas telas da partição
 * (concursos, edital, planos, biblioteca, ranking, estatísticas e
 * assinatura):
 *  - catálogo de concursos DEPOIS da lista do usuário, em xl:grid-cols-3,
 *    cartões h-full flex flex-col com ação em mt-auto;
 *  - pódio do ranking com DOM 1-2-3 (visual 2-1-3 só via order-*);
 *  - skeletons espelhando o layout real (sem spinner solto);
 *  - tokens únicos: seção space-y-5, cartão p-4, rounded-lg (sem
 *    rounded-xl nas telas da partição);
 *  - blocos que sumiam no mobile (métricas do edital, maiores cargas
 *    dos planos) empilham em vez de desaparecer.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

const CONCURSOS = "src/features/concursos/components/concursos-manager-view.tsx"
const EDITAL = "src/features/edital/components/edital-accordion.tsx"
const PLANOS = "src/features/planos/components/planos-view.tsx"
const BIBLIOTECA = "src/features/biblioteca/components/biblioteca-view.tsx"
const RANKING = "src/features/ranking/components/ranking-view.tsx"
const RANKING_MODAL = "src/features/ranking/components/public-study-profile-modal.tsx"
// Fase 4D (qualidade): helpers/subcomponentes saíram da view para
// arquivos irmãos; onde a trava contava faixas da tela inteira, ela lê
// o conjunto (format + view + sections), sem afrouxar a contagem.
const STATS_FILES = [
  "src/features/statistics/components/statistics-center-format.ts",
  "src/features/statistics/components/statistics-center-view.tsx",
  "src/features/statistics/components/statistics-center-sections.tsx"
]
function readStats(): string {
  return STATS_FILES.map(readSource).join("\n")
}
// A raiz da página (space-y-3.5 desde 29/12/2026) mora na view;
// sections/format são irmãos.
const STATS = "src/features/statistics/components/statistics-center-view.tsx"
const SUBSCRIPTION = "src/features/subscription/components/subscription-view.tsx"

describe("concursos: catálogo depois da lista do usuário", () => {
  const source = readSource(CONCURSOS)

  it("a seção do catálogo vem depois das listas ativa e arquivada", () => {
    const catalog = source.indexOf('aria-label="Catálogo de concursos"')
    const active = source.indexOf("{/* Grid de Concursos Ativos */}")
    const archived = source.indexOf("{/* Arquivados */}")
    assert.ok(active >= 0 && archived > active, "listas ativa/arquivada não encontradas")
    assert.ok(catalog > archived, "catálogo voltou para antes da lista do usuário")
  })

  it("catálogo em xl:grid-cols-3 com cartões h-full e ação em mt-auto", () => {
    assert.match(source, /grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3/)
    assert.match(source, /flex h-full flex-col gap-3 rounded-lg border/)
    // Fase 3: modelo único atravessa a grade (xl:col-span-3) e a ação
    // ganha shrink-0 + lg:mt-0 só nesse layout em linha; com 2+ modelos
    // a ação continua ancorada no rodapé via mt-auto.
    assert.match(source, /sm:col-span-2 xl:col-span-3 lg:flex-row/)
    assert.match(source, /mt-auto w-full shrink-0 sm:w-auto sm:self-start/)
  })
})

describe("ranking: pódio, duelo, lista e skeleton", () => {
  const source = readSource(RANKING)

  it("pódio com DOM 1-2-3 e visual 2-1-3 via order-*", () => {
    // Fase 1 ranking seguro: o pódio não é mais três pedestais fixos
    // rank={1|2|3} — são slots com a posição REAL (buildPodiumSlots,
    // coberto por teste de comportamento em ranking-display.test.ts).
    // DOM segue a ordem dos slots (posições reais crescentes) e o
    // visual 2-1-3 vem de slot.visualOrder; garantia mais forte: sem
    // 1º real, nenhum campeão é inventado.
    assert.match(source, /buildPodiumSlots\(rankedStudents\.slice\(0, 3\)\)/)
    assert.match(source, /\{podiumSlots\.map\(\(slot\) => \(\s*<PodiumPedestal\s*key=\{`podium-\$\{slot\.rank\}`\}\s*slot=\{slot\}/)
    assert.doesNotMatch(source, /<PodiumPedestal\s+rank=\{\d\}/)
    assert.match(source, /function getPedestalOrderClass\(visualOrder: 1 \| 2 \| 3\): string \{\s*if \(visualOrder === 1\) return "order-1"\s*if \(visualOrder === 2\) return "order-2"\s*return "order-3"\s*\}/)
    // pedestal vago também recebe a ordem visual
    assert.match(source, /justify-end text-center \$\{getPedestalOrderClass\(slot\.visualOrder\)\}/)
  })

  it("duelo sem buraco no meio: bloco inferior ancorado com mt-auto", () => {
    assert.doesNotMatch(source, /justify-between gap-4/)
    assert.match(source, /mt-auto space-y-2\.5 border-t/)
    assert.match(source, /<div className="mt-auto">\s*\{renderBelowDefenseBanner/)
  })

  it("lista sem card-dentro-de-card: linhas divididas, não cartões", () => {
    assert.match(source, /className="divide-y divide-border animate-fade-in"/)
    assert.doesNotMatch(source, /px-4 py-3 rounded-lg border transition-all/)
  })

  it("skeleton espelha o layout real e usa o mesmo respiro da página", () => {
    const skeleton = source.slice(source.indexOf("function RankingSkeleton"))
    // Fase 3: respiro inferior duplicado (pb-8) removido da página e do
    // skeleton — o respiro final é só o do <main>.
    // 29/12/2026 (auditoria visual): a raiz do ranking apertou para
    // space-y-3.5 e o skeleton acompanha o mesmo respiro.
    assert.match(skeleton, /className="space-y-3\.5" aria-busy/)
    assert.doesNotMatch(skeleton, /space-y-3\.5 pb-8/)
    assert.match(skeleton, /lg:grid-cols-12/)
    assert.doesNotMatch(skeleton, /pb-16/)
  })
})

describe("skeletons espelhando o layout real (sem spinner solto)", () => {
  it("planos: skeleton do plano atual + lista, sem Loader2 de página", () => {
    const source = readSource(PLANOS)
    assert.match(source, /import \{ Skeleton \} from "@\/components\/ui\/skeleton"/)
    assert.match(source, /aria-busy="true" role="status"/)
    assert.doesNotMatch(source, /Carregando seus planos…<\/p>/)
  })

  it("estatísticas: skeleton com faixas MetricStrip, sem spinner p-20", () => {
    const source = readStats()
    assert.match(source, /import \{ Metric, MetricStrip \} from "@\/components\/ui\/metric"/)
    assert.doesNotMatch(source, /p-20/)
    // 6 faixas reais + 2 do skeleton
    assert.ok((source.match(/<MetricStrip[\s>]/g) ?? []).length >= 8)
    assert.doesNotMatch(source, /\bsub=/)
  })

  it("assinatura: skeleton do cartão do plano + histórico", () => {
    const source = readSource(SUBSCRIPTION)
    assert.match(source, /import \{ Skeleton \} from "@\/components\/ui\/skeleton"/)
    assert.doesNotMatch(source, /py-24/)
  })
})

describe("tokens únicos e empilhamento no mobile", () => {
  it("nenhuma tela da partição usa rounded-xl", () => {
    for (const file of [CONCURSOS, EDITAL, PLANOS, BIBLIOTECA, RANKING, RANKING_MODAL, ...STATS_FILES, SUBSCRIPTION]) {
      assert.doesNotMatch(readSource(file), /rounded-xl/, `${file} voltou a usar rounded-xl`)
    }
  })

  it("raiz das páginas no token da tela, sem respiro inferior duplicado", () => {
    // Fase 3 (regra do Renderson: diminuir espaços vazios): o pb-8 da raiz
    // duplicava o respiro do <main> e saiu; a trava garante o token da
    // raiz SEM pb-8, para o vazio não voltar. A2: a Biblioteca (tela
    // densa de lista) apertou a raiz para space-y-4 de propósito.
    // 29/12/2026 (auditoria visual): ranking e estatísticas apertaram a
    // raiz para space-y-3.5 (estatísticas com print:space-y-3); as
    // demais seguem space-y-5.
    for (const file of [CONCURSOS, PLANOS, RANKING, STATS, EDITAL, BIBLIOTECA, SUBSCRIPTION]) {
      const source = readSource(file)
      const rootToken =
        file === BIBLIOTECA
          ? /className="space-y-4"/
          : file === RANKING
            ? /className="space-y-3\.5"/
            : file === STATS
              ? /className="space-y-3\.5 print:space-y-3"/
              : /space-y-5/
      assert.match(source, rootToken, `${file} sem o token esperado na raiz`)
      assert.doesNotMatch(source, /space-y-(?:3\.5|[45]) pb-8/, `${file} voltou com respiro duplicado pb-8`)
    }
  })

  it("métricas do edital empilham no mobile em vez de sumir", () => {
    const source = readSource(EDITAL)
    assert.doesNotMatch(source, /hidden md:flex items-center gap-3 tabular-nums/)
    assert.match(source, /order-3 flex w-full flex-wrap/)
    // Fase 1 preservada: progresso inicial do servidor e tabela rolável
    assert.match(source, /initialCompletedTopics/)
    assert.match(source, /min-w-\[720px\]/)
  })

  it("maiores cargas dos planos empilham no mobile em vez de sumir", () => {
    const source = readSource(PLANOS)
    assert.doesNotMatch(source, /hidden min-w-0 space-y-3/)
    assert.match(source, /border-t border-border p-4 lg:border-l lg:border-t-0/)
  })
})
