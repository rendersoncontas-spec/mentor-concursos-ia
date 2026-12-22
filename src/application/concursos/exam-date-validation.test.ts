import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { isRealDateKey, validateExamDateInput } from "./exam-date-validation"

// "Hoje" fixo em America/Sao_Paulo para o teste não depender do relógio.
const TODAY = "2026-12-22"

describe("exam-date-validation (P2-9: data de prova passada)", () => {
  it("data passada em concurso novo é recusada com erro claro", () => {
    const res = validateExamDateInput({ examDate: "2026-12-21", todayKey: TODAY })
    assert.equal(res.ok, false)
    if (!res.ok) {
      assert.match(res.error, /já passou/)
      assert.match(res.error, /22\/12\/2026/)
    }
  })

  it("prova hoje e prova futura são aceitas", () => {
    assert.deepEqual(validateExamDateInput({ examDate: TODAY, todayKey: TODAY }), {
      ok: true,
      examDate: TODAY,
    })
    assert.deepEqual(validateExamDateInput({ examDate: "2027-03-15", todayKey: TODAY }), {
      ok: true,
      examDate: "2027-03-15",
    })
  })

  it("campo vazio é válido e normaliza para null (data opcional/limpar)", () => {
    for (const examDate of ["", "   ", null, undefined]) {
      assert.deepEqual(validateExamDateInput({ examDate, todayKey: TODAY }), {
        ok: true,
        examDate: null,
      })
    }
  })

  it("edição mantendo a MESMA data que já passou não trava os outros campos", () => {
    assert.deepEqual(
      validateExamDateInput({
        examDate: "2026-11-01",
        existingExamDate: "2026-11-01",
        todayKey: TODAY,
      }),
      { ok: true, examDate: "2026-11-01" },
    )
  })

  it("trocar para OUTRA data passada continua bloqueado na edição", () => {
    const res = validateExamDateInput({
      examDate: "2026-12-01",
      existingExamDate: "2026-11-01",
      todayKey: TODAY,
    })
    assert.equal(res.ok, false)
  })

  it("data inexistente ou fora do formato é inválida (não vira outro dia)", () => {
    for (const examDate of ["2027-02-30", "2026-13-01", "22/12/2026", "2026-12-22T00:00:00Z", "abc"]) {
      const res = validateExamDateInput({ examDate, todayKey: TODAY })
      assert.equal(res.ok, false, examDate)
    }
    assert.equal(isRealDateKey("2028-02-29"), true) // ano bissexto
    assert.equal(isRealDateKey("2027-02-29"), false)
  })
})
