// ============================================================================
// Fase 2B item 2 — CONCURSO ATIVO ÚNICO ATÔMICO (wiring: inspeção de fonte).
// Criar/ativar desativava todos e ativava o alvo em chamadas separadas:
// janela com zero ativos e risco de dois ativos em ativações simultâneas.
// Correção: RPC activate_user_target_atomic (trava linhas, CAS da meta do
// A2 dentro da transação, troca o ativo de uma vez) + índice parcial
// uq_user_targets_single_active. Sem a migration, caminho legado preserva
// o comportamento anterior (com restauração do ativo anterior em falha).
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const action = readFileSync("src/application/concursos/concurso.action.ts", "utf8")
const migration = readFileSync(
  "supabase/migrations/20261225_fase2b_concurso_sessao_plano.sql",
  "utf8",
)

function extractExported(source: string, signature: string): string {
  const start = source.indexOf(signature)
  assert.ok(start !== -1, signature + " deve existir")
  const next = source.indexOf("export async function", start + signature.length)
  return source.slice(start, next === -1 ? source.length : next)
}

describe("Fase 2B item 2 — criar/ativar concurso sem zero nem dois ativos", () => {
  it("helper chama a RPC atômica e só cai no legado se ela não existir", () => {
    assert.ok(action.includes('supabase.rpc("activate_user_target_atomic"'))
    assert.ok(action.includes("isMissingActivateRpc"))
    assert.ok(action.includes('"PGRST202"'))
    // conflito de meta na RPC = rows 0 (nada desativado), loop do A2 reaplica
    assert.ok(action.includes("result?.activated ? 1 : 0"))
  })

  it("criar insere INATIVO e troca o ativo pela RPC (sem desativar antes)", () => {
    const create = extractExported(action, "export async function createConcursoAction(")
    assert.ok(create.includes("is_active: false"))
    assert.ok(create.includes("activateConcursoAtomic(supabase, {"))
    assert.ok(create.includes("checkMeta: false"))
    // o bloco antigo desativar->ativar não vive mais no criar
    assert.ok(!create.includes('.update({ is_active: false })'))
    // falha de ativação restaura o anterior e avisa (novo fica cadastrado)
    assert.ok(create.includes("previousActive?.id"))
    assert.ok(create.includes("O concurso anterior continua ativo."))
  })

  it("ativar usa a RPC com CAS da meta, sem desativar os demais antes", () => {
    const setActive = extractExported(action, "export async function setActiveConcursoAction(")
    assert.ok(setActive.includes("activateConcursoAtomic(supabase, {"))
    assert.ok(setActive.includes("checkMeta: true"))
    assert.ok(!setActive.includes('.update({ is_active: false })'))
    // corrompido continua bloqueando antes de qualquer escrita (A2)
    assert.ok(setActive.includes("isMainStudySourceCorrupted(existing.main_study_source)"))
  })

  it("migration: RPC trava linhas, confere CAS antes de desativar e troca numa transação", () => {
    const rpcStart = migration.indexOf("CREATE OR REPLACE FUNCTION public.activate_user_target_atomic(")
    assert.ok(rpcStart !== -1)
    const rpc = migration.slice(rpcStart, migration.indexOf("REVOKE ALL ON FUNCTION public.activate_user_target_atomic"))
    assert.ok(rpc.includes("FOR UPDATE"))
    assert.ok(rpc.includes("auth.uid()"))
    const casIdx = rpc.indexOf("IS DISTINCT FROM p_expected_main_study_source")
    const deactivateIdx = rpc.indexOf("SET is_active = false")
    const activateIdx = rpc.indexOf("SET is_active = true")
    assert.ok(casIdx !== -1 && deactivateIdx !== -1 && activateIdx !== -1)
    assert.ok(casIdx < deactivateIdx, "CAS antes de desativar qualquer um")
    assert.ok(deactivateIdx < activateIdx, "desativa os demais antes de ativar o alvo (índice único)")
    assert.ok(rpc.includes("'conflict', true"))
  })

  it("migration: índice único parcial de 1 ativo por usuário, por último e idempotente", () => {
    assert.ok(migration.includes("CREATE UNIQUE INDEX IF NOT EXISTS uq_user_targets_single_active"))
    assert.ok(migration.includes("WHERE is_active IS TRUE"))
    assert.ok(
      migration.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS uq_user_targets_single_active") >
        migration.indexOf("activate_user_target_atomic(UUID, BOOLEAN, TEXT, TEXT)"),
      "índice depois das RPCs: se ele falhar por duplicado, a RPC já existe",
    )
    assert.ok(migration.includes("HAVING count(*) > 1"), "pré-check de duplicados documentado")
  })
})
