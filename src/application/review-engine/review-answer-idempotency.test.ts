// ============================================================================
// A0 item 2 — idempotência real da resposta de revisão (FSRS).
//
// Bug travado aqui: a memória FSRS avançava ANTES de gravar o evento; se o
// insert do evento falhasse, o retry com o mesmo clientOperationId
// agendava de novo sobre o item já avançado (resposta aplicada duas
// vezes, um evento só).
//
// Correção em duas camadas, ambas testadas:
//   1. RPC transacional apply_review_answer (migration
//      20261222_a0_review_answer_atomic.sql): memória + evento + contador
//      na mesma transação. Aqui a RPC é um duplo fiel às garantias dela
//      (duplicate/conflict/applied) e um teste de wiring trava o SQL.
//   2. Fallback enquanto a migration não é aplicada (RPC ausente,
//      PGRST202, ou cliente sem rpc): memória com CAS + evento, com
//      COMPENSAÇÃO — se o evento falhar, a memória anterior é restaurada
//      antes do erro, e o retry aplica a resposta exatamente uma vez.
//
// Datas fixas, sem Math.random(): todo instante entra por parâmetro.
// ============================================================================

import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { beforeEach, describe, it } from "node:test"

import { FakeReviewDb } from "@/lib/testing/fake-review-db"

import * as repo from "./review.repository"

process.env["NEXT_PUBLIC_SUPABASE_URL"] = "https://mock.supabase.co"
process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] = "mock-anon-key"

import type * as ReviewService from "./review.service"

type Service = typeof ReviewService
type Client = Parameters<Service["answerReviewCard"]>[0]
type Row = Record<string, unknown>

let service: Service

async function loadService(): Promise<Service> {
  service ??= await import("./review.service")
  return service
}

const USER = "user-a"
const DISCIPLINE = "disc-1"
const NOW = "2026-03-10T15:00:00.000Z"
const RETRY = "2026-03-10T16:00:00.000Z"
const LATER = "2026-03-10T17:00:00.000Z"

function fixture(): FakeReviewDb {
  return new FakeReviewDb({
    disciplines: [{ id: DISCIPLINE, name: "Direito Administrativo" }],
    user_disciplines: [
      {
        user_id: USER,
        discipline_id: DISCIPLINE,
        disciplines: { id: DISCIPLINE, name: "Direito Administrativo" },
      },
    ],
    topics: [{ id: "topic-1", name: "Atos administrativos", discipline_id: DISCIPLINE, user_id: null }],
    subtopics: [],
    review_items: [],
    review_history: [],
    review_sessions: [],
    study_history: [],
  })
}

function client(db: FakeReviewDb): Client {
  return db as unknown as Client
}

type RpcFn = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: unknown }>

function clientWithRpc(db: FakeReviewDb, rpc: RpcFn): Client {
  return { from: (table: string) => db.from(table), rpc } as unknown as Client
}

let db: FakeReviewDb

beforeEach(() => {
  db = fixture()
})

async function openSession(): Promise<{ sessionId: string; itemId: string }> {
  const { addEditalContentToReview, startReviewSession } = await loadService()
  await addEditalContentToReview(client(db), USER, "EDITAL_TOPIC", "topic-1", NOW)
  const started = await startReviewSession(client(db), USER, {}, NOW)
  return {
    sessionId: String(started.data?.sessionId),
    itemId: String(started.data?.card?.itemId),
  }
}

/**
 * Duplo fiel da RPC transacional: duplicate se a operação já existe,
 * conflict se o CAS por review_count não casa, senão aplica memória +
 * evento + contador de uma vez (como a transação faria).
 */
function atomicRpcDouble(calls: Array<{ name: string; args: Record<string, unknown> }>): RpcFn {
  return async (name, args) => {
    calls.push({ name, args })
    const history = db.rows("review_history")
    if (
      history.some(
        (row) =>
          row["user_id"] === args["p_user_id"] &&
          row["client_operation_id"] === args["p_client_operation_id"],
      )
    ) {
      return { data: "duplicate", error: null }
    }
    const item = db.rows("review_items").find((row) => row["id"] === args["p_item_id"])
    if (!item || item["review_count"] !== args["p_expected_reps"]) {
      return { data: "conflict", error: null }
    }
    Object.assign(item, args["p_memory"] as Row)
    history.push({
      ...(args["p_event"] as Row),
      id: db.nextId("review_history"),
      user_id: args["p_user_id"],
      review_item_id: args["p_item_id"],
      session_id: args["p_session_id"],
      client_operation_id: args["p_client_operation_id"],
    })
    const session = db.rows("review_sessions").find((row) => row["id"] === args["p_session_id"])
    if (session) {
      session["items_answered"] = history.filter(
        (row) => row["session_id"] === args["p_session_id"],
      ).length
    }
    return { data: "applied", error: null }
  }
}

/**
 * Cliente que dispara `duringRead` uma única vez, logo depois da primeira
 * leitura de review_items — reproduz a corrida entre duas abas/cliques.
 */
function raceOnFirstItemRead(target: FakeReviewDb, duringRead: () => Promise<void>): Client {
  let armed = true
  const wrapper = {
    from(table: string) {
      const query = target.from(table)
      if (table !== "review_items" || !armed) return query
      const originalThen = query.then.bind(query)
      query.then = ((onfulfilled: unknown, onrejected: unknown) =>
        originalThen(
          async (value: unknown) => {
            if (armed) {
              armed = false
              await duringRead()
            }
            return typeof onfulfilled === "function" ? onfulfilled(value) : value
          },
          onrejected as never,
        )) as typeof query.then
      return query
    },
  }
  return wrapper as unknown as Client
}

// ─── Fallback sem a migration (cliente sem rpc, como o FakeReviewDb) ────────

describe("A0 item 2 — fallback sem RPC: evento falhou, retry não reaplica", () => {
  it("memória gravada + evento falhou: compensa, e o retry aplica uma única vez", async () => {
    const { answerReviewCard } = await loadService()
    const { reviewScheduler } = await import("@/infrastructure/reviews/fsrs-scheduler")
    const { sessionId, itemId } = await openSession()
    const input = {
      sessionId,
      itemId,
      grade: 3 as const,
      durationSeconds: 12,
      clientOperationId: "op-evento-falhou",
    }

    // O insert do evento falha UMA vez, depois de a memória já ter sido
    // gravada — exatamente o cenário do bug.
    db.failOn({ table: "review_history", method: "insert", times: 1 })
    const first = await answerReviewCard(client(db), USER, input, NOW)

    assert.ok(first.error, "a falha do evento é reportada, não engolida")
    assert.equal(first.duplicate, false)
    assert.equal(db.table("review_history").length, 0, "nenhum evento gravado")
    const afterFailure = db.table("review_items")[0]
    assert.equal(afterFailure?.["review_count"], 0, "a compensação restaurou a memória")
    assert.equal(afterFailure?.["review_stage"], "NEW")
    assert.equal(afterFailure?.["next_review_at"], NOW, "vencimento original restaurado")
    assert.equal(afterFailure?.["last_review_at"], null)

    // Retry com o MESMO clientOperationId, uma hora depois: aplica a
    // resposta uma vez, a partir do estado original (não do avançado).
    const expected = reviewScheduler.schedule({
      memory: reviewScheduler.newMemory(NOW),
      grade: 3,
      now: RETRY,
      desiredRetention: 0.9,
    })
    const retry = await answerReviewCard(client(db), USER, input, RETRY)

    assert.equal(retry.error, null)
    assert.equal(retry.duplicate, false)
    assert.equal(db.table("review_history").length, 1, "um evento, não dois")
    const item = db.table("review_items")[0]
    assert.equal(item?.["review_count"], 1, "o FSRS avançou uma vez só")
    assert.equal(item?.["review_stage"], expected.memory.state)
    assert.equal(item?.["next_review_at"], expected.memory.dueAt)
    assert.equal(db.table("review_history")[0]?.["due_after"], expected.memory.dueAt)
    assert.equal(db.table("review_history")[0]?.["review_date"], RETRY)
    assert.equal(db.table("review_sessions")[0]?.["items_answered"], 1)

    // Terceira tentativa (mesma operação): duplicate, nada avança de novo.
    const again = await answerReviewCard(client(db), USER, input, LATER)
    assert.equal(again.duplicate, true)
    assert.equal(again.conflict, false)
    assert.equal(again.error, null)
    assert.equal(db.table("review_history").length, 1)
    assert.equal(db.table("review_items")[0]?.["review_count"], 1)
    assert.equal(db.table("review_items")[0]?.["next_review_at"], expected.memory.dueAt)
  })

  it("se nem a compensação entra, o erro manda não reenviar (resíduo sem transação)", async () => {
    const { answerReviewCard } = await loadService()
    const { sessionId, itemId } = await openSession()

    // Evento falha e a escrita de compensação (2º update em review_items:
    // o 1º é a memória avançando) também falha.
    db.failOn({ table: "review_history", method: "insert", times: 1 })
    db.failOn({ table: "review_items", method: "update", skip: 1, times: 1 })
    const res = await answerReviewCard(
      client(db),
      USER,
      { sessionId, itemId, grade: 3, durationSeconds: 12, clientOperationId: "op-sem-compensacao" },
      NOW,
    )

    assert.ok(res.error?.includes("Não reenvie"), "o erro não convida a reaplicar a resposta")
    assert.equal(db.table("review_history").length, 0)
    assert.equal(
      db.table("review_items")[0]?.["review_count"],
      1,
      "documenta o resíduo que só a RPC transacional elimina",
    )
  })

  it("duplo clique em paralelo com a mesma operação: quem perde o CAS recebe duplicate, não conflito", async () => {
    const { answerReviewCard } = await loadService()
    const { sessionId, itemId } = await openSession()
    const input = {
      sessionId,
      itemId,
      grade: 3 as const,
      durationSeconds: 12,
      clientOperationId: "op-duplo-clique",
    }

    // O "vencedor" responde inteiro depois de o perdedor ler o item e
    // antes de ele gravar — mesma operação, não outra resposta.
    const raced = raceOnFirstItemRead(db, async () => {
      await answerReviewCard(client(db), USER, input, NOW)
    })
    const loser = await answerReviewCard(raced, USER, input, NOW)

    assert.equal(loser.duplicate, true)
    assert.equal(loser.conflict, false)
    assert.equal(loser.error, null)
    assert.equal(db.table("review_history").length, 1, "um evento só")
    assert.equal(db.table("review_items")[0]?.["review_count"], 1, "um avanço só")
  })
})

// ─── Caminho principal: RPC transacional ────────────────────────────────────

describe("A0 item 2 — RPC transacional", () => {
  it("applied: memória + evento numa chamada só; retry é duplicate sem nova RPC", async () => {
    const { answerReviewCard } = await loadService()
    const { sessionId, itemId } = await openSession()
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const rpcClient = clientWithRpc(db, atomicRpcDouble(calls))
    const input = {
      sessionId,
      itemId,
      grade: 3 as const,
      durationSeconds: 12,
      clientOperationId: "op-rpc",
    }

    const first = await answerReviewCard(rpcClient, USER, input, NOW)
    assert.equal(first.error, null)
    assert.equal(first.duplicate, false)
    assert.equal(first.conflict, false)
    assert.equal(calls.length, 1, "uma chamada atômica, sem fallback por cima")
    assert.equal(calls[0]?.name, "apply_review_answer")
    assert.equal(calls[0]?.args["p_expected_reps"], 0)
    assert.equal(calls[0]?.args["p_client_operation_id"], "op-rpc")
    assert.equal((calls[0]?.args["p_memory"] as Row)["review_count"], 1)
    assert.equal((calls[0]?.args["p_event"] as Row)["grade"], 3)
    assert.equal(
      (calls[0]?.args["p_event"] as Row)["due_after"],
      db.table("review_items")[0]?.["next_review_at"],
      "o vencimento do evento é o vencimento gravado",
    )
    assert.equal(db.table("review_history").length, 1)
    assert.equal(db.table("review_items")[0]?.["review_count"], 1)
    assert.equal(db.table("review_sessions")[0]?.["items_answered"], 1)

    const retry = await answerReviewCard(rpcClient, USER, input, LATER)
    assert.equal(retry.duplicate, true)
    assert.equal(retry.error, null)
    assert.equal(calls.length, 1, "retry reconhecido antes de qualquer gravação")
    assert.equal(db.table("review_history").length, 1)
    assert.equal(db.table("review_items")[0]?.["review_count"], 1)
  })

  it("migration ainda não aplicada (PGRST202): fallback responde e o retry é duplicate", async () => {
    const { answerReviewCard } = await loadService()
    const { sessionId, itemId } = await openSession()
    let rpcCalls = 0
    const rpcClient = clientWithRpc(db, async () => {
      rpcCalls += 1
      return {
        data: null,
        error: {
          code: "PGRST202",
          message:
            "Could not find the function public.apply_review_answer in the schema cache",
        },
      }
    })
    const input = {
      sessionId,
      itemId,
      grade: 3 as const,
      durationSeconds: 12,
      clientOperationId: "op-sem-migration",
    }

    const first = await answerReviewCard(rpcClient, USER, input, NOW)
    assert.equal(first.error, null, "sem a migration o sistema não quebra")
    assert.equal(first.duplicate, false)
    assert.equal(rpcCalls, 1)
    assert.equal(db.table("review_history").length, 1)
    assert.equal(db.table("review_items")[0]?.["review_count"], 1)

    const retry = await answerReviewCard(rpcClient, USER, input, LATER)
    assert.equal(retry.duplicate, true)
    assert.equal(db.table("review_history").length, 1)
    assert.equal(db.table("review_items")[0]?.["review_count"], 1)
  })

  it("erro real da RPC não vira fallback: nada é gravado e o retry da mesma operação funciona", async () => {
    const { answerReviewCard } = await loadService()
    const { sessionId, itemId } = await openSession()
    let mode: "error" | "unavailable" = "error"
    const rpcClient = clientWithRpc(db, async () =>
      mode === "error"
        ? { data: null, error: { code: "42501", message: "permission denied" } }
        : {
            data: null,
            error: { code: "PGRST202", message: "apply_review_answer schema cache" },
          },
    )
    const input = {
      sessionId,
      itemId,
      grade: 3 as const,
      durationSeconds: 12,
      clientOperationId: "op-rpc-erro",
    }

    const first = await answerReviewCard(rpcClient, USER, input, NOW)
    assert.equal(first.error, "permission denied")
    assert.equal(db.table("review_history").length, 0, "erro da RPC não é mascarado pelo fallback")
    assert.equal(db.table("review_items")[0]?.["review_count"], 0, "memória não avançou")

    mode = "unavailable"
    const retry = await answerReviewCard(rpcClient, USER, input, RETRY)
    assert.equal(retry.error, null)
    assert.equal(db.table("review_history").length, 1)
    assert.equal(db.table("review_items")[0]?.["review_count"], 1, "aplicou uma vez só")
  })

  it("repositório mapeia applied/duplicate/conflict/unavailable/error sem lançar", async () => {
    const input: repo.ApplyReviewAnswerInput = {
      userId: USER,
      itemId: "item-1",
      sessionId: "session-1",
      expectedReps: 0,
      memory: {
        state: "LEARNING",
        stability: 1.5,
        difficulty: 5,
        scheduledDays: 1,
        learningSteps: 1,
        reps: 1,
        lapses: 0,
        lastReviewAt: NOW,
        dueAt: RETRY,
      },
      event: {
        grade: 3,
        reviewedAt: NOW,
        elapsedDays: 0,
        scheduledDays: 1,
        early: false,
        stateBefore: "NEW",
        stateAfter: "LEARNING",
        stabilityBefore: 0,
        stabilityAfter: 1.5,
        difficultyBefore: 0,
        difficultyAfter: 5,
        dueBefore: NOW,
        dueAfter: RETRY,
      },
      durationSeconds: 12,
      clientOperationId: "op-repo",
      nowIso: NOW,
    }

    const withRpc = (rpc: RpcFn) => ({ rpc }) as unknown as repo.Supabase

    assert.equal(
      (await repo.applyReviewAnswerAtomically(withRpc(async () => ({ data: "applied", error: null })), input)).status,
      "applied",
    )
    assert.equal(
      (await repo.applyReviewAnswerAtomically(withRpc(async () => ({ data: "duplicate", error: null })), input)).status,
      "duplicate",
    )
    assert.equal(
      (await repo.applyReviewAnswerAtomically(withRpc(async () => ({ data: "conflict", error: null })), input)).status,
      "conflict",
    )
    assert.equal(
      (
        await repo.applyReviewAnswerAtomically(
          withRpc(async () => ({ data: null, error: { code: "42883", message: "function does not exist" } })),
          input,
        )
      ).status,
      "unavailable",
    )
    const failed = await repo.applyReviewAnswerAtomically(
      withRpc(async () => ({ data: null, error: { code: "23514", message: "check violation" } })),
      input,
    )
    assert.equal(failed.status, "error")
    assert.equal(failed.error, "check violation")

    // Cliente sem rpc (duplo de teste / cliente antigo): unavailable.
    assert.equal(
      (await repo.applyReviewAnswerAtomically({} as unknown as repo.Supabase, input)).status,
      "unavailable",
    )

    assert.equal(repo.isReviewAnswerRpcUnavailable({ code: "PGRST202", message: "x" }), true)
    assert.equal(repo.isReviewAnswerRpcUnavailable({ code: "42501", message: "permission denied" }), false)
  })
})

// ─── Wiring: a migration é a transação que o código espera ──────────────────

describe("A0 item 2 — migration da RPC (wiring)", () => {
  function readSource(relativePath: string): string {
    return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
  }

  it("trava por operação e duplicate vêm antes do CAS; memória e evento na mesma função", () => {
    const sql = readSource("supabase/migrations/20261222_a0_review_answer_atomic.sql")
    const lock = sql.indexOf("pg_advisory_xact_lock")
    const duplicate = sql.indexOf("return 'duplicate'")
    const updateItem = sql.indexOf("update public.review_items")
    const insertEvent = sql.indexOf("insert into public.review_history")
    assert.ok(lock !== -1 && duplicate !== -1 && updateItem !== -1 && insertEvent !== -1)
    assert.ok(lock < duplicate, "a trava serializa a mesma operação antes de decidir")
    assert.ok(duplicate < updateItem, "duplicate é reconhecido antes de avançar a memória")
    assert.ok(updateItem < insertEvent, "CAS da memória antes do evento, na mesma transação")
    assert.ok(sql.includes("review_count = p_expected_reps"), "CAS por review_count")
    assert.ok(sql.includes("security invoker"), "RLS existente continua valendo")
    assert.ok(sql.includes("from public"), "EXECUTE revogado de PUBLIC")
    assert.ok(sql.includes("to authenticated"), "EXECUTE só para authenticated")
    assert.ok(!sql.toLowerCase().includes("delete from"), "nenhum dado é apagado")
  })

  it("serviço usa a RPC e mantém a compensação do fallback", () => {
    const serviceSource = readSource("src/application/review-engine/review.service.ts")
    assert.ok(serviceSource.includes("applyReviewAnswerAtomically"))
    assert.ok(serviceSource.includes('atomic.status === "unavailable"'))
    assert.ok(serviceSource.includes("rolledBack"), "fallback compensa se o evento falhar")
    const repoSource = readSource("src/application/review-engine/review.repository.ts")
    assert.ok(repoSource.includes('"PGRST202"'), "RPC ausente é detectada para o fallback")
  })
})
