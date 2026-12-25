import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import {
  historySummaryState,
  initialMonthlyLoad,
  monthlyLoadReducer,
} from "@/features/history/lib/monthly-load"

/**
 * Fase 3D (item 6) — calendário/histórico: carregamento e erro nunca são
 * zero falso na faixa de métricas (antes: 0h/0 sessões carregando e os
 * números do mês anterior ao trocar de mês).
 */
const base = {
  viewMode: "calendar" as const,
  listLoading: false,
  listError: false,
  listHasData: false,
  monthlyLoading: false,
  year: 2026,
  month: 12,
}

describe("Fase 3D — faixa de métricas do histórico honesta", () => {
  it("calendário carregando (idle/loading) é indisponível, não zero", () => {
    assert.equal(
      historySummaryState({ ...base, monthly: initialMonthlyLoad(2026, 12) }),
      "loading",
    )
    const loading = monthlyLoadReducer(initialMonthlyLoad(2026, 12), {
      type: "start",
      year: 2026,
      month: 12,
    })
    assert.equal(historySummaryState({ ...base, monthly: loading, monthlyLoading: true }), "loading")
  })

  it("mês trocado com leitura pronta do mês anterior continua carregando", () => {
    const readyNovember = monthlyLoadReducer(initialMonthlyLoad(2026, 11), {
      type: "success",
      year: 2026,
      month: 11,
    })
    assert.equal(historySummaryState({ ...base, monthly: readyNovember }), "loading")
    assert.equal(
      historySummaryState({ ...base, monthly: readyNovember, month: 11 }),
      "ready",
    )
  })

  it("erro do mês é erro (—), pronto do mês é ready mesmo vazio", () => {
    const error = monthlyLoadReducer(initialMonthlyLoad(2026, 12), {
      type: "failure",
      year: 2026,
      month: 12,
    })
    assert.equal(historySummaryState({ ...base, monthly: error }), "error")
    const ready = monthlyLoadReducer(initialMonthlyLoad(2026, 12), {
      type: "success",
      year: 2026,
      month: 12,
    })
    assert.equal(historySummaryState({ ...base, monthly: ready }), "ready")
  })

  it("lista: carregando/erro sem dado é indisponível; com dado, última leitura", () => {
    const list = { ...base, viewMode: "list" as const, monthly: initialMonthlyLoad(2026, 12) }
    assert.equal(historySummaryState({ ...list, listLoading: true }), "loading")
    assert.equal(historySummaryState({ ...list, listError: true }), "error")
    assert.equal(
      historySummaryState({ ...list, listLoading: true, listHasData: true }),
      "ready",
    )
    assert.equal(historySummaryState(list), "ready")
  })

  it("tela usa o estado na faixa e não passa mês anterior ao calendário", () => {
    const view = fs.readFileSync(
      path.join(process.cwd(), "src/features/history/components/history-view.tsx"),
      "utf-8",
    )
    assert.ok(view.includes("historySummaryState({"))
    assert.ok(view.includes('value={summaryUnavailable ? "—" : formatDurationMinutes(totalMinutes)}'))
    assert.ok(view.includes('sessions={summaryState === "ready" ? filteredMonthlySessions : []}'))
    const calendar = fs.readFileSync(
      path.join(process.cwd(), "src/features/history/components/study-calendar.tsx"),
      "utf-8",
    )
    assert.ok(calendar.includes("const hasData = !isLoading && daySessions.length > 0"))
    assert.ok(calendar.includes('if (isLoading) dayStatus = "Carregando…"'))
    // Acertos sem questões no dia: "—", não 0.
    assert.ok(calendar.includes('dayTotalQuestions > 0 ? dayTotalCorrect : "—"'))
  })
})
