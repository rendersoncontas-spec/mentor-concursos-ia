import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import {
  buildSavedSessionSummary,
  describeSavedSession,
  formatSavedDuration,
} from "./post-save-confirmation"

/**
 * Item 11 da P2 — após salvar a sessão do cronômetro, a auditoria
 * 21/12/2026 viu tela em branco (menu visível, conteúdo vazio), sem
 * confirmação nem navegação clara.
 *
 * Causa raiz (ActiveSessionRunner): salvar limpa a sessão ativa
 * (setSession(null) no provider), mas as guardas de renderização
 * "sem sessão" rodavam ANTES da tela SUMMARY — com bloco do cronograma
 * caía em `return null`; sem bloco, em "Nenhum estudo iniciado". A
 * confirmação existente era inalcançável. No modal (livre/Pomodoro) só
 * havia toast genérico e fechamento direto.
 *
 * Sem infraestrutura de renderização React na suíte (ver
 * study-provider-context-split.wiring.test.ts): o resumo é testado como
 * função pura e o wiring das telas por leitura do código-fonte, mesmo
 * padrão dos demais *.wiring.test.ts.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

const RUNNER_PATH = "src/features/study-session/components/active-session-runner.tsx"
const MODAL_PATH = "src/features/study-session/components/study-register-modal.tsx"
const PROVIDER_PATH = "src/features/study-session/components/study-provider.tsx"

describe("post-save-confirmation: resumo do que foi registrado", () => {
  it("online com questões: disciplina, tempo e acertos", () => {
    const summary = buildSavedSessionSummary({
      disciplineName: "Direito Constitucional",
      durationSeconds: 25 * 60,
      questionsAnswered: 20,
      questionsCorrect: 15,
    })
    assert.deepEqual(summary, {
      disciplineName: "Direito Constitucional",
      durationSeconds: 1500,
      questionsAnswered: 20,
      questionsCorrect: 15,
      pending: false,
    })
    assert.equal(
      describeSavedSession(summary),
      "Direito Constitucional · 25m00s · 20 questões · 15 acertos — registrado no Histórico.",
    )
  })

  it("offline/enfileirado: deixa explícito que será sincronizado, não perdido", () => {
    const summary = buildSavedSessionSummary({
      disciplineName: "Português",
      durationSeconds: 3725,
      pending: true,
    })
    assert.equal(summary.pending, true)
    assert.equal(
      describeSavedSession(summary),
      "Português · 1h02m — salvo offline, será sincronizado quando a conexão voltar.",
    )
  })

  it("sem questões não inventa questões/acertos na confirmação", () => {
    const text = describeSavedSession(
      buildSavedSessionSummary({ disciplineName: "RLM", durationSeconds: 42 }),
    )
    assert.equal(text, "RLM · 42s — registrado no Histórico.")
  })

  it("normaliza valores inválidos e acertos acima das questões", () => {
    const summary = buildSavedSessionSummary({
      disciplineName: "  ",
      durationSeconds: -10,
      questionsAnswered: 5,
      questionsCorrect: 9,
    })
    assert.deepEqual(summary, {
      disciplineName: "Estudo",
      durationSeconds: 0,
      questionsAnswered: 5,
      questionsCorrect: 5,
      pending: false,
    })
    assert.equal(formatSavedDuration(Number.NaN), "0s")
  })
})

describe("item 11 P2: runner não cai em tela em branco após salvar", () => {
  const source = readSource(RUNNER_PATH)

  it("SUMMARY fica fora das guardas de 'sem sessão ativa'", () => {
    assert.ok(
      source.includes(
        'if (!hasPlanContext && !(session && session.isActive) && phase !== "SUMMARY")',
      ),
      "sem bloco, SUMMARY não pode cair em 'Nenhum estudo iniciado'",
    )
    assert.ok(
      source.includes('if ((!session || !session.isActive) && phase !== "SUMMARY")'),
      "com bloco, SUMMARY não pode cair no return null (tela em branco)",
    )
  })

  it("reset não zera a fase durante o salvamento", () => {
    // Fase 4C: reset virou ajuste durante o render (phaseState), com a
    // mesma trava isSubmitting de antes.
    assert.ok(
      source.includes(
        "!session &&\n    !isSubmitting &&\n    (phaseState === \"ACTIVE\" || phaseState === \"EVALUATION\")",
      ),
      "limpar a sessão no sucesso não pode derrubar EVALUATION para IDLE antes do SUMMARY",
    )
  })

  it("confirmação usa o resumo do snapshot salvo e oferece navegação", () => {
    assert.ok(source.includes("res.summary"), "deve consumir o resumo retornado pelo provider")
    assert.ok(source.includes('router.push("/dashboard/history")'), "deve oferecer Ver histórico")
    assert.ok(source.includes('router.push("/dashboard")'), "deve oferecer Voltar ao início")
    assert.ok(
      source.includes("Salvo offline — será sincronizado quando a conexão voltar."),
      "offline deve ser confirmado como enfileirado",
    )
  })

  it("erro de salvamento avisa e não descarta o registro", () => {
    assert.ok(
      source.includes("Nada foi descartado — confira e tente salvar de novo."),
      "erro deve dizer que sessão/avaliação foram mantidas",
    )
  })
})

describe("item 11 P2: modal (livre/Pomodoro/manual) confirma antes de fechar", () => {
  const source = readSource(MODAL_PATH)

  it("sucesso mostra confirmação dentro do modal, sem fechar direto", () => {
    assert.ok(source.includes("setSavedConfirmation(savedSummary)"))
    assert.ok(source.includes("describeSavedSession(savedConfirmation)"))
    assert.ok(source.includes("closeSavedConfirmation(true)"), "Ver histórico")
    assert.ok(source.includes("closeSavedConfirmation(false)"), "Voltar à tela anterior")
    assert.ok(source.includes('router.push("/dashboard/history")'))
  })

  it("cronômetro usa o resumo do provider; manual monta o próprio", () => {
    assert.ok(source.includes("res.summary ??"), "timer: resumo exato do snapshot salvo")
    assert.ok(source.includes("savedSummary = buildSavedSessionSummary({"), "manual: resumo local")
  })

  it("erro mantém formulário/sessão e avisa que nada foi descartado", () => {
    const occurrences = source.split("Nada foi descartado").length - 1
    assert.ok(occurrences >= 3, `esperava aviso nos caminhos de erro, achei ${occurrences}`)
  })
})

describe("item 11 P2: provider devolve o resumo nos dois desfechos", () => {
  const source = readSource(PROVIDER_PATH)

  it("online e offline/enfileirado retornam summary do snapshot", () => {
    assert.ok(source.includes("buildSavedSessionSummary({"))
    assert.ok(source.includes("pending: res.pending === true"))
    assert.ok(source.includes("return { success: true, pending: true as const, summary }"))
    // A2: o retorno online ganhou o campo warning (sucesso parcial) depois
    // do summary — a confirmação pós-salvamento continua levando o
    // summary do snapshot nos dois desfechos.
    assert.ok(
      source.includes(
        "summary,\n          warning: res.warning ?? res.cycleSyncError ?? null,",
      ),
      "retorno online também leva summary",
    )
  })

  it("erro continua sem limpar a sessão (só limpa depois do sucesso)", () => {
    const failIndex = source.indexOf("if (!res.success)")
    const clearIndex = source.indexOf("setSession(null)", failIndex)
    assert.ok(failIndex !== -1 && clearIndex > failIndex)
    const between = source.slice(failIndex, clearIndex)
    assert.ok(between.includes("return { success: false"), "falha retorna antes de limpar")
  })
})
