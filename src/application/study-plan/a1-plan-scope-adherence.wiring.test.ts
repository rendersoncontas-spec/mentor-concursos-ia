// ============================================================================
// A1 (frente planos) — wiring: o escopo e a aderência chegam às telas.
//
// 1. Estatísticas e Mentor exibem o plano DO CONCURSO ATIVO: fetchActivePlan
//    (statistics-center) lê target_id + concurso ativo e devolve estado
//    vazio honesto para plano de outro concurso; o Mentor consome esse
//    mesmo payload, então a correção vale para os dois.
// 2. Lista de Planos identifica o concurso de cada plano, não apresenta
//    plano de outro concurso como o atual e duplicar copia o target_id.
// 3. Aderência semanal sem teto, com a base escrita na tela.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const statisticsCenter = readFileSync(
  "src/application/study-analytics/statistics-center.action.ts",
  "utf8",
)
const mentorBuilder = readFileSync(
  "src/application/mentor/student-context.builder.ts",
  "utf8",
)
const listPlans = readFileSync(
  "src/application/study-plan/list-plans.action.ts",
  "utf8",
)
const planosView = readFileSync(
  "src/features/planos/components/planos-view.tsx",
  "utf8",
)

/** Recorta uma função até a chave de fechamento na coluna 0. */
function extractFunction(source: string, signature: string): string {
  const start = source.indexOf(signature)
  assert.ok(start !== -1, signature + " deve existir")
  const end = source.indexOf("\n}\n", start + signature.length)
  assert.ok(end !== -1, signature + " deve fechar na coluna 0")
  return source.slice(start, end + 2)
}

function assertOrder(body: string, first: string, second: string, label: string) {
  const firstIdx = body.indexOf(first)
  const secondIdx = body.indexOf(second)
  assert.ok(firstIdx !== -1, label + ": deve conter " + first)
  assert.ok(secondIdx !== -1, label + ": deve conter " + second)
  assert.ok(firstIdx < secondIdx, label + ": " + first + " deve vir ANTES de " + second)
}

describe("A1 — Estatísticas/Mentor: plano do concurso ativo", () => {
  it("fetchActivePlan lê target_id, confere o escopo e só então busca itens", () => {
    const body = extractFunction(statisticsCenter, "async function fetchActivePlan(")
    assert.ok(body.includes('.select("id, active, target_id")'))
    assert.ok(body.includes('.from("user_targets")'))
    assert.ok(body.includes('.eq("is_active", true)'))
    assert.ok(
      body.includes("isPlanInActiveTargetScope(planTargetId, activeTarget?.id ?? null)"),
    )
    // Plano de outro concurso: estado vazio honesto, antes de montar grade.
    assertOrder(body, "isPlanInActiveTargetScope", '.from("study_plan_items")', "escopo A1")
    // Falha ao ler o concurso ativo é erro (null externo), não plano exibido.
    assert.ok(body.includes("if (activeTargetError)"))
  })

  it("Mentor consome o mesmo payload de Estatísticas (activePlan/activePlanError)", () => {
    assert.ok(mentorBuilder.includes("stats.activePlan"))
    assert.ok(mentorBuilder.includes("stats.activePlanError"))
    assert.ok(mentorBuilder.includes('status: "NO_DATA"'))
  })
})

describe("A1 — lista de Planos honesta", () => {
  it("action identifica o concurso de cada plano pelo target_id dele", () => {
    assert.ok(listPlans.includes("resolvePlanTargetInfo(planTargetId, activeTargetId, targetNames)"))
    assert.ok(listPlans.includes('.select("id, target_exam, is_active")'))
    // Nome padrão sai do concurso do plano, não do concurso ativo.
    assert.ok(listPlans.includes('targetInfo.targetExamName ?? "Plano de Estudos"'))
    assert.ok(!listPlans.includes("const targetExamName = activeTarget"))
  })

  it("versões anteriores agrupam só dentro do mesmo concurso", () => {
    assert.ok(listPlans.includes("isSamePlanTarget(p.targetId, activeHead.targetId)"))
    // O agrupamento antigo escondia plano de outro concurso na lista.
    assert.ok(!listPlans.includes('p.name.includes("v")'))
  })

  it("duplicar copia target_id (sem órfão) e continua nascendo inativo", () => {
    const body = extractFunction(listPlans, "export async function duplicatePlanAction")
    assert.ok(body.includes('target_id: typeof original["target_id"]'))
    assert.ok(body.includes("active: false"))
    assert.ok(body.includes('status: "ARCHIVED"'))
    assert.ok(!body.includes("active: true"))
  })

  it("tela não apresenta plano de outro concurso como o plano atual", () => {
    assert.ok(planosView.includes("activePlan.belongsToActiveTarget"))
    assert.ok(planosView.includes("Plano ativo de outro concurso"))
    assert.ok(planosView.includes("Plano do concurso atual"))
    assert.ok(planosView.includes("Ativo em outro concurso"))
    assert.ok(planosView.includes("plan.targetLabel"))
    assert.ok(planosView.includes("selectedPlan.targetLabel"))
  })
})

describe("A1 — aderência semanal sem teto, com base explicada", () => {
  it("action calcula sobre a semana corrente, sem acumular nem travar", () => {
    assert.ok(listPlans.includes("computeWeeklyPlanAdherence({"))
    assert.ok(listPlans.includes('.gte("started_at", weekStartIso)'))
    assert.ok(!listPlans.includes("Math.min(100, Math.round((studiedMinutes"))
    assert.ok(!listPlans.includes("hDate >= planDate"))
  })

  it("tela escreve a base e só a barra visual satura em 100%", () => {
    assert.ok(planosView.includes("Aderência nesta semana"))
    assert.ok(planosView.includes("adherenceBasisText(activePlan)"))
    assert.ok(planosView.includes("adherenceBasisText(selectedPlan)"))
    assert.ok(planosView.includes("estudadas nesta semana de"))
    assert.ok(planosView.includes("Math.min(100, activePlan.adherencePercentage ?? 0)"))
    assert.ok(!planosView.includes("Aderência real"))
  })
})
