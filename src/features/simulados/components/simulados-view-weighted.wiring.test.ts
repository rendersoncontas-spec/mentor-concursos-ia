import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

/**
 * Nota ponderada/corte nos Simulados — Frente D (painel, gráfico, lista e
 * detalhe em simulados-view.tsx). Padrão wiring: lê a fonte e trava o
 * comportamento que o usuário vê, sem biblioteca de gráfico nova.
 */

const view = fs.readFileSync(
  path.join(process.cwd(), "src/features/simulados/components/simulados-view.tsx"),
  "utf8"
)

test("toggle Acertos % × Ponderada % só com peso ≠ 1 ou máxima/corte no filtro", () => {
  assert.ok(view.includes("hasWeightedSubjects(r.subjects) || hasValidMaxScore(r) || hasValidCutoffScore(r)"))
  assert.ok(view.includes('{ value: "accuracy", label: "Acertos %" }'))
  assert.ok(view.includes('{ value: "weighted", label: "Ponderada %" }'))
  assert.ok(view.includes("showWeightedToggle && ("))
  // Sem ponderado no filtro, a métrica ativa volta para acertos (tela atual).
  assert.ok(view.includes('const activeMetric: EvolutionMetric = showWeightedToggle ? evolutionMetric : "accuracy"'))
  // Alvo de toque do toggle com pelo menos 40px de altura.
  assert.ok(view.includes('"min-h-10 whitespace-nowrap rounded-[5px] px-3 py-1 text-xs font-medium'))
  assert.ok(view.includes('aria-label="Métrica do gráfico de evolução"'))
  assert.ok(view.includes("aria-pressed={activeMetric === opt.value}"))
})

test("estatísticas abaixo do gráfico e tendência seguem a métrica escolhida", () => {
  assert.ok(view.includes("computeWeightedPanelStats(filteredRecords)"))
  for (const field of [
    "weightedStats.averageWeightedAccuracy",
    "weightedStats.bestWeightedAccuracy",
    "weightedStats.worstWeightedAccuracy",
    "weightedStats.lastWeightedAccuracy",
    "weightedStats.firstToLastWeightedPp",
    "weightedStats.last5AverageWeightedAccuracy",
    "weightedStats.weightedTrend",
    "weightedStats.weightedTrendMessage",
  ]) {
    assert.ok(view.includes(field), field)
  }
  assert.ok(view.includes('<EvolutionChart points={evolution} metric={activeMetric} />'))
  assert.ok(view.includes('metric === "weighted" ? p.weightedAccuracy : p.accuracy'))
  assert.ok(view.includes('"Evolução ponderada"'))
})

test("linha de corte tracejada em degrau, com rótulo e quebra sem corte", () => {
  assert.ok(view.includes("if (p.cutoffAccuracy === null) return"))
  assert.ok(view.includes("if (last && last.end === i - 1) last.end = i"))
  assert.ok(view.includes("const midX = (x(i - 1) + x(i)) / 2"))
  assert.ok(view.includes('strokeDasharray="6 4"'))
  assert.ok(view.includes("cutoffSegments.map((segment) => ("))
  // Rótulo visível da linha.
  assert.ok(view.includes("            corte\n          </text>"))
  // Ponto sem valor da métrica também quebra a linha (nunca vira 0%).
  assert.ok(view.includes("if (value === null) flushSegment()"))
  assert.ok(!view.includes("y(p.accuracy ?? 0)"))
})

test("lista mostra nota ponderada e diferença para o corte ao lado do % simples", () => {
  assert.ok(view.includes("Nota ponderada: {formatScore(weightedResult.weightedScore)} de {formatDecimal(r.maxScore)}"))
  assert.ok(view.includes("`acima do corte por ${formatScore(difference)}`"))
  assert.ok(view.includes('pluralWord(missing, "falta", "faltam")'))
  assert.ok(view.includes("para o corte`"))
  assert.ok(view.includes('if (difference === 0) return "no corte"'))
  // Cor honesta: verde acima/no corte, vermelho abaixo.
  assert.ok(view.includes('"text-emerald-700 dark:text-emerald-400"'))
  assert.ok(view.includes('"text-rose-600 dark:text-rose-400"'))
  // O % simples continua na lista, sem ser substituído.
  assert.ok(view.includes("{r.accuracy !== null ? `${Math.round(r.accuracy)}%` : \"—\"}"))
})

test("detalhe mostra nota ponderada, corte, diferença e contribuição por matéria", () => {
  assert.ok(view.includes('label="Nota de corte"'))
  assert.ok(view.includes('label="Diferença para o corte"'))
  assert.ok(view.includes('? "acima do corte" : "abaixo do corte"'))
  assert.ok(view.includes("value={cutoffDifferenceDetailLabel(cutoffDiff)}"))
  assert.ok(view.includes("buildSubjectWeightedContributions(record.subjects, {"))
  assert.ok(view.includes("peso {formatDecimal(contribution.weight)} · contribuição"))
  assert.ok(view.includes('pluralWord(Math.abs(contribution.weightedMaxPoints), "ponto ponderado", "pontos ponderados")'))
  assert.ok(view.includes("do máximo ponderado`"))
  // Contribuição só quando há peso ≠ 1; sem peso, a linha é a de sempre.
  assert.ok(view.includes("{showWeightedSubjects && contribution && ("))
})

test("decimais pt-BR da nota: 72,5 de 100, faltam 3,0, falta 1,0", () => {
  const formatScore = (value: number) =>
    value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })
  const formatDecimal = (value: number) =>
    value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })
  assert.equal(`${formatScore(72.5)} de ${formatDecimal(100)}`, "72,5 de 100")
  assert.equal(formatScore(3), "3,0")
  assert.equal(formatScore(1), "1,0")
  assert.equal(formatDecimal(1.5), "1,5")
  assert.equal(formatDecimal(2), "2")
  assert.ok(view.includes('minimumFractionDigits: 1, maximumFractionDigits: 2'))
})

test("sem biblioteca de gráfico nova e sem texto abaixo de 11px", () => {
  assert.ok(!/from "(recharts|chart\.js|victory|nivo)/.test(view))
  assert.ok(!view.includes("text-[" + "10px]"))
  assert.ok(view.includes('viewBox={`0 0 ${W} ${H}`}'))
})
