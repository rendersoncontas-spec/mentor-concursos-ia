import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { FakeReviewDb } from "@/lib/testing/fake-review-db"

process.env["NEXT_PUBLIC_SUPABASE_URL"] = "https://mock.supabase.co"
process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] = "mock-anon-key"

import type * as ReviewService from "./review.service"
import { findStudyHistoryByReviewSession } from "./review.repository"

// Fase 2A item 9 — recuperação de sessão de revisão sem duplicar estudo.
//
// Antes: check-then-insert. Duas recuperações simultâneas (ou a recuperação
// concorrendo com o vencedor do finalize) liam "estudo ausente" e inseriam
// duas linhas em study_history. E erro de leitura na conferência era tratado
// como ausência — outra porta para duplicar.
//
// Agora: a gravação carrega client_operation_id = session.id (índice único
// parcial de study_history) e metadata.review_session_id ganha índice único
// próprio (migration 20261225_fase2a); 23505 confirma o registro existente
// sem duplicar e sem reinscrever no ciclo. A conferência distingue
// found/absent/error, e erro nunca vira inserção.
//
// Limite conhecido (o mesmo da I.5): o caminho que INSERE e inscreve no
// ciclo chama registerStudyToCycle/revalidatePath, que exigem contexto do
// Next — a corrida de inserção em si é garantida pelo índice único do banco
// e travada por wiring abaixo; aqui exercitamos de verdade a recuperação
// com estudo já registrado (inclusive pela trava client_operation_id), a
// recuperação concorrente sobre ele e o erro de leitura sem inserção.

type Service = typeof ReviewService

let service: Service
async function loadService(): Promise<Service> {
  service ??= await import("./review.service")
  return service
}

const USER = "aluno-1"
const SESSION = "55555555-5555-4555-8555-555555555555"
const DISCIPLINE = "disc-1"
const NOW = "2026-03-10T15:00:00.000Z"
const LATER = "2026-03-10T15:30:00.000Z"

function fixture(studyHistory: Record<string, unknown>[] = []): FakeReviewDb {
  return new FakeReviewDb(
    {
      disciplines: [{ id: DISCIPLINE, name: "Direito Administrativo" }],
      review_items: [{ id: "item-1", user_id: USER, discipline_id: DISCIPLINE }],
      review_history: [
        { id: "hist-1", user_id: USER, session_id: SESSION, review_item_id: "item-1", grade: 3 },
      ],
      review_sessions: [
        {
          id: SESSION,
          user_id: USER,
          status: "COMPLETED",
          started_at: NOW,
          finished_at: LATER,
          items_answered: 1,
        },
      ],
      study_history: studyHistory,
    },
    [
      // Índices únicos reais que a Fase 2A usa como trava.
      {
        table: "study_history",
        columns: ["client_operation_id"],
        where: (row) => row["client_operation_id"] !== null && row["client_operation_id"] !== undefined,
      },
      {
        table: "review_sessions",
        columns: ["user_id"],
        where: (row) => row["status"] === "ACTIVE",
      },
    ],
  )
}

function client(db: FakeReviewDb): Parameters<Service["finalizeSession"]>[0] {
  return db as unknown as Parameters<Service["finalizeSession"]>[0]
}

const existingStudy = {
  id: "study-1",
  user_id: USER,
  discipline_id: DISCIPLINE,
  study_source: "REVIEW",
  study_type: "REVISAO",
  client_operation_id: SESSION,
  metadata: { review_session_id: SESSION, reviews_completed: 1 },
}

describe("Fase 2A item 9 — recuperação não duplica o estudo", () => {
  it("estudo já registrado pela trava (client_operation_id): confirma sem inserir", async () => {
    const { finalizeSession } = await loadService()
    const db = fixture([{ ...existingStudy, metadata: { reviews_completed: 1 } }])
    const res = await finalizeSession(client(db), USER, SESSION, LATER)
    assert.equal(res.completed, true)
    assert.equal(res.error ?? null, null)
    assert.equal(db.table("study_history").length, 1)
    assert.equal(db.requests.filter((r) => r.table === "study_history" && r.method === "insert").length, 0)
  })

  it("duas recuperações concorrentes sobre estudo registrado: uma linha só", async () => {
    const { finalizeSession } = await loadService()
    const db = fixture([existingStudy])
    const [a, b] = await Promise.all([
      finalizeSession(client(db), USER, SESSION, LATER),
      finalizeSession(client(db), USER, SESSION, LATER),
    ])
    assert.equal(a.completed, true)
    assert.equal(b.completed, true)
    assert.equal(db.table("study_history").length, 1)
  })

  it("erro ao conferir o estudo NÃO presume ausência nem insere", async () => {
    const { finalizeSession } = await loadService()
    const db = fixture([])
    // As duas leituras da conferência (metadata + client_operation_id) falham.
    db.failOn({ table: "study_history", method: "select", times: 2 })
    const res = await finalizeSession(client(db), USER, SESSION, LATER)
    assert.equal(res.completed, false)
    assert.match(res.error ?? "", /verificar o estudo/)
    assert.equal(db.table("study_history").length, 0, "nada inserido sobre presunção")
  })

  it("findStudyHistoryByReviewSession distingue found/absent/error", async () => {
    const found = await findStudyHistoryByReviewSession(
      client(fixture([existingStudy])) as never,
      USER,
      SESSION,
    )
    assert.deepEqual(found, { status: "found", id: "study-1" })

    const absent = await findStudyHistoryByReviewSession(
      client(fixture([])) as never,
      USER,
      SESSION,
    )
    assert.deepEqual(absent, { status: "absent" })

    const db = fixture([])
    db.failOn({ table: "study_history", method: "select", times: 2 })
    const error = await findStudyHistoryByReviewSession(client(db) as never, USER, SESSION)
    assert.deepEqual(error, { status: "error" })
  })
})

describe("Fase 2A item 9 — wiring da trava única", () => {
  const serviceSrc = readFileSync("src/application/review-engine/review.service.ts", "utf-8")
  const sql = readFileSync("supabase/migrations/20261225_fase2a_simulados_revisao.sql", "utf-8")

  it("a gravação carrega client_operation_id = session.id e trata 23505 confirmando o registro", () => {
    assert.ok(serviceSrc.includes("client_operation_id:"))
    assert.ok(serviceSrc.includes("session.id"))
    assert.ok(serviceSrc.includes('"23505"'))
    assert.ok(serviceSrc.includes("inserted: false"))
  })

  it("quem não inseriu não reinscreve no ciclo", () => {
    assert.ok((serviceSrc.match(/if \(!inserted\.inserted\)/g) ?? []).length >= 2)
  })

  it("a migration cria a trava única por sessão de revisão, guardada contra duplicatas", () => {
    assert.ok(sql.includes("uq_study_history_review_session"))
    assert.ok(sql.includes("metadata ? 'review_session_id'"))
    assert.ok(sql.includes("study_history_client_operation_id_idx"))
  })
})
