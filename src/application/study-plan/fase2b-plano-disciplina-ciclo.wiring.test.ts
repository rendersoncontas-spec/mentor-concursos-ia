// ============================================================================
// Fase 2B item 8 — PLANO: disciplina nova não some/desvincula em silêncio;
// caminho legado não arquiva deixando ciclo vazio (wiring).
// Antes: (a) disciplina selecionada que falhava ao cadastrar era pulada em
// silêncio e o replace desvinculava os vínculos atuais; vínculo criado em
// outra aba durante a geração era apagado pelo DELETE total da RPC.
// (b) createCycleStudyPlan logava o erro dos itens e devolvia o ciclo novo
// VAZIO como sucesso, com o plano anterior já arquivado.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const generateAction = readFileSync(
  "src/application/study-plan/generate-study-plan.action.ts",
  "utf8",
)
const service = readFileSync("src/application/study-plan/study-plan.service.ts", "utf8")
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

describe("Fase 2B item 8 — disciplina nova não some em silêncio", () => {
  it("fotografa os vínculos atuais antes de resolver o pool e passa à RPC", () => {
    assert.ok(generateAction.includes("expectedCurrentDisciplineIds"))
    assert.ok(generateAction.includes('.from("user_disciplines")'))
    const snapshotIdx = generateAction.indexOf("expectedCurrentDisciplineIds = (currentLinks")
    const persistIdx = generateAction.indexOf("persistStudyPlanDraftAtomic(")
    assert.ok(snapshotIdx !== -1 && persistIdx !== -1 && snapshotIdx < persistIdx)
    assert.ok(service.includes("expected_current_discipline_ids: opts.expectedCurrentDisciplineIds ?? null"))
  })

  it("disciplina que não resolve aborta com erro explícito, sem replace", () => {
    assert.ok(generateAction.includes("unresolvedDisciplines"))
    assert.ok(generateAction.includes("Não foi possível cadastrar/vincular:"))
    assert.ok(generateAction.includes("Nenhum plano ou vínculo foi alterado"))
    const abortIdx = generateAction.indexOf("unresolvedDisciplines.length > 0")
    const draftIdx = generateAction.indexOf("computeStudyPlanDraft(")
    assert.ok(abortIdx !== -1 && draftIdx !== -1 && abortIdx < draftIdx, "aborta antes de gerar/persistir")
  })

  it("corrida na criação relê a disciplina existente antes de desistir", () => {
    assert.ok(generateAction.includes("const { data: raced }"))
  })

  it("migration: replace só desvincula os vínculos esperados (base A0 preservada)", () => {
    assert.ok(migration.includes("expected_current_discipline_ids"))
    assert.ok(migration.includes("v_expected IS NULL"))
    assert.ok(migration.includes("jsonb_array_elements_text(v_expected)"))
    // archive-first do A0 e target_id do P0 continuam na RPC reescrita
    const archiveIdx = migration.indexOf("SET active = false, status = 'ARCHIVED'")
    const insertIdx = migration.indexOf("INSERT INTO public.study_plans (")
    assert.ok(archiveIdx !== -1 && insertIdx !== -1 && archiveIdx < insertIdx)
    assert.ok(migration.includes("user_id, target_id, version, name"))
  })
})

describe("Fase 2B item 8 — ciclo legado não arquiva deixando ciclo vazio", () => {
  it("erro nos itens compensa: neutraliza o novo, restaura o anterior, devolve null", () => {
    const cycle = extractExported(service, "export async function createCycleStudyPlan(")
    const itemsErrorIdx = cycle.indexOf("if (itemsError) {")
    assert.ok(itemsErrorIdx !== -1)
    const compensation = cycle.slice(itemsErrorIdx)
    assert.ok(compensation.includes('.from("study_plans")\n      .delete()'))
    assert.ok(compensation.includes("neutralized"))
    assert.ok(compensation.includes("previousActiveIds"))
    assert.ok(compensation.includes("return null"))
    // sucesso só depois do tratamento do erro (nunca ciclo vazio como sucesso)
    const returnPlanIdx = cycle.indexOf("return newPlan as StudyPlan")
    assert.ok(returnPlanIdx > itemsErrorIdx)
  })
})
