import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { PRF_TEMPLATE, resolveTemplateDisciplines } from "@/domain/concursos/concurso-catalog"
import { buildTemplateSeedRows } from "./concurso-template-seed"

function resolvedWithIds() {
  return resolveTemplateDisciplines(PRF_TEMPLATE, "Inglês").map((d, i) => ({
    ...d,
    disciplineId: `disc-${i}`,
  }))
}

describe("concurso-template-seed (P4: isolamento entre concursos)", () => {
  it("semeia as 14 disciplinas zeradas e escopadas ao concurso novo", () => {
    const rows = buildTemplateSeedRows("user-1", "target-prf", resolvedWithIds())
    assert.equal(rows.length, 14)
    for (const row of rows) {
      assert.equal(row.user_id, "user-1")
      assert.equal(row.target_id, "target-prf")
      assert.equal(row.status, "NOT_STARTED")
      assert.equal(row.mastery_level, 0)
    }
    assert.equal(new Set(rows.map((r) => r.discipline_id)).size, 14)
  })

  it("mesma disciplina global em dois concursos gera vínculos distintos", () => {
    const disciplines = resolvedWithIds()
    const prf = buildTemplateSeedRows("user-1", "target-prf", disciplines)
    const receita = buildTemplateSeedRows("user-1", "target-receita", disciplines)
    // Direito Constitucional (índice 9) existe nos dois concursos: a linha
    // global é a mesma, o vínculo (user+target+discipline) é outro.
    assert.equal(prf[9]?.discipline_id, receita[9]?.discipline_id)
    assert.notEqual(prf[9]?.target_id, receita[9]?.target_id)
    const keys = new Set(
      [...prf, ...receita].map((r) => `${r.user_id}:${r.target_id}:${r.discipline_id}`),
    )
    assert.equal(keys.size, 28)
  })
})
