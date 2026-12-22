import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import type { AchievementsFacts } from "@/application/achievements/achievements.action"
import { ACHIEVEMENTS_LIST } from "@/domain/achievements/achievements.types"

/**
 * Fase 2 (tela) — conquistas confiáveis: falha não é zero, em andamento sem
 * cadeado confuso, carregamento sem contagem enganosa, valor da medalha
 * legível e toque mínimo de 40px nos filtros no celular.
 * O módulo da tela importa a Server Action (que valida as variáveis públicas
 * do Supabase ao carregar): valores falsos + import dinâmico, como nos outros
 * testes de conquistas.
 */
process.env["NEXT_PUBLIC_SUPABASE_URL"] = "https://mock.supabase.co"
process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] = "mock-anon-key"

function viewSource(): string {
  return fs.readFileSync(
    path.join(process.cwd(), "src/features/conquistas/components/conquistas-view.tsx"),
    "utf-8",
  )
}

/** Fatos íntegros mínimos (contadores centrais) + extras do teste. */
function factsRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    userId: "usuario-1",
    streak: 7,
    totalMinutes: 600,
    totalQuestions: 120,
    reviews: 10,
    simulados: 2,
    sessions: 20,
    plans: 1,
    ...overrides,
  }
}

/** Fatos zerados, como uma leitura que falhou e foi engolida como zero. */
function zeroedFactsRecord(): Record<string, unknown> {
  return factsRecord({
    streak: 0,
    totalMinutes: 0,
    totalQuestions: 0,
    reviews: 0,
    simulados: 0,
    sessions: 0,
    plans: 0,
  })
}

describe("Conquistas Fase 2 — falha não é zero", () => {
  it("formato atual íntegro é sucesso", async () => {
    const { classifyAchievementsResponse } = await import("./conquistas-view")
    const outcome = classifyAchievementsResponse({ data: factsRecord(), error: null })
    assert.equal(outcome.kind, "success")
    if (outcome.kind === "success") assert.equal(outcome.facts.streak, 7)
  })

  it("erro no envelope é falha mesmo com data zerado junto", async () => {
    const { classifyAchievementsResponse, ACHIEVEMENTS_LOAD_ERROR_MESSAGE } =
      await import("./conquistas-view")
    for (const response of [
      { data: null, error: "connection reset" },
      { data: zeroedFactsRecord(), error: "falha ao ler fatos" },
      { data: factsRecord(), error: "falha parcial" },
    ]) {
      const outcome = classifyAchievementsResponse(response)
      assert.equal(outcome.kind, "failure")
      if (outcome.kind === "failure") {
        // Mensagem honesta em português; o texto cru do servidor não vaza.
        assert.equal(outcome.message, ACHIEVEMENTS_LOAD_ERROR_MESSAGE)
        assert.match(outcome.message, /não significa que você perdeu conquistas/)
      }
    }
  })

  it("campo de erro/indisponibilidade futuro também é falha, em qualquer nível", async () => {
    const { classifyAchievementsResponse } = await import("./conquistas-view")
    const responses: unknown[] = [
      { data: factsRecord({ unavailable: true }), error: null },
      { data: factsRecord({ factsUnavailable: true }), error: null },
      { data: factsRecord({ degraded: true }), error: null },
      { data: factsRecord({ partial: true }), error: null },
      { data: factsRecord({ error: "indisponível" }), error: null },
      { data: factsRecord(), error: null, unavailable: true },
      { data: factsRecord(), ok: false },
      { data: factsRecord(), status: "unavailable" },
      { data: factsRecord(), errors: ["boom"] },
    ]
    for (const response of responses) {
      assert.equal(classifyAchievementsResponse(response).kind, "failure")
    }
  })

  it("indisponibilidade só da cobertura do edital não derruba os fatos", async () => {
    const { classifyAchievementsResponse } = await import("./conquistas-view")
    const outcome = classifyAchievementsResponse({
      data: factsRecord({ editalCoverageUnavailable: true, editalTopicsTotal: 0 }),
      error: null,
    })
    assert.equal(outcome.kind, "success")
  })

  it("payload vazio ou malformado é falha, nunca conquista avaliada do zero", async () => {
    const { classifyAchievementsResponse } = await import("./conquistas-view")
    for (const response of [
      null,
      undefined,
      {},
      { data: {}, error: null },
      { data: factsRecord({ totalQuestions: Number.NaN }), error: null },
      { data: factsRecord({ streak: "7" }), error: null },
    ]) {
      assert.equal(classifyAchievementsResponse(response).kind, "failure")
    }
  })

  it("falha não marca vistas nem celebra; primeira visita com falha não grava parcial", async () => {
    const { classifyAchievementsResponse, planCelebrationForOutcome } =
      await import("./conquistas-view")
    const failure = classifyAchievementsResponse({ data: null, error: "offline" })
    // Sem plano = quem chama não grava nada no localStorage nem abre modal.
    assert.equal(planCelebrationForOutcome(failure, null, ["FIRST_ACCOUNT"]), null)
    assert.equal(
      planCelebrationForOutcome(failure, ["FIRST_ACCOUNT"], ["FIRST_ACCOUNT", "STREAK_7_DAYS"]),
      null,
    )
    // Como nada foi gravado, a visita seguinte continua sendo a primeira:
    // o que já existia é marcado em silêncio, sem celebração falsa.
    const success = classifyAchievementsResponse({ data: factsRecord(), error: null })
    const plan = planCelebrationForOutcome(success, null, ["FIRST_ACCOUNT", "STREAK_7_DAYS"])
    assert.ok(plan)
    assert.equal(plan.firstVisit, true)
    assert.deepEqual(plan.celebrateIds, [])
    assert.deepEqual(plan.nextSeenIds, ["FIRST_ACCOUNT", "STREAK_7_DAYS"])
  })

  it("celebração só de desbloqueio novo, uma vez; já celebrado não repete", async () => {
    const { classifyAchievementsResponse, planCelebrationForOutcome } =
      await import("./conquistas-view")
    const success = classifyAchievementsResponse({ data: factsRecord(), error: null })
    const first = planCelebrationForOutcome(success, ["FIRST_ACCOUNT"], [
      "FIRST_ACCOUNT",
      "STREAK_7_DAYS",
    ])
    assert.ok(first)
    assert.deepEqual(first.celebrateIds, ["STREAK_7_DAYS"])
    const again = planCelebrationForOutcome(success, first.nextSeenIds, [
      "FIRST_ACCOUNT",
      "STREAK_7_DAYS",
    ])
    assert.ok(again)
    assert.deepEqual(again.celebrateIds, [])
  })

  it("tela: erro honesto com tentar de novo e fatos bons anteriores preservados", () => {
    const src = viewSource()
    assert.ok(src.includes("classifyAchievementsResponse(await getAchievementsAction())"))
    assert.ok(src.includes("catch {"), "exceção da action vira falha, não carregando eterno")
    assert.ok(src.includes("planCelebrationForOutcome("))
    assert.ok(src.includes('role="alert"'))
    assert.ok(src.includes("Tentar novamente") && src.includes("Tentando de novo…"))
    // Sem fatos: só o cartão de erro. Com fatos: aviso + última leitura.
    assert.ok(src.includes("showErrorCard"))
    assert.ok(src.includes("hasFacts && loadError"))
    assert.ok(src.includes("Mostrando suas conquistas da última leitura."))
  })
})

describe("Conquistas Fase 2 — em andamento sem cadeado confuso", () => {
  it("três situações distintas", async () => {
    const { achievementVisualState } = await import("./conquistas-view")
    assert.equal(achievementVisualState(true, 100), "concluida")
    assert.equal(achievementVisualState(false, 1), "em_andamento")
    assert.equal(achievementVisualState(false, 99), "em_andamento")
    assert.equal(achievementVisualState(false, 0), "bloqueada")
  })

  it("cadeado e cinza só na bloqueada; em andamento em cor com selo próprio", () => {
    const src = viewSource()
    assert.ok(src.includes('visualState === "bloqueada" && "opacity-50 grayscale"'))
    assert.ok(src.includes('visualState === "em_andamento" && "opacity-90 saturate-[0.7]"'))
    assert.ok(src.includes('{visualState === "bloqueada" && ('))
    assert.ok(src.includes('<Lock aria-label="Bloqueada"'))
    assert.ok(src.includes('<TrendingUp aria-label="Em andamento"'))
    assert.ok(src.includes("Em andamento"), "rótulo no card")
    assert.ok(src.includes("border-primary/40"), "borda distinta no card em andamento")
    assert.ok(src.includes("progressPct={progressPct}"), "card passa o progresso à medalha")
  })
})

describe("Conquistas Fase 2 — carregamento honesto", () => {
  it("rótulo de filtro sem contagem até os dados chegarem", async () => {
    const { formatStatusFilterLabel } = await import("./conquistas-view")
    assert.equal(formatStatusFilterLabel("Conquistadas", null), "Conquistadas")
    assert.equal(formatStatusFilterLabel("Bloqueadas", null), "Bloqueadas")
    assert.equal(formatStatusFilterLabel("Conquistadas", 0), "Conquistadas (0)")
    assert.equal(formatStatusFilterLabel("Todas", 70), "Todas (70)")
  })

  it("skeleton espelhando o layout e filtros desabilitados sem fatos", () => {
    const src = viewSource()
    assert.ok(src.includes("ConquistasSummarySkeleton"))
    assert.ok(src.includes("ConquistasCardsSkeleton"))
    assert.ok(src.includes("isInitialLoading"))
    assert.ok(src.includes("Carregando conquistas…"))
    assert.ok(src.includes("formatStatusFilterLabel(label, hasFacts ? count : null)"))
    assert.ok(src.includes("disabled={!hasFacts}"))
    // Nada de contagem zerada embutida no rótulo durante carga/falha.
    assert.equal(src.includes("Conquistadas (${"), false)
    assert.equal(src.includes("Bloqueadas (${"), false)
    assert.equal(src.includes("Loader2"), false)
  })
})

describe("Conquistas Fase 2 — valor da medalha legível e toque no celular", () => {
  it("fonte do valor gravado maior que os antigos 8px", async () => {
    const { engravingTextClass } = await import("./conquistas-view")
    assert.equal(engravingTextClass("7d", "card"), "text-[11px]")
    // Piso de fonte do projeto (11px) também para o valor longo.
    assert.equal(engravingTextClass("100h", "card"), "text-[11px]")
    assert.equal(engravingTextClass("1000h", "card"), "text-[11px]")
    assert.equal(engravingTextClass("25 mil", "card"), "text-[11px]")
    assert.equal(viewSource().includes("text-[" + "10px]"), false)
    assert.equal(engravingTextClass("90%", "modal"), "text-base")
    assert.equal(engravingTextClass("1000h", "modal"), "text-sm")
  })

  it("medalha/emblema um pouco maiores, plaquinha de contraste, sem 8px", () => {
    const src = viewSource()
    assert.ok(src.includes("h-[92px] w-16"), "medalha do card maior")
    assert.ok(src.includes('"h-10 w-10"'), "emblema do card maior")
    assert.ok(src.includes("bg-black/30"), "contraste atrás do valor gravado")
    assert.ok(src.includes("font-extrabold"))
    assert.equal(src.includes("text-[8px]"), false)
  })

  it("filtros com toque mínimo de 40px no celular, desktop sem inflar", () => {
    const src = viewSource()
    assert.ok(
      src.includes("max-md:min-h-10 disabled:cursor-not-allowed"),
      "botões de situação com 40px no celular",
    )
    assert.ok(src.includes("py-1 text-xs"), "altura do desktop preservada")
    assert.ok(src.includes('className="max-md:min-h-10"'), "tentar de novo tocável")
  })
})

describe("Conquistas Fase 2 — integração com o contrato real do servidor", () => {
  function facts(overrides: Record<string, unknown> = {}): AchievementsFacts {
    return factsRecord(overrides) as unknown as AchievementsFacts
  }

  function def(id: string) {
    const found = ACHIEVEMENTS_LIST.find((item) => item.id === id)
    assert.ok(found, id)
    return found
  }

  it("unavailableSources/data null são falha; lista vazia e degradação são sucesso", async () => {
    const { classifyAchievementsResponse, planCelebrationForOutcome } =
      await import("./conquistas-view")
    for (const response of [
      { data: factsRecord(), error: null, unavailableSources: ["history"] },
      { data: null, error: null, unavailableSources: ["plans"] },
      { data: null, error: null },
      { data: factsRecord(), error: null, unavailableSources: "history" },
    ]) {
      const outcome = classifyAchievementsResponse(response)
      assert.equal(outcome.kind, "failure")
      // Falha do contrato real também não celebra nem marca vistas.
      assert.equal(planCelebrationForOutcome(outcome, null, ["FIRST_ACCOUNT"]), null)
    }
    assert.equal(
      classifyAchievementsResponse({ data: factsRecord(), error: null, unavailableSources: [] })
        .kind,
      "success",
    )
    // Sem a migração: fatos válidos com unlockPersistence unavailable.
    assert.equal(
      classifyAchievementsResponse({
        data: factsRecord({ unlockPersistence: "unavailable", unlockedAchievementIds: [] }),
        error: null,
        unavailableSources: [],
      }).kind,
      "success",
    )
  })

  it("campo da Fase 2 malformado é falha honesta, não sucesso parcial", async () => {
    const { classifyAchievementsResponse } = await import("./conquistas-view")
    for (const overrides of [
      { unlockedAchievementIds: "FIRST_ACCOUNT" },
      { unlockedAchievementIds: [42] },
      { longestStreak: "7" },
      { unlockPersistence: "sim" },
      { persistedUnlocks: [{ achievementId: 42, unlockedAt: "2026-12-01" }] },
    ]) {
      assert.equal(
        classifyAchievementsResponse({ data: factsRecord(overrides), error: null }).kind,
        "failure",
      )
    }
  })

  it("unlockedAchievementIds manda: persistida não volta a cinza", async () => {
    const { evaluateAchievement } = await import("./conquistas-view")
    // Acurácia caiu para 60%, mas a conquista está na lista autoritativa.
    const persisted = evaluateAchievement(
      def("ACCURACY_80"),
      facts({
        overallAccuracy: 60,
        unlockedAchievementIds: ["ACCURACY_80"],
        persistedUnlocks: [
          { achievementId: "ACCURACY_80", unlockedAt: "2026-12-01T12:00:00.000Z" },
        ],
        unlockPersistence: "persisted",
      }),
    )
    assert.equal(persisted.unlocked, true)
    assert.equal(persisted.progressPct, 100)
    assert.ok(persisted.unlockedAtText)
    assert.match(persisted.progressText, /continua desbloqueada/)
    // Sem persistência confirmada, nada de prometer permanência.
    const degraded = evaluateAchievement(
      def("ACCURACY_80"),
      facts({
        overallAccuracy: 60,
        unlockedAchievementIds: ["ACCURACY_80"],
        unlockPersistence: "unavailable",
      }),
    )
    assert.equal(degraded.unlocked, true)
    assert.equal(/continua|registrada/.test(degraded.progressText), false)
    // Fora da lista autoritativa não desbloqueia só pela derivação da tela.
    const outside = evaluateAchievement(
      def("STREAK_7_DAYS"),
      facts({ streak: 10, longestStreak: 10, unlockedAchievementIds: ["FIRST_ACCOUNT"] }),
    )
    assert.equal(outside.unlocked, false)
    assert.equal(outside.progressPct, 99)
  })

  it("authoritativeUnlockedIds filtra ao catálogo, sem duplicar", async () => {
    const { authoritativeUnlockedIds } = await import("./conquistas-view")
    assert.deepEqual(
      authoritativeUnlockedIds(
        facts({
          unlockedAchievementIds: ["STREAK_7_DAYS", "DESCONHECIDA", "FIRST_ACCOUNT", "STREAK_7_DAYS"],
        }),
      ),
      ["FIRST_ACCOUNT", "STREAK_7_DAYS"],
    )
    const src = viewSource()
    assert.ok(src.includes("authoritativeUnlockedIds(data)"), "celebração usa a lista do servidor")
  })

  it("constância pelo recorde; texto mostra a sequência atual", async () => {
    const { evaluateAchievement } = await import("./conquistas-view")
    const record = evaluateAchievement(
      def("STREAK_30_DAYS"),
      facts({ streak: 2, longestStreak: 35 }),
    )
    assert.equal(record.unlocked, true)
    assert.equal(record.currentValue, 35)
    assert.match(record.progressText, /Recorde de sequência: 35 dias/)
    const inProgress = evaluateAchievement(
      def("STREAK_90_DAYS"),
      facts({ streak: 2, longestStreak: 35 }),
    )
    assert.equal(inProgress.unlocked, false)
    assert.equal(inProgress.currentValue, 35)
    assert.match(inProgress.progressText, /sequência atual: 2 dias/)
    assert.match(inProgress.progressText, /Faltam 55 dias/)
    const master = evaluateAchievement(
      def("PLAN_MASTER_4_WEEKS"),
      facts({ streak: 2, longestStreak: 28, adherencePercentage: 95 }),
    )
    assert.equal(master.unlocked, true)
    const masterProgress = evaluateAchievement(
      def("PLAN_MASTER_4_WEEKS"),
      facts({ streak: 3, longestStreak: 15, adherencePercentage: 100 }),
    )
    assert.equal(masterProgress.currentValue, 2)
    assert.match(masterProgress.progressText, /recorde: 15 dias; sequência atual: 3 dias/)
  })

  it("cópia de permanência só com unlockPersistence persisted", async () => {
    const { unlockPermanenceNote } = await import("./conquistas-view")
    assert.match(unlockPermanenceNote({ unlockPersistence: "persisted" }) ?? "", /não voltam a bloquear/)
    assert.equal(unlockPermanenceNote({ unlockPersistence: "unavailable" }), null)
    assert.equal(unlockPermanenceNote({}), null)
    assert.equal(unlockPermanenceNote(null), null)
    assert.ok(viewSource().includes("unlockPermanenceNote(facts)"))
  })
})
