import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * A0 item 4 — wiring do cast seguro de metadata no ranking.
 *
 * getRankingViaDirectQuery (fallback do ranking global) e
 * getPublicStudyProfileAction dependem de Supabase em runtime e não são
 * testáveis diretamente aqui (mesmo padrão de
 * ranking-timezone.wiring.test.ts); a semântica do cast em si é coberta
 * pelos testes unitários de safeRankingNumber/safeMetadataNumber.
 *
 * Antes: Number(meta['questions_answered']) com "abc"/objeto virava NaN
 * e quebrava ordenação/exibição do ranking de todos; no perfil público,
 * Number(row.metadata?.["questions_answered"] || 0) contaminava o
 * agrupamento por disciplina com NaN.
 */
function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

describe("ranking global (fallback direto) usa cast seguro de metadata", () => {
  const source = readSource(
    "src/application/study-analytics/study-analytics.actions.ts",
  )

  it("questions_answered/pages_read/minutos passam por toNumber, sem Number(...) cru", () => {
    assert.match(source, /entry\.questionsCount \+= toNumber\(meta\['questions_answered'\]\)/)
    assert.match(source, /entry\.pagesCount \+= toNumber\(meta\['pages_read'\]\)/)
    // A1 (fechamento): tempo é só duration_minutes (metrics.ts);
    // active_minutes não substitui a duração no ranking.
    assert.match(
      source,
      /entry\.totalMinutes \+= sessionMinutes\(toNumber\(h\.duration_minutes\)\)/,
    )
    assert.doesNotMatch(source, /h\.active_minutes/)
    // (?<![A-Za-z]) exclui o próprio toNumber( — só Number(...) cru é proibido.
    assert.doesNotMatch(source, /(?<![A-Za-z])Number\(meta\[/)
  })

  it("toNumber rejeita não-número/NaN/Infinity/negativo (inválido = 0) e clampa pela fonte única", () => {
    // A0: o cast continua rejeitando lixo; A1: o que passa é contagem
    // inteira de metrics.ts (fração arredonda, como nas outras telas).
    assert.match(source, /Number\.isFinite\(value\) && value > 0 \? clampCount\(value\) : 0/)
    assert.match(source, /typeof value === 'string'/)
    assert.match(source, /import \{ clampCount, combineQuestionTotals, percentOf, sessionMinutes \} from "\.\/metrics"/)
  })

  it("acertos/erros e percentual da meta semanal vêm da fonte única (A1 fechamento)", () => {
    assert.match(source, /combineQuestionTotals\(\s*attempts,\s*history\.map\(\(session\) => session\.metadata\),\s*\)/)
    assert.doesNotMatch(source, /attempts\.filter\(\(a\) => a\.correct\)/)
    assert.match(source, /percentOf\(achievedMinutes, targetMinutes\)/)
  })

  it("totais da visão pública também passam pelo cast seguro", () => {
    assert.match(source, /totalMinutes: toNumber\(row\.total_minutes\)/)
    assert.match(source, /questionsCount: toNumber\(row\.questions_count\)/)
    assert.match(source, /pagesCount: toNumber\(row\.pages_count\)/)
  })
})

describe("perfil público do ranking usa cast seguro de metadata", () => {
  const source = readSource(
    "src/application/ranking/public-study-profile.action.ts",
  )

  it("questions_answered/questions_correct/minutos passam por safeMetadataNumber", () => {
    assert.match(
      source,
      /safeMetadataNumber\(row\.metadata\?\.\["questions_answered"\]\)/,
    )
    assert.match(
      source,
      /safeMetadataNumber\(row\.metadata\?\.\["questions_correct"\]\)/,
    )
    // (?<![A-Za-z]) exclui o próprio safeMetadataNumber( — só Number(...) cru é proibido.
    assert.doesNotMatch(source, /(?<![A-Za-z])Number\(row\.metadata/)
    assert.doesNotMatch(source, /(?<![A-Za-z])Number\(row\.active_minutes/)
  })
})
