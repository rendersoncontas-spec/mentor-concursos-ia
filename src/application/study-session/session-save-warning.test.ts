// ─────────────────────────────────────────────────────────────────────────────
// Fase A2 (frente sessões) — sucesso parcial como aviso no salvar sessão.
//
// Regra travada aqui, com dublês reais (nenhuma leitura de string): depois
// que o INSERT em study_history foi confirmado, falha posterior (ciclo,
// revalidação) volta como `warning` com success:true — nunca como erro,
// que faria o usuário repetir o salvamento e duplicar a sessão. E sucesso
// só com linha afetada conferida: INSERT sem linha retornada é erro honesto.
// ─────────────────────────────────────────────────────────────────────────────

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  resolveIdempotentReplay,
  saveOrReplayStudyHistory,
  type InsertResultLike,
  type LookupResult,
} from "./study-session-idempotency"

const insertedRow = { id: "hist-a2", client_operation_id: "op-a2" }

function baseParams(overrides: Partial<Parameters<typeof saveOrReplayStudyHistory>[0]> = {}) {
  let insertCalls = 0
  const params: Parameters<typeof saveOrReplayStudyHistory>[0] = {
    operationId: "op-a2",
    insert: async (): Promise<InsertResultLike> => {
      insertCalls++
      return { data: insertedRow, error: null }
    },
    lookupByOperationId: async (): Promise<LookupResult> => ({ data: null, error: null }),
    shouldRegisterCycle: true,
    registerCycle: async () => ({ success: true }),
    onRevalidate: () => {},
    ...overrides,
  }
  return { params, getInsertCalls: () => insertCalls }
}

describe("saveOrReplayStudyHistory — falha pós-escrita vira warning (Fase A2)", () => {
  it("ciclo com success:false: sucesso com warning, sem duplicar o INSERT", async () => {
    const { params, getInsertCalls } = baseParams({
      registerCycle: async () => ({ success: false, error: "rebuild falhou" }),
    })
    const result = await saveOrReplayStudyHistory(params)
    assert.equal(result.success, true)
    if (result.success) {
      assert.equal(result.historyId, "hist-a2")
      assert.match(result.warning ?? "", /Estudo salvo, mas o ciclo não foi atualizado: rebuild falhou/)
      assert.equal(result.cycleSyncError, "rebuild falhou")
    }
    assert.equal(getInsertCalls(), 1, "a sessão foi gravada uma única vez")
  })

  it("ciclo lançando exceção: sucesso com warning, nunca erro", async () => {
    const { params, getInsertCalls } = baseParams({
      registerCycle: async () => {
        throw new Error("rede caiu no rebuild")
      },
    })
    const result = await saveOrReplayStudyHistory(params)
    assert.equal(result.success, true)
    if (result.success) {
      assert.match(result.warning ?? "", /Estudo salvo, mas o ciclo não foi atualizado\./)
    }
    assert.equal(getInsertCalls(), 1)
  })

  it("revalidação lançando exceção: sucesso com warning, nunca erro", async () => {
    const { params, getInsertCalls } = baseParams({
      onRevalidate: () => {
        throw new Error("revalidatePath falhou")
      },
    })
    const result = await saveOrReplayStudyHistory(params)
    assert.equal(result.success, true)
    if (result.success) {
      assert.match(result.warning ?? "", /algumas telas podem demorar a atualizar/)
    }
    assert.equal(getInsertCalls(), 1)
  })

  it("ciclo e revalidação falhando juntos: um warning com os dois avisos", async () => {
    const { params } = baseParams({
      registerCycle: async () => {
        throw new Error("rebuild")
      },
      onRevalidate: () => {
        throw new Error("cache")
      },
    })
    const result = await saveOrReplayStudyHistory(params)
    assert.equal(result.success, true)
    if (result.success) {
      assert.match(result.warning ?? "", /ciclo não foi atualizado/)
      assert.match(result.warning ?? "", /telas podem demorar a atualizar/)
    }
  })

  it("tudo certo: warning null (nenhum aviso inventado)", async () => {
    const { params } = baseParams()
    const result = await saveOrReplayStudyHistory(params)
    assert.equal(result.success, true)
    if (result.success) assert.equal(result.warning, null)
  })

  it("INSERT sem linha retornada não é sucesso (linha afetada conferida)", async () => {
    const { params } = baseParams({
      insert: async (): Promise<InsertResultLike> => ({ data: null, error: null }),
    })
    const result = await saveOrReplayStudyHistory(params)
    assert.equal(result.success, false)
  })
})

describe("resolveIdempotentReplay — revalidação do replay vira warning (Fase A2)", () => {
  it("onReplay lançando: continua sucesso idempotente com warning", async () => {
    const result = await resolveIdempotentReplay({
      lookup: async (): Promise<LookupResult> => ({ data: insertedRow, error: null }),
      onReplay: () => {
        throw new Error("revalidatePath falhou")
      },
    })
    assert.equal(result.success, true)
    if (result.success) {
      assert.equal(result.idempotentReplay, true)
      assert.match(result.warning ?? "", /já estava salvo/)
    }
  })
})
