// ============================================================================
// P1 item 6 — geração automática de revisões (auditoria de 21/12/2026: fila
// vazia após sessões com erros e simulado).
//
// Contra o banco em memória com escrita (fake-review-db), que reproduz a
// unicidade (user_id, source_type, source_id) de review_items — é ela que
// impede duplicar. Datas fixas; nenhum relógio real.
// ============================================================================

import assert from "node:assert/strict"
import { beforeEach, describe, it } from "node:test"

import { FakeReviewDb } from "@/lib/testing/fake-review-db"

import {
  autoReviewDueAt,
  ensureAutoReview,
  ensureAutoReviews,
  normalizeReviewName,
} from "./auto-review"
import { resolveNames } from "./review.repository"

const USER = "user-a"
const DISCIPLINE = "disc-1"
const NOW = "2026-12-22T15:00:00.000Z"
const DUE_24H = "2026-12-23T15:00:00.000Z"
const IN_30D = "2027-01-21T15:00:00.000Z"

function fixture(extra: Record<string, Record<string, unknown>[]> = {}): FakeReviewDb {
  return new FakeReviewDb({
    disciplines: [{ id: DISCIPLINE, name: "Direito Administrativo" }],
    topics: [
      { id: "topic-1", name: "Atos administrativos", discipline_id: DISCIPLINE },
      { id: "topic-2", name: "Licitações", discipline_id: DISCIPLINE },
    ],
    subtopics: [{ id: "sub-1", name: "Revogação e anulação", topic_id: "topic-1" }],
    user_targets: [],
    user_disciplines: [{ user_id: USER, discipline_id: DISCIPLINE, target_id: null }],
    review_items: [],
    ...extra,
  })
}

function client(db: FakeReviewDb): Parameters<typeof ensureAutoReview>[0] {
  return db as unknown as Parameters<typeof ensureAutoReview>[0]
}

function existingItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "item-1",
    user_id: USER,
    discipline_id: DISCIPLINE,
    source_type: "DISCIPLINE",
    source_id: DISCIPLINE,
    review_stage: "REVIEW",
    stability_score: 10,
    difficulty: 5,
    scheduled_days: 30,
    learning_steps: 0,
    review_count: 3,
    lapses_count: 0,
    last_review_at: NOW,
    next_review_at: IN_30D,
    suspended_at: null,
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  }
}

let db: FakeReviewDb
beforeEach(() => {
  db = fixture()
})

describe("P1 item 6 — regra pura", () => {
  it("primeira revisão automática vence em 24h", () => {
    assert.equal(autoReviewDueAt(NOW), DUE_24H)
  })

  it("nome comparável ignora acento, caixa e pontuação", () => {
    assert.equal(normalizeReviewName("  Licitações! "), normalizeReviewName("licitacoes"))
  })
})

describe("P1 item 6 — sessão de estudo gera revisão", () => {
  it("tópico identificado pelo nome: item do tópico, vencendo em 24h", async () => {
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      topicName: "atos administrativos",
      wrongCount: 2,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(res.sourceType, "EDITAL_TOPIC")
    assert.equal(res.sourceId, "topic-1")
    assert.equal(res.dueAt, DUE_24H)
    const rows = db.table("review_items")
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.["user_id"], USER)
    assert.equal(rows[0]?.["next_review_at"], DUE_24H)
    assert.equal(rows[0]?.["review_stage"], "NEW")
  })

  it("subtópico identificado pelo nome: item do subtópico", async () => {
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      topicName: "Revogação e anulação",
      wrongCount: 0,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(res.sourceType, "EDITAL_SUBTOPIC")
    assert.equal(res.sourceId, "sub-1")
  })

  it("sem tópico conhecido: item da disciplina, sem inventar tópico", async () => {
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      topicName: "assunto que não está no edital",
      wrongCount: 3,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(res.sourceType, "DISCIPLINE")
    assert.equal(res.sourceId, DISCIPLINE)
  })

  it("repetir o mesmo evento não duplica nem reagenda", async () => {
    const input = {
      disciplineId: DISCIPLINE,
      wrongCount: 2,
      studied: true,
      nowIso: NOW,
    }
    const first = await ensureAutoReview(client(db), USER, input)
    const second = await ensureAutoReview(client(db), USER, input)
    assert.equal(first.status, "created")
    assert.equal(second.status, "already-scheduled")
    assert.equal(db.table("review_items").length, 1)
    assert.equal(db.table("review_items")[0]?.["next_review_at"], DUE_24H)
  })
})

describe("P1 item 6 — simulado gera revisão só onde houve erro", () => {
  it("matéria com erro cria item da disciplina em 24h", async () => {
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      wrongCount: 4,
      studied: false,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(res.dueAt, DUE_24H)
  })

  it("matéria sem erro e sem estudo não cria nada", async () => {
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      wrongCount: 0,
      studied: false,
      nowIso: NOW,
    })
    assert.equal(res.status, "skipped")
    assert.equal(db.table("review_items").length, 0)
  })

  it("erro novo antecipa item ativo distante para 24h, sem duplicar", async () => {
    db = fixture({ review_items: [existingItem()] })
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      wrongCount: 1,
      studied: false,
      nowIso: NOW,
    })
    assert.equal(res.status, "pulled-forward")
    assert.equal(res.dueAt, DUE_24H)
    const rows = db.table("review_items")
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.["next_review_at"], DUE_24H)
    // O estado de memória do FSRS não é tocado pela antecipação.
    assert.equal(rows[0]?.["review_count"], 3)
    assert.equal(rows[0]?.["stability_score"], 10)
  })

  it("estudo sem erro NÃO antecipa: o espaçamento do FSRS é respeitado", async () => {
    db = fixture({ review_items: [existingItem()] })
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      wrongCount: 0,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "already-scheduled")
    assert.equal(db.table("review_items")[0]?.["next_review_at"], IN_30D)
  })

  it("item suspenso/arquivado pelo aluno não é reativado nem antecipado", async () => {
    for (const flag of ["suspended_at", "archived_at"] as const) {
      db = fixture({ review_items: [existingItem({ [flag]: NOW })] })
      const res = await ensureAutoReview(client(db), USER, {
        disciplineId: DISCIPLINE,
        wrongCount: 5,
        studied: false,
        nowIso: NOW,
      })
      assert.equal(res.status, "skipped", flag)
      assert.equal(db.table("review_items")[0]?.["next_review_at"], IN_30D, flag)
    }
  })

  it("várias matérias do mesmo simulado: deduplica por disciplina+tópico", async () => {
    const outcomes = await ensureAutoReviews(client(db), USER, [
      { disciplineId: DISCIPLINE, topicName: "Licitações", wrongCount: 1, studied: false, nowIso: NOW },
      { disciplineId: DISCIPLINE, topicName: "Licitações", wrongCount: 1, studied: false, nowIso: NOW },
      { disciplineId: DISCIPLINE, wrongCount: 2, studied: false, nowIso: NOW },
    ])
    assert.equal(outcomes.length, 2)
    assert.equal(db.table("review_items").length, 2, "um item do tópico e um da disciplina")
  })
})

describe("P1 item 6 — escopo de usuário/concurso", () => {
  it("disciplina fora do concurso ativo não gera revisão", async () => {
    db = fixture({
      user_targets: [{ id: "target-1", user_id: USER, is_active: true }],
      user_disciplines: [{ user_id: USER, discipline_id: DISCIPLINE, target_id: "target-2" }],
    })
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      wrongCount: 2,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "skipped")
    assert.equal(db.table("review_items").length, 0)
  })

  it("disciplina do concurso ativo gera revisão", async () => {
    db = fixture({
      user_targets: [{ id: "target-1", user_id: USER, is_active: true }],
      user_disciplines: [{ user_id: USER, discipline_id: DISCIPLINE, target_id: "target-1" }],
    })
    const res = await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      wrongCount: 2,
      studied: true,
      nowIso: NOW,
    })
    assert.equal(res.status, "created")
    assert.equal(db.table("review_items")[0]?.["user_id"], USER)
  })

  it("item de disciplina exibe o nome da disciplina, não 'conteúdo removido'", async () => {
    await ensureAutoReview(client(db), USER, {
      disciplineId: DISCIPLINE,
      wrongCount: 1,
      studied: false,
      nowIso: NOW,
    })
    const row = db.table("review_items")[0] as Record<string, unknown>
    const names = await resolveNames(client(db), [
      {
        id: String(row["id"]),
        userId: USER,
        disciplineId: DISCIPLINE,
        sourceType: "DISCIPLINE",
        sourceId: DISCIPLINE,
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
    ])
    assert.equal(names.titleBySource.get(DISCIPLINE)?.title, "Direito Administrativo")
  })
})
