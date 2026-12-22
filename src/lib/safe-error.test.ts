// ============================================================================
// A3 (segurança) — erro cru de banco/provedor nunca chega ao cliente.
// Helper comportamental + wiring das actions amostradas/corrigidas.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { logServerError, safeErrorMessage, UserFacingError } from "./safe-error"

const FALLBACK = "Erro ao carregar. Tente novamente."

const RAW_DB_ERROR = {
  code: "23505",
  message: 'duplicate key value violates unique constraint "profiles_email_key"',
  details: "Key (email)=(pessoa@exemplo.invalid) already exists.",
  hint: "token-secreto-nao-pode-vazar",
}

describe("A3 — safeErrorMessage mapeia erro cru para genérico", () => {
  it("erro do Postgres/PostgREST vira o fallback, sem tabela/constraint/valor", () => {
    const message = safeErrorMessage(RAW_DB_ERROR, FALLBACK)
    assert.equal(message, FALLBACK)
    assert.doesNotMatch(message, /duplicate key|profiles_email_key|exemplo\.invalid/)
  })

  it("Error comum (rede/provedor) também não vaza a mensagem crua", () => {
    const message = safeErrorMessage(
      new Error("fetch failed: connect ECONNREFUSED db.exemplo.invalid:5432"),
      FALLBACK,
    )
    assert.equal(message, FALLBACK)
  })

  it("string, null e undefined viram o fallback", () => {
    assert.equal(safeErrorMessage("erro cru qualquer", FALLBACK), FALLBACK)
    assert.equal(safeErrorMessage(null, FALLBACK), FALLBACK)
    assert.equal(safeErrorMessage(undefined, FALLBACK), FALLBACK)
  })

  it("validação legítima lançada como UserFacingError continua específica", () => {
    assert.equal(
      safeErrorMessage(new UserFacingError("Nota inválida."), FALLBACK),
      "Nota inválida.",
    )
  })
})

describe("A3 — logServerError loga contexto e código, sem PII/segredo", () => {
  it("não inclui mensagem crua, details, e-mail nem token", () => {
    const original = console.error
    let captured: unknown[] = []
    console.error = (...args: unknown[]) => {
      captured = args
    }
    try {
      logServerError("getAchievementsAction", RAW_DB_ERROR)
    } finally {
      console.error = original
    }
    const text = JSON.stringify(captured)
    assert.match(text, /getAchievementsAction/)
    assert.match(text, /23505/)
    assert.doesNotMatch(text, /duplicate key|exemplo\.invalid|token-secreto/)
  })
})

// Actions corrigidas nesta frente: nenhum caminho devolve mensagem crua
// nem loga o erro inteiro no console.
const FIXED_ACTIONS = [
  "src/application/simulados/study-performance.action.ts",
  "src/application/simulados/simulado-records.actions.ts",
  "src/application/review-engine/review.actions.ts",
  "src/application/edital/edital-topic-progress.actions.ts",
  "src/application/achievements/achievements.action.ts",
  "src/application/testing/homologation.actions.ts",
  "src/application/study-plan/get-header-plan-overview.action.ts",
  "src/application/study-session/get-study-discipline-suggestions.action.ts",
  "src/application/study-session/get-disciplines.action.ts",
]

function src(path: string): string {
  return readFileSync(path, "utf8")
}

describe("A3 — actions amostradas não vazam mensagem do banco (wiring)", () => {
  it("nenhuma action corrigida lê a mensagem crua do erro", () => {
    for (const path of FIXED_ACTIONS) {
      assert.doesNotMatch(src(path), /\.message\b/, path)
    }
  })

  it("nenhuma action corrigida loga erro cru no console", () => {
    for (const path of FIXED_ACTIONS) {
      assert.doesNotMatch(src(path), /console\.(log|warn|error)\(/, path)
    }
  })

  it("action amostrada usa o helper com fallback genérico em português", () => {
    const body = src("src/application/simulados/study-performance.action.ts")
    assert.match(body, /safeErrorMessage\(e, "Erro ao analisar estudo e desempenho\."\)/)
    assert.match(body, /logServerError\("getStudyPerformanceAction", e\)/)
  })
})

describe("A3 — validação e warning da A2 continuam específicos", () => {
  it("erros de validação do usuário não foram generificados", () => {
    assert.match(src("src/application/review-engine/review.actions.ts"), /"Nota inválida\."/)
    assert.match(
      src("src/application/review-engine/review.actions.ts"),
      /"Tipo de conteúdo inválido\."/,
    )
    assert.match(
      src("src/application/simulados/study-performance.action.ts"),
      /"Período inválido\."/,
    )
    assert.match(
      src("src/application/edital/edital-topic-progress.actions.ts"),
      /"Dados inválidos\."/,
    )
  })

  it("warnings de sucesso parcial da A2 foram preservados", () => {
    const body = src("src/application/simulados/simulado-records.actions.ts")
    assert.match(body, /Simulado salvo, mas as telas\/revisões podem demorar a atualizar\./)
    assert.match(body, /Simulado excluído, mas as telas podem demorar a atualizar\./)
    assert.match(body, /alreadyDeleted: true/)
  })
})
