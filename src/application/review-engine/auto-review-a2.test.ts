// ============================================================================
// A2 frente Revisões — revisão automática em todos os caminhos + tela.
//
// Auditoria ao vivo: lançamento manual pelo calendário não gerava revisão e
// sessão pelo plano com tópico livre/do aluno também não. Causas: (1) os
// caminhos saveManualStudyTimeAction/finishStudySessionAction nunca chamavam
// a geração; (2) o casamento de tópico só olhava o catálogo global e o
// escopo só olhava user_disciplines — disciplina/tópico do customEdital do
// concurso ativo ficava de fora; (3) sessão curta (0 min arredondado) era
// tratada como "não estudou".
//
// Comportamento executado contra o banco em memória (fake-review-db);
// ligações em Server Actions/componentes são wiring (leitura do fonte),
// mesmo padrão de review-auto-generation.wiring.test.ts.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

import { FakeReviewDb } from "@/lib/testing/fake-review-db"

import { ensureAutoReview } from "./auto-review"
import { resolveNames } from "./review.repository"

process.env["NEXT_PUBLIC_SUPABASE_URL"] = "https://mock.supabase.co"
process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] = "mock-anon-key"

import type * as ReviewService from "./review.service"

type Service = typeof ReviewService
let service: Service
async function loadService(): Promise<Service> {
  service ??= await import("./review.service")
  return service
}

const USER = "user-a"
const DISCIPLINE = "disc-1"
const NOW = "2026-12-22T15:00:00.000Z"
const DUE_24H = "2026-12-23T15:00:00.000Z"

function read(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), "utf-8")
}

function fixture(extra: Record<string, Record<string, unknown>[]> = {}): FakeReviewDb {
  return new FakeReviewDb({
    disciplines: [{ id: DISCIPLINE, name: "Direito Administrativo" }],
    topics: [{ id: "topic-1", name: "Atos administrativos", discipline_id: DISCIPLINE }],
    subtopics: [],
    user_targets: [
      {
        id: "target-1",
        user_id: USER,
        is_active: true,
        main_study_source: {
          customEdital: {
            [DISCIPLINE]: [
              { id: "custom-1", title: "Tópico do aluno", number: 1 },
              // Mesmo id/nome do catálogo global: não pode duplicar na lista.
              { id: "topic-1", title: "Atos administrativos", number: 2 },
            ],
          },
        },
      },
    ],
    user_disciplines: [
      {
        user_id: USER,
        discipline_id: DISCIPLINE,
        target_id: "target-1",
        disciplines: { id: DISCIPLINE, name: "Direito Administrativo" },
      },
    ],
    review_items: [],
    ...extra,
  })
}

function client(db: FakeReviewDb): Parameters<typeof ensureAutoReview>[0] {
  return db as unknown as Parameters<typeof ensureAutoReview>[0]
}

describe("A2 — tópico do aluno e tópico livre geram revisão", () => {
  it("sessão pelo plano com tópico do customEdital: item CUSTOM_TOPIC em 24h, sem duplicar", async () => {
    const db = fixture()
    const input = {
      disciplineId: DISCIPLINE,
      topicName: "tópico do aluno",
      wrongCount: 0,
      studied: true,
      nowIso: NOW,
    }
    const first = await ensureAutoReview(client(db), USER, input)
    const second = await ensureAutoReview(client(db), USER, input)
    assert.equal(first.status, "created")
    assert.equal(first.sourceType, "CUSTOM_TOPIC")
    assert.equal(first.sourceId, "custom-1")
    assert.equal(first.dueAt, DUE_24H)
    assert.equal(second.status, "already-scheduled")
    assert.equal(db.table("review_items").length, 1)
  })

  it("tópico livre (fora do customEdital e do catálogo): item da disciplina, nunca some", async () => {
    const db = fixture()
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      topicName: "assunto digitado na hora",
      wrongCount: 0,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(res.sourceType, "DISCIPLINE")
    assert.equal(res.sourceId, DISCIPLINE)
    assert.equal(res.dueAt, DUE_24H)
  })

  it("disciplina do customEdital entra no escopo mesmo com user_disciplines legada", async () => {
    const db = fixture({
      user_disciplines: [{ user_id: USER, discipline_id: DISCIPLINE, target_id: null }],
    })
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      topicName: "Tópico do aluno",
      wrongCount: 0,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(res.sourceType, "CUSTOM_TOPIC")
  })

  it("se o item CUSTOM_TOPIC não gravar (migration pendente), cai para a disciplina", async () => {
    const db = fixture()
    db.failOn({ table: "review_items", method: "insert", times: 1 })
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      topicName: "Tópico do aluno",
      wrongCount: 0,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(res.sourceType, "DISCIPLINE")
    assert.equal(db.table("review_items").length, 1)
  })

  it("item CUSTOM_TOPIC exibe o título do customEdital, não 'conteúdo removido'", async () => {
    const db = fixture()
    await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      topicName: "Tópico do aluno",
      wrongCount: 0,
      studied: true,
      nowIso: NOW,
    })
    const row = db.table("review_items")[0] as Record<string, unknown>
    const names = await resolveNames(
      client(db),
      [
        {
          id: String(row["id"]),
          userId: USER,
          disciplineId: DISCIPLINE,
          sourceType: "CUSTOM_TOPIC",
          sourceId: "custom-1",
          memory: {
            state: "NEW",
            stability: 0,
            difficulty: 0,
            scheduledDays: 1,
            learningSteps: 0,
            reps: 0,
            lapses: 0,
            lastReviewAt: null,
            dueAt: DUE_24H,
          },
          suspendedAt: null,
          archivedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      USER,
    )
    assert.equal(names.titleBySource.get("custom-1")?.title, "Tópico do aluno")
  })
})

describe("A2 — 'Adicionar tópico' lista os tópicos do aluno", () => {
  it("catálogo mescla customEdital (sem duplicar o global) e marca a origem", async () => {
    const db = fixture()
    const { getReviewCatalog } = await loadService()
    const catalog = await getReviewCatalog(client(db), USER, DISCIPLINE)
    assert.equal(catalog.loadError, false)
    const names = catalog.topics.map((t) => [t.id, t.name, t.origin])
    assert.deepEqual(names, [
      ["custom-1", "Tópico do aluno", "custom"],
      ["topic-1", "Atos administrativos", "catalog"],
    ])
  })

  it("adicionar tópico do aluno cria o item e a lista passa a mostrar 'na revisão'", async () => {
    const db = fixture()
    const { addEditalContentToReview, getReviewCatalog } = await loadService()
    const added = await addEditalContentToReview(client(db), USER, "CUSTOM_TOPIC", "custom-1", NOW)
    assert.equal(added.error, null)
    assert.equal(added.alreadyExisted, false)
    assert.equal(added.item?.title, "Tópico do aluno")
    assert.equal(added.item?.sourceType, "CUSTOM_TOPIC")

    const again = await addEditalContentToReview(client(db), USER, "CUSTOM_TOPIC", "custom-1", NOW)
    assert.equal(again.alreadyExisted, true)
    assert.equal(db.table("review_items").length, 1)

    const catalog = await getReviewCatalog(client(db), USER, DISCIPLINE)
    assert.equal(catalog.topics.find((t) => t.id === "custom-1")?.inReview, true)
  })

  it("tópico do aluno de outro usuário não é adicionável", async () => {
    const db = fixture()
    const { addEditalContentToReview } = await loadService()
    const added = await addEditalContentToReview(client(db), "user-b", "CUSTOM_TOPIC", "custom-1", NOW)
    assert.equal(added.item, null)
    assert.match(added.error ?? "", /não encontrado/)
    assert.equal(db.table("review_items").length, 0)
  })
})

describe("A2 — todos os caminhos de salvar sessão geram pela mesma regra", () => {
  it("lançamento manual pelo calendário e finalizar sessão chamam a geração", () => {
    const src = read("src/application/study-history/study-history.actions.ts")
    const calls = src.match(/ensureAutoReview\(/g) ?? []
    assert.ok(calls.length >= 2, "manual do calendário + finishStudySessionAction")
    assert.match(src, /lançamento manual pelo calendário gera/)
    assert.match(src, /finalizar sessão iniciada/)
  })

  it("cronômetro/Pomodoro/plano/ciclo: sessão salva é estudo mesmo com 0 min", () => {
    const action = read("src/application/study-session/study-session.action.ts")
    assert.match(action, /ensureAutoReview\(/)
    assert.match(action, /studied: true/)
    assert.doesNotMatch(action, /studied: activeMinutesFinal > 0/)
    const orchestrator = read("src/application/study-session/session-orchestrator.ts")
    assert.match(orchestrator, /ensureAutoReview\(/)
    assert.match(orchestrator, /studied: true/)
  })

  it("simulado continua gerando só onde houve erro (P1 preservada)", () => {
    const manual = read("src/application/simulados/simulado-records.actions.ts")
    assert.match(manual, /ensureAutoReviews\(/)
    assert.match(manual, /Number\(s\.wrongCount\) > 0/)
    const internal = read("src/application/simulados/simulados.actions.ts")
    assert.match(internal, /ensureAutoReviews\(/)
  })
})

describe("A2 — tela de Revisões", () => {
  it("item futuro: botão desabilitado com o vencimento, sem modal vazio", () => {
    const src = read("src/features/reviews/components/reviews-view.tsx")
    assert.doesNotMatch(src, />\s*Revisar agora\s*</)
    assert.match(src, /Vence \{dueLabel\(item\.dueAt\)\}/)
    const upcoming = src.slice(src.indexOf("Próximas revisões"))
    assert.match(upcoming, /disabled/)
    assert.doesNotMatch(upcoming, /setSessionOpen\(true\)/)
  })

  it("modal de adicionar conhece tópico do aluno", () => {
    const src = read("src/features/reviews/components/add-to-review-modal.tsx")
    assert.match(src, /CUSTOM_TOPIC/)
    assert.match(src, /do seu edital/)
  })

  it("migração do CUSTOM_TOPIC existe, é idempotente e não apaga nada", () => {
    const sql = read("supabase/migrations/20261222_a2_review_custom_topic_source.sql")
    assert.match(sql, /drop constraint if exists review_items_source_type_check/)
    assert.match(sql, /'EDITAL_TOPIC', 'EDITAL_SUBTOPIC', 'DISCIPLINE', 'CUSTOM_TOPIC'/)
    assert.match(sql, /alter column source_id type text/)
    assert.doesNotMatch(sql, /\bdelete\b/i)
  })
})
