import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

/**
 * Nota ponderada/corte no formulário de lançamento/edição (Frente C):
 * coluna Peso por matéria, nota máxima e nota de corte opcionais,
 * cálculo ao vivo com computeWeightedResult e validação espelhando o
 * servidor. Padrão wiring: lê a fonte e trava o texto.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8")
}

const modal = readSource("src/features/simulados/components/simulado-record-modal.tsx")

test("peso por matéria: padrão 1, decimal pt-BR e aria-label por matéria", () => {
  assert.ok(modal.includes('weightText: "1"'))
  // Fase 4C: estado inicial preguiçoso a partir de editing (sem efeito).
  assert.ok(modal.includes("weightText: formatInputDecimal(subject.weight ?? 1)"))
  assert.ok(modal.includes("aria-label={`Peso — ${s.disciplineName}`}"))
  assert.ok(modal.includes('placeholder="Peso"'))
  // "1,5" funciona: teclado decimal + vírgula vira ponto no parse.
  assert.ok(modal.includes('inputMode="decimal"'))
  assert.ok(modal.includes('const normalized = t.replace(",", ".")'))
  assert.ok(modal.includes("weight: parsePtBrDecimal(s.weightText) ?? 1"))
})

test("grade detalhada ganha a coluna Peso sem estourar no mobile", () => {
  assert.ok(modal.includes("grid-cols-4 sm:grid-cols-[minmax(0,1fr)_repeat(3,72px)_64px_40px]"))
  assert.ok(modal.includes("lg:grid-cols-[minmax(0,1fr)_repeat(3,90px)_70px_40px]"))
  assert.ok(modal.includes('<span className="text-center">Peso</span>'))
  assert.ok(!modal.includes("grid-cols-[1fr_repeat(3,90px)_40px]"))
})

test("nota máxima e corte opcionais perto da regra, vazios = não informado", () => {
  assert.ok(modal.includes("Nota máxima (opcional)"))
  assert.ok(modal.includes("Nota de corte (opcional)"))
  assert.ok(modal.includes('id="sim-max-score"'))
  assert.ok(modal.includes('id="sim-cutoff-score"'))
  // Fase 4C: máxima/corte nascem do editing no initializer (vazio = não
  // informado), sem efeito de sincronização. No lançamento rápido vêm do
  // molde do último simulado (quick), com a mesma regra de vazio.
  assert.ok(modal.includes("const value = editing?.maxScore ?? quick?.maxScore ?? \"\""))
  assert.ok(modal.includes("const value = editing?.cutoffScore ?? quick?.cutoffScore ?? \"\""))
  assert.ok(modal.includes("        maxScore,\n        cutoffScore,"))
})

test("validação cliente espelha o servidor, com erro claro antes de salvar", () => {
  assert.ok(modal.includes("weight <= 0 || weight > 10"))
  assert.ok(modal.includes("maxScore <= 0 || maxScore > 10000"))
  assert.ok(modal.includes('"Informe a nota máxima para usar a nota de corte."'))
  assert.ok(modal.includes("A nota de corte não pode ser maior que a nota máxima"))
  assert.ok(modal.includes('role="alert"'))
  assert.ok(modal.includes("toast.error(weightedError)"))
})

test("resultado atual: ponderada ao vivo, corte com cor honesta e plural", () => {
  assert.ok(modal.includes("computeWeightedResult({"))
  assert.ok(modal.includes("hasWeightedSubjects(weightedSubjects)"))
  assert.ok(modal.includes("Nota ponderada: ${formatPtBrDecimal(weightedResult.weightedScore)} de ${formatPtBrDecimal(validMaxScore)}"))
  assert.ok(modal.includes("Aproveitamento ponderado: ${formatPtBrDecimal(weightedResult.weightedAccuracy, 1, 1)}%"))
  assert.ok(modal.includes("acima do corte por ${formatPtBrDecimal(cutoffDifference, 1)}"))
  assert.ok(modal.includes('pluralWord(Math.abs(cutoffDifference), "falta", "faltam")'))
  assert.ok(modal.includes("para o corte (corte ${formatPtBrDecimal(validCutoffScore)})"))
  assert.ok(modal.includes("exatamente no corte"))
  // Sem peso ≠ 1 e sem máxima, a linha ponderada não aparece.
  assert.ok(modal.includes("(hasWeightDifferentFromOne || validMaxScore !== null)"))
})

test("decimal pt-BR: parse de 1,5 / 10.000 e formatação 72,5 / 3,0", () => {
  const parse = (text: string): number | null => {
    const t = text.trim().replace(/\s+/g, "")
    if (!t) return null
    if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."))
    if (!/^-?\d+(?:[.,]\d+)?$/.test(t)) return Number.NaN
    return Number(t.replace(",", "."))
  }
  assert.equal(parse("1,5"), 1.5)
  assert.equal(parse("10.000"), 10000)
  assert.equal(parse(""), null)
  assert.ok(Number.isNaN(parse("1,2,3")))
  const format = (value: number, min = 0) =>
    value.toLocaleString("pt-BR", { minimumFractionDigits: min, maximumFractionDigits: 2 })
  assert.equal(format(72.5), "72,5")
  assert.equal(format(100), "100")
  assert.equal(format(3, 1), "3,0")
})
