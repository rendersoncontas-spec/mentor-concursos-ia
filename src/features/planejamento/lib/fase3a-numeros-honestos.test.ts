import assert from "node:assert/strict"
import { test } from "node:test"

import {
  LEGACY_PLAN_LABEL,
  allocateProportional,
  buildDisciplineGoalRows,
  goalBarWidthPercent,
  goalPercentUncapped,
  isLegacyPlanTarget,
  isReplanCacheCurrent,
  pendingMinutesTotal,
  resolveDailyEmptyKind,
  saoPauloTodayKey,
} from "./fase3a-numeros-honestos.ts"

// Item 1 — denominador certo no card de metas por disciplina.
test("fase3a item1: 50% do ciclo x 50% da meta nao vira 25%", () => {
  // Duas disciplinas, cada uma 50% do ciclo, cada uma com metade dos
  // minutos do bloco estudados. Meta do periodo 600, estudado 300 (50%).
  const rows = buildDisciplineGoalRows(
    [
      { id: "a", name: "A", color: "#111", totalDuration: 300, totalStudied: 150 },
      { id: "b", name: "B", color: "#222", totalDuration: 300, totalStudied: 150 },
    ],
    { goalMinutes: 600, studiedMinutes: 300 },
  )
  assert.deepEqual(
    rows.map((r) => [r.targetMinutes, r.studiedMinutes, r.percentage]),
    [
      [300, 150, 50],
      [300, 150, 50],
    ],
  )
})

test("fase3a item1: soma das linhas fecha com o cabecalho (meta e estudado)", () => {
  const rows = buildDisciplineGoalRows(
    [
      { id: "a", name: "A", color: "#111", totalDuration: 100, totalStudied: 10 },
      { id: "b", name: "B", color: "#222", totalDuration: 100, totalStudied: 20 },
      { id: "c", name: "C", color: "#333", totalDuration: 100, totalStudied: 70 },
    ],
    { goalMinutes: 100, studiedMinutes: 50 },
  )
  assert.equal(rows.reduce((acc, r) => acc + r.targetMinutes, 0), 100)
  assert.equal(rows.reduce((acc, r) => acc + r.studiedMinutes, 0), 50)
  // Estudado rateado pela participacao no estudado (10/20/70 de 100),
  // nao pelo total do ciclo (300): C fica com 35 dos 50, nao com ~12.
  assert.deepEqual(rows.map((r) => r.studiedMinutes), [5, 10, 35])
})

test("fase3a item1: sem estudado nos blocos, estudado do periodo segue o peso no ciclo e fecha", () => {
  const rows = buildDisciplineGoalRows(
    [
      { id: "a", name: "A", color: "#111", totalDuration: 200, totalStudied: 0 },
      { id: "b", name: "B", color: "#222", totalDuration: 100, totalStudied: 0 },
    ],
    { goalMinutes: 300, studiedMinutes: 90 },
  )
  assert.deepEqual(rows.map((r) => r.studiedMinutes), [60, 30])
  assert.deepEqual(rows.map((r) => r.percentage), [30, 30])
})

test("fase3a item1: sem meta do periodo, linhas sao os blocos agregados", () => {
  const rows = buildDisciplineGoalRows(
    [{ id: "a", name: "A", color: "#111", totalDuration: 120, totalStudied: 180 }],
    null,
  )
  assert.equal(rows[0]?.targetMinutes, 120)
  assert.equal(rows[0]?.studiedMinutes, 180)
  assert.equal(rows[0]?.missingMinutes, 0)
  assert.equal(rows[0]?.percentage, 150)
})

test("fase3a item1: rateio deterministico com maior resto", () => {
  assert.deepEqual(allocateProportional(100, [1, 1, 1]), [34, 33, 33])
  assert.deepEqual(allocateProportional(100, [1, 1, 1]), [34, 33, 33])
  assert.deepEqual(allocateProportional(0, [10, 20]), [0, 0])
  assert.deepEqual(allocateProportional(90, [0, 0]), [45, 45])
  assert.deepEqual(allocateProportional(90, []), [])
})

// Item 2 — regra unica de teto na home: numero sem teto, barra ate 100%.
test("fase3a item2: 90 de 50 e 180% em qualquer widget; so a barra satura", () => {
  assert.equal(goalPercentUncapped(90, 50), 180)
  assert.equal(goalPercentUncapped(25, 50), 50)
  assert.equal(goalPercentUncapped(50, 50), 100)
  assert.equal(goalBarWidthPercent(180), 100)
  assert.equal(goalBarWidthPercent(50), 50)
  assert.equal(goalBarWidthPercent(null), 0)
})

test("fase3a item2: sem meta valida nao ha percentual inventado", () => {
  assert.equal(goalPercentUncapped(90, 0), null)
  assert.equal(goalPercentUncapped(90, null), null)
  assert.equal(goalPercentUncapped(null, 50), null)
  assert.equal(goalPercentUncapped(0, 50), 0)
})

// Item 4 — escopo legado, pendencia deterministica, descanso x pendente.
test("fase3a item4: plano sem vinculo e legado rotulado, com vinculo nao", () => {
  assert.equal(isLegacyPlanTarget(null), true)
  assert.equal(isLegacyPlanTarget(undefined), true)
  assert.equal(isLegacyPlanTarget("target-1"), false)
  assert.match(LEGACY_PLAN_LABEL, /legado/i)
  assert.match(LEGACY_PLAN_LABEL, /sem vínculo/i)
})

test("fase3a item4: pendencia e a soma por disciplina (fonte unica)", () => {
  const pending = [
    { disciplineId: "a", disciplineName: "A", pendingMinutes: 90 },
    { disciplineId: "b", disciplineName: "B", pendingMinutes: 30 },
  ]
  assert.equal(pendingMinutesTotal(pending), 120)
  // Mesmo payload, mesmo valor em qualquer chamada/visita.
  assert.equal(pendingMinutesTotal(pending), pendingMinutesTotal([...pending]))
  assert.equal(pendingMinutesTotal([]), 0)
  assert.equal(pendingMinutesTotal(null), 0)
  assert.equal(pendingMinutesTotal(undefined), 0)
})

test("fase3a item4: cache de replan de outro dia nao semeia a visita", () => {
  assert.equal(isReplanCacheCurrent({ todayStr: "2026-12-25" }, "2026-12-25"), true)
  assert.equal(isReplanCacheCurrent({ todayStr: "2026-12-24" }, "2026-12-25"), false)
  assert.equal(isReplanCacheCurrent({}, "2026-12-25"), false)
  assert.equal(isReplanCacheCurrent(null, "2026-12-25"), false)
  // 2026-12-25T02:00Z ainda e 24/12 em Sao Paulo (UTC-3).
  assert.equal(saoPauloTodayKey(new Date("2026-12-25T02:00:00Z")), "2026-12-24")
  assert.equal(saoPauloTodayKey(new Date("2026-12-25T15:00:00Z")), "2026-12-25")
})

test("fase3a item4: bloco pendente do dia vence descanso e plantao", () => {
  assert.equal(
    resolveDailyEmptyKind({ serverBlockCount: 2, isDutyDay: false, isStudyDay: false, hasCycleBlocks: true }),
    null,
  )
  assert.equal(
    resolveDailyEmptyKind({ serverBlockCount: 1, isDutyDay: true, isStudyDay: true, hasCycleBlocks: true }),
    null,
  )
  assert.equal(
    resolveDailyEmptyKind({ serverBlockCount: 0, isDutyDay: false, isStudyDay: false, hasCycleBlocks: true }),
    "descanso",
  )
  assert.equal(
    resolveDailyEmptyKind({ serverBlockCount: 0, isDutyDay: true, isStudyDay: true, hasCycleBlocks: true }),
    "plantao",
  )
  assert.equal(
    resolveDailyEmptyKind({ serverBlockCount: 0, isDutyDay: false, isStudyDay: true, hasCycleBlocks: false }),
    "sem-plano",
  )
})
