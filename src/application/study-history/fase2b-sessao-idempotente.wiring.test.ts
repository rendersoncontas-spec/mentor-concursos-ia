// ============================================================================
// Fase 2B item 3 — FINALIZAR SESSÃO IDEMPOTENTE + CANCELAR NÃO APAGA
// FINALIZADA (wiring: inspeção de fonte).
// Antes: retry de finalização recalculava a duração de started_at até o
// retry (inflava duration_minutes e sobrescrevia o feedback); cancelar
// fazia DELETE sem guarda e apagava até sessão já finalizada.
// Correção: CAS de estado finished_at IS NULL nos dois caminhos; retry
// devolve a linha já finalizada como está.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const service = readFileSync("src/application/study-history/study-history.service.ts", "utf8")
const actions = readFileSync("src/application/study-history/study-history.actions.ts", "utf8")

function extractExported(source: string, signature: string): string {
  const start = source.indexOf(signature)
  assert.ok(start !== -1, signature + " deve existir")
  const next = source.indexOf("export async function", start + signature.length)
  return source.slice(start, next === -1 ? source.length : next)
}

describe("Fase 2B item 3 — finalizar idempotente, cancelar só sessão aberta", () => {
  it("retry de finalização devolve a sessão como está, sem recalcular duração", () => {
    const finish = extractExported(service, "export async function finishStudySession(")
    const guardIdx = finish.indexOf("if (session.finished_at) return session")
    const durationIdx = finish.indexOf("const durationMinutes")
    assert.ok(guardIdx !== -1, "guarda de já-finalizada deve existir")
    assert.ok(durationIdx !== -1 && guardIdx < durationIdx, "guarda antes do cálculo de duração")
  })

  it("UPDATE de finalização é CAS: só grava quem ainda está aberto", () => {
    const finish = extractExported(service, "export async function finishStudySession(")
    assert.ok(finish.includes('.is("finished_at", null)'))
    assert.ok(finish.includes(".maybeSingle()"))
    // perdeu a corrida = devolve a linha finalizada pela outra chamada
    assert.ok(finish.includes("if (current?.finished_at) return current"))
    // duração nunca negativa (started_at no futuro)
    assert.ok(finish.includes("Math.max("))
  })

  it("cancelar só apaga sessão aberta (finished_at IS NULL no DELETE)", () => {
    const cancel = extractExported(actions, "export async function cancelStudySessionAction(")
    const deleteIdx = cancel.indexOf(".delete()")
    const guardIdx = cancel.indexOf('.is("finished_at", null)')
    assert.ok(deleteIdx !== -1 && guardIdx !== -1)
    assert.ok(deleteIdx < guardIdx, "guarda dentro do próprio DELETE (sem corrida leitura->apagar)")
  })

  it("cancelar sessão já finalizada é erro honesto, não sucesso nem sumiço", () => {
    const cancel = extractExported(actions, "export async function cancelStudySessionAction(")
    assert.ok(cancel.includes("já foi finalizada e não pode ser cancelada"))
    assert.ok(cancel.includes("deleted: false"))
    // inexistente/de outro usuário continua distinguido (Fase A2)
    assert.ok(cancel.includes("Sessão não encontrada ou você não tem permissão para cancelá-la."))
  })
})
