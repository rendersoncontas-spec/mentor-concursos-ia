// Meta do dia inteligente — testes de comportamento do motor puro e da fiação.
// Rodada de confirmação do vigia disparada em 26/12/2026.
// O site é para todos os usuários: nenhum caso aqui assume um concurso ou
// banca específica, e um teste trava explicitamente um concurso NÃO-PRF.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  buildDailyGoalSuggestion,
  deriveDailyGoalAvailableMinutes,
  parseDailyGoalAvailableMinutes,
  shouldShowDailyGoalCard,
  type DailyGoalInput,
} from "./daily-goal"

function baseInput(overrides: Partial<DailyGoalInput> = {}): DailyGoalInput {
  return {
    scopeLabel: "Enfermagem — Prefeitura Municipal",
    availableMinutes: 120,
    availableSource: "configurado",
    studiedTodayMinutes: 0,
    overdueReviews: 0,
    blocks: [
      { disciplineName: "Saúde Coletiva", remainingMinutes: 60, order: 1, source: "ciclo" },
      { disciplineName: "Farmacologia", remainingMinutes: 60, order: 2, source: "ciclo" },
      { disciplineName: "Língua Portuguesa", remainingMinutes: 45, order: 3, source: "ciclo" },
    ],
    hasPlan: true,
    scheduledTodayMinutes: 0,
    restKind: null,
    dataUnavailable: false,
    ...overrides,
  }
}

describe("meta do dia — genérica para qualquer concurso", () => {
  it("concurso não-PRF: usa só o escopo e as matérias do aluno, sem banca", () => {
    const suggestion = buildDailyGoalSuggestion(baseInput({ overdueReviews: 4 }))
    const text = JSON.stringify(suggestion)
    assert.match(text, /Enfermagem — Prefeitura Municipal/)
    assert.match(text, /Saúde Coletiva/)
    assert.doesNotMatch(text, /PRF|Cebraspe|Polícia Rodoviária/i)
    assert.equal(suggestion.status, "sugerida")
  })

  it("outro usuário, outro plano: tribunal, matérias e tempo próprios", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({
        scopeLabel: "Analista Judiciário — Tribunal de Justiça",
        availableMinutes: 90,
        blocks: [
          { disciplineName: "Direito Processual Civil", remainingMinutes: 90, order: 1, source: "plano" },
          { disciplineName: "Raciocínio Lógico", remainingMinutes: 30, order: 2, source: "plano" },
        ],
        scheduledTodayMinutes: 90,
      }),
    )
    assert.deepEqual(
      suggestion.allocations.map((item) => [item.label, item.minutes]),
      [["Direito Processual Civil", 90]],
    )
    assert.doesNotMatch(JSON.stringify(suggestion), /PRF|Cebraspe/i)
  })

  it("plano legado é rotulado como legado, nunca como concurso atual", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ scopeLabel: "Plano legado (sem vínculo com concurso)" }),
    )
    assert.match(suggestion.reason, /Plano legado \(sem vínculo com concurso\)/)
    assert.doesNotMatch(suggestion.reason, /concurso atual/)
  })
})

describe("meta do dia — revisões, tempo e já estudado", () => {
  it("revisão vencida vem primeiro e não estoura o tempo do dia", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ availableMinutes: 60, overdueReviews: 100 }),
    )
    assert.equal(suggestion.allocations[0]?.kind, "revisao")
    assert.ok(suggestion.totalSuggestedMinutes <= 60)
    // Com ciclo para seguir, revisão ocupa no máximo metade do restante.
    assert.equal(suggestion.allocations[0]?.minutes, 30)
    assert.equal(suggestion.allocations[0]?.reviewCount, 6)
    assert.equal(suggestion.allocations[1]?.label, "Saúde Coletiva")
  })

  it("sem bloco de ciclo, revisão vencida pode usar o tempo todo", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ availableMinutes: 45, overdueReviews: 20, blocks: [] }),
    )
    assert.deepEqual(
      suggestion.allocations.map((item) => [item.kind, item.minutes, item.reviewCount]),
      [["revisao", 45, 9]],
    )
  })

  it("distribui o restante pela ordem vigente e respeita o já estudado hoje", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ availableMinutes: 120, studiedTodayMinutes: 75 }),
    )
    assert.equal(suggestion.remainingMinutes, 45)
    assert.deepEqual(
      suggestion.allocations.map((item) => [item.label, item.minutes]),
      [["Saúde Coletiva", 45]],
    )
    assert.match(suggestion.reason, /75 minutos já estudados/)
  })

  it("ordem é determinística mesmo com entrada fora de ordem e matéria repetida", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({
        availableMinutes: 100,
        blocks: [
          { disciplineName: "Farmacologia", remainingMinutes: 40, order: 2, source: "ciclo" },
          { disciplineName: "Saúde Coletiva", remainingMinutes: 30, order: 1, source: "ciclo" },
          { disciplineName: "Saúde Coletiva", remainingMinutes: 30, order: 3, source: "ciclo" },
        ],
      }),
    )
    assert.deepEqual(
      suggestion.allocations.map((item) => [item.label, item.minutes]),
      [
        ["Saúde Coletiva", 60],
        ["Farmacologia", 40],
      ],
    )
  })

  it("meta cumprida não sugere bloco novo e usa plural correto", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ availableMinutes: 60, studiedTodayMinutes: 61 }),
    )
    assert.equal(suggestion.status, "cumprida")
    assert.equal(suggestion.allocations.length, 0)
    assert.match(suggestion.reason, /61 minutos/)
    const one = buildDailyGoalSuggestion(
      baseInput({ availableMinutes: 1, studiedTodayMinutes: 1 }),
    )
    assert.match(one.reason, /1 minuto hoje/)
    assert.doesNotMatch(one.reason, /1 minutos/)
  })

  it("1 revisão vencida e 1 minuto restante concordam no singular", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ availableMinutes: 31, studiedTodayMinutes: 30, overdueReviews: 1 }),
    )
    assert.equal(suggestion.allocations[0]?.label, "1 revisão vencida")
    assert.match(suggestion.reason, /Resta 1 minuto/)
  })
})

describe("meta do dia — descanso, sem plano e erro sem zero falso", () => {
  it("descanso sem bloco agendado pausa a meta sem apagar pendência", () => {
    const suggestion = buildDailyGoalSuggestion(baseInput({ restKind: "descanso" }))
    assert.equal(suggestion.status, "descanso")
    assert.equal(suggestion.allocations.length, 0)
    assert.match(suggestion.reason, /descanso/)
    assert.match(suggestion.reason, /sem apagar as pendências/)
  })

  it("plantão sem bloco agendado tem estado próprio", () => {
    const suggestion = buildDailyGoalSuggestion(baseInput({ restKind: "plantao" }))
    assert.equal(suggestion.status, "plantao")
    assert.match(suggestion.reason, /plantão/)
  })

  it("bloco agendado hoje vence o descanso (sem contradição)", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ restKind: "descanso", scheduledTodayMinutes: 60 }),
    )
    assert.equal(suggestion.status, "sugerida")
    assert.ok(suggestion.allocations.length > 0)
    assert.doesNotMatch(suggestion.reason, /dia de descanso/)
  })

  it("sem ciclo/plano vigente o cartão nem aparece na home", () => {
    assert.equal(shouldShowDailyGoalCard({ hasPlan: false }), false)
    assert.equal(
      shouldShowDailyGoalCard({ hasPlan: false, planDataUnavailable: false }),
      false,
    )
  })

  it("com ciclo/plano vigente o cartão aparece", () => {
    assert.equal(shouldShowDailyGoalCard({ hasPlan: true }), true)
  })

  it("leitura do ciclo/plano falhando não some como se não houvesse plano", () => {
    assert.equal(
      shouldShowDailyGoalCard({ hasPlan: false, planDataUnavailable: true }),
      true,
    )
  })

  it("sem plano e sem revisão, pede planejamento em vez de inventar matéria", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ hasPlan: false, blocks: [], scopeLabel: "seu concurso" }),
    )
    assert.equal(suggestion.status, "sem-plano")
    assert.equal(suggestion.allocations.length, 0)
    assert.match(suggestion.reason, /monte um planejamento/)
  })

  it("erro de leitura essencial é indisponível, nunca zero", () => {
    const suggestion = buildDailyGoalSuggestion(
      baseInput({ dataUnavailable: true, studiedTodayMinutes: null }),
    )
    assert.equal(suggestion.status, "indisponivel")
    assert.equal(suggestion.remainingMinutes, null)
    assert.equal(suggestion.studiedTodayMinutes, null)
    assert.equal(suggestion.allocations.length, 0)
  })

  it("revisão indisponível fica fora da conta com aviso, sem virar zero", () => {
    const suggestion = buildDailyGoalSuggestion(baseInput({ overdueReviews: null }))
    assert.equal(suggestion.status, "sugerida")
    assert.ok(suggestion.allocations.every((item) => item.kind === "bloco"))
    assert.match(suggestion.warnings.join(" "), /Revisões indisponíveis/)
  })

  it("explicação é uma linha e não promete aprovação", () => {
    const suggestion = buildDailyGoalSuggestion(baseInput({ overdueReviews: 2 }))
    assert.doesNotMatch(suggestion.reason, /\n/)
    assert.doesNotMatch(suggestion.reason, /aprova|garant|passar/i)
  })
})

describe("meta do dia — tempo disponível configurável", () => {
  it("configurado pelo aluno vence qualquer derivação", () => {
    assert.deepEqual(
      deriveDailyGoalAvailableMinutes({
        configuredMinutes: 75,
        weeklyStudyHours: 20,
        weeklyStudyDaysGoal: 5,
        plannedTodayMinutes: 180,
      }),
      { minutes: 75, source: "configurado" },
    )
  })

  it("sem configuração, deriva da meta semanal do próprio aluno", () => {
    assert.deepEqual(
      deriveDailyGoalAvailableMinutes({
        configuredMinutes: null,
        weeklyStudyHours: 15,
        weeklyStudyDaysGoal: 5,
        plannedTodayMinutes: 0,
      }),
      { minutes: 180, source: "meta-semanal" },
    )
  })

  it("sem meta semanal, usa o plano de hoje; sem nada, só sugere", () => {
    assert.deepEqual(
      deriveDailyGoalAvailableMinutes({
        configuredMinutes: null,
        weeklyStudyHours: null,
        weeklyStudyDaysGoal: null,
        plannedTodayMinutes: 95,
      }),
      { minutes: 90, source: "plano-hoje" },
    )
    assert.deepEqual(
      deriveDailyGoalAvailableMinutes({
        configuredMinutes: null,
        weeklyStudyHours: null,
        weeklyStudyDaysGoal: null,
        plannedTodayMinutes: 0,
      }),
      { minutes: 120, source: "sugerido" },
    )
  })

  it("valor configurado inválido é rejeitado, não arredondado em silêncio", () => {
    assert.equal(parseDailyGoalAvailableMinutes(90), 90)
    assert.equal(parseDailyGoalAvailableMinutes(0), null)
    assert.equal(parseDailyGoalAvailableMinutes(14), null)
    assert.equal(parseDailyGoalAvailableMinutes(721), null)
    assert.equal(parseDailyGoalAvailableMinutes(90.5), null)
    assert.equal(parseDailyGoalAvailableMinutes("90"), null)
    assert.equal(parseDailyGoalAvailableMinutes(null), null)
  })
})

describe("meta do dia — fiação na home (compacta, genérica, sem zero falso)", () => {
  const card = readFileSync(
    "src/features/dashboard/components/daily-goal-card.tsx",
    "utf8",
  )
  const grid = readFileSync(
    "src/features/dashboard/components/dashboard-widgets-grid.tsx",
    "utf8",
  )
  const engine = readFileSync("src/domain/dashboard/daily-goal.ts", "utf8")

  it("cartão entra no Foco de hoje e é compacto/responsivo", () => {
    assert.match(grid, /DailyGoalCard/)
    assert.match(grid, /aria-labelledby="foco-de-hoje"/)
    assert.match(card, /p-2\.5/)
    assert.match(card, /flex-wrap/)
    assert.match(card, /min-w-0/)
    assert.match(card, /max-md:min-h-10/)
    assert.doesNotMatch(card, /text-\[(?:[0-9]|10)px\]/)
  })

  it("sem ciclo/plano o cartão sai da home, sem cartão vazio de 0 min", () => {
    assert.match(card, /shouldShowDailyGoalCard/)
    assert.match(card, /return null/)
    assert.match(grid, /showDailyGoal && <DailyGoalCard/)
    assert.doesNotMatch(grid, /com ou sem\s+ciclo/)
  })

  it("nenhum texto da meta assume concurso ou banca específica", () => {
    assert.doesNotMatch(card, /PRF|Cebraspe/i)
    assert.doesNotMatch(engine, /PRF|Cebraspe/i)
  })

  it("carregando e erro não mostram zero; tempo persiste sem migração", () => {
    assert.match(card, /Carregando sua meta de hoje/)
    assert.match(card, /indisponível/i)
    assert.match(card, /saveDailyGoalAvailableMinutesAction/)
    assert.match(card, /getReviewsOverviewAction/)
  })
})
