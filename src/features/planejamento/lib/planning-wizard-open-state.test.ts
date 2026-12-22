// A2 frente 7 — formulários de plano que reabrem limpos.
// "Criar plano" nunca nasce com meta/dias/horários/disciplinas do plano
// atual; "Replanejar" reaproveita do vigente com aviso explícito; reabrir
// reconstrói o estado (rascunho abandonado não volta).

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  CREATE_PLAN_DEFAULTS,
  buildPlanningWizardOpenState,
} from "./planning-wizard-open-state"

const CURRENT_PLAN_BLOCKS = [
  { disciplineName: "Língua Portuguesa", durationMinutes: 600, priorityScore: 5 },
  { disciplineName: "Direito Constitucional", durationMinutes: 600, priorityScore: 4 },
  { disciplineName: "Língua Portuguesa", durationMinutes: 300, priorityScore: 5 },
]

describe("A2 frente 7 — Criar plano abre limpo", () => {
  it("nenhuma disciplina selecionada e padrões rotulados como partida", () => {
    const state = buildPlanningWizardOpenState("create")
    assert.deepEqual(state.selectedDisciplines, [])
    assert.deepEqual(state.importanceMap, {})
    assert.deepEqual(state.knowledgeMap, {})
    assert.equal(state.weeklyHoursInput, String(CREATE_PLAN_DEFAULTS.weeklyHours))
    assert.equal(state.weeklySuggested, true)
    assert.equal(state.dayConfigMode, "semana")
    assert.deepEqual(state.selectedDays, [...CREATE_PLAN_DEFAULTS.selectedDays])
    assert.equal(state.minMinutes, CREATE_PLAN_DEFAULTS.minMinutes)
    assert.equal(state.maxMinutes, CREATE_PLAN_DEFAULTS.maxMinutes)
    assert.equal(state.notice.kind, "create")
    assert.match(state.notice.body, /padrões de partida/)
    assert.match(state.notice.body, /nada aqui foi copiado do seu plano atual/)
  })

  it("ignora blocos do plano atual mesmo se o chamador passar (defesa)", () => {
    const state = buildPlanningWizardOpenState("create", CURRENT_PLAN_BLOCKS)
    assert.deepEqual(state.selectedDisciplines, [])
    // 1500 min do plano atual = 25h por coincidência; a carga é o padrão
    // sugerido, não a meta herdada.
    assert.equal(state.weeklySuggested, true)
    assert.equal(state.notice.kind, "create")
  })

  it("cada abertura é um estado novo: mutar um não contamina o próximo", () => {
    const first = buildPlanningWizardOpenState("create")
    first.selectedDisciplines.push("Rascunho abandonado")
    first.selectedDays.length = 0
    const second = buildPlanningWizardOpenState("create")
    assert.deepEqual(second.selectedDisciplines, [])
    assert.equal(second.selectedDays.length, 7)
  })
})

describe("A2 frente 7 — Replanejar reaproveita com aviso", () => {
  it("disciplinas únicas, carga e importância vêm do plano vigente", () => {
    const state = buildPlanningWizardOpenState("edit", CURRENT_PLAN_BLOCKS)
    assert.deepEqual(state.selectedDisciplines, [
      "Língua Portuguesa",
      "Direito Constitucional",
    ])
    assert.equal(state.weeklyHoursInput, "25") // 1500 min / 60
    assert.equal(state.weeklySuggested, false)
    assert.equal(state.importanceMap["Língua Portuguesa"], 5)
    assert.equal(state.importanceMap["Direito Constitucional"], 4)
  })

  it("aviso diz o que reaproveita, o que salvar substitui e que cancelar não altera", () => {
    const state = buildPlanningWizardOpenState("edit", CURRENT_PLAN_BLOCKS)
    assert.equal(state.notice.kind, "replan")
    assert.match(state.notice.title, /parte do seu plano vigente/)
    assert.match(state.notice.body, /2 disciplinas \(Língua Portuguesa, Direito Constitucional\)/)
    assert.match(state.notice.body, /carga de 25h\/semana/)
    assert.match(state.notice.body, /preferências salvas/)
    assert.match(state.notice.body, /substitui o vigente/)
    assert.match(state.notice.body, /cancelar não altera nada/)
    assert.match(state.notice.body, /sem o rascunho abandonado/)
  })

  it("reabrir reconstrói do vigente, sem o rascunho abandonado", () => {
    const draft = buildPlanningWizardOpenState("edit", CURRENT_PLAN_BLOCKS)
    draft.selectedDisciplines.push("Disciplina do rascunho")
    draft.weeklyHoursInput = "40"
    const reopened = buildPlanningWizardOpenState("edit", CURRENT_PLAN_BLOCKS)
    assert.deepEqual(reopened.selectedDisciplines, [
      "Língua Portuguesa",
      "Direito Constitucional",
    ])
    assert.equal(reopened.weeklyHoursInput, "25")
  })

  it("sem blocos carregados, avisa que nada foi reaproveitado", () => {
    for (const blocks of [undefined, []]) {
      const state = buildPlanningWizardOpenState("edit", blocks)
      assert.equal(state.notice.kind, "replan-sem-plano")
      assert.deepEqual(state.selectedDisciplines, [])
      assert.match(state.notice.body, /sem reaproveitar nada/)
      assert.match(state.notice.body, /Cancelar não altera nada/)
    }
  })
})
