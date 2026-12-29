import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { ROUTER_CACHE_STALE_TIMES } from "./router-cache"

/**
 * Leva de navegabilidade (28/12/2026) — trava a política do Router Cache:
 * página dinâmica reusada por 30s para ir e voltar entre telas ficar
 * instantâneo, sem risco de número velho após registrar estudo/simulado/
 * revisão (essas Server Actions revalidam, e revalidar limpa o cache do
 * cliente inteiro). Subir `dynamic` além de 30 exige auditar mutações que
 * não revalidam — este teste é o freio.
 */
describe("Router Cache (staleTimes)", () => {
  it("dinâmico fica em 30s: rápido ao voltar, nunca velho por minutos", () => {
    assert.equal(ROUTER_CACHE_STALE_TIMES.dynamic, 30)
    assert.ok(ROUTER_CACHE_STALE_TIMES.dynamic > 0, "0 voltaria ao padrão lento do Next 15+")
    assert.ok(ROUTER_CACHE_STALE_TIMES.dynamic <= 30, "acima de 30s o risco de dado velho cresce sem ganho real")
  })

  it("estático mantém o padrão de 300s do Next", () => {
    assert.equal(ROUTER_CACHE_STALE_TIMES.static, 300)
  })

  it("next.config aplica a política via experimental.staleTimes", () => {
    const nextConfig = readFileSync("next.config.ts", "utf8")
    assert.match(
      nextConfig,
      /import \{ ROUTER_CACHE_STALE_TIMES \} from "\.\/src\/config\/router-cache"/,
    )
    assert.match(nextConfig, /experimental: \{\s*staleTimes: ROUTER_CACHE_STALE_TIMES,?\s*\}/)
  })

  it("as mutações que mudam número continuam revalidando (é o que vence o cache)", () => {
    // Registrar estudo (cronômetro/manual).
    const studySession = readFileSync(
      "src/application/study-session/study-session.action.ts",
      "utf8",
    )
    assert.match(studySession, /revalidatePath\("\/dashboard"\)/)
    assert.match(studySession, /revalidatePath\("\/estatisticas"\)/)
    // Lançar/excluir simulado manual.
    const simuladoRecords = readFileSync(
      "src/application/simulados/simulado-records.actions.ts",
      "utf8",
    )
    assert.match(simuladoRecords, /revalidatePath\("\/simulados"\)/)
    assert.match(simuladoRecords, /revalidatePath\("\/estatisticas"\)/)
    // Finalizar revisão (grava study_history): revalida HISTORY_PATHS.
    const review = readFileSync(
      "src/application/review-engine/review.actions.ts",
      "utf8",
    )
    assert.match(review, /for \(const path of HISTORY_PATHS\) revalidatePath\(path\)/)
  })
})
