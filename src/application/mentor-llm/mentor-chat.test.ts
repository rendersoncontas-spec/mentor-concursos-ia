import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { MENTOR_CONTEXT_VERSION, type StudentMentorContext } from "@/domain/mentor/student-mentor-context"
import { FakeMentorLLMProvider, type FakeStep } from "@/lib/testing/fake-mentor-llm-provider"
import { must } from "@/lib/testing/must"

import { MentorAnalysisMemoryStore } from "./mentor-analysis.service"
import { generateMentorChatAnswer, sanitizeChatInput } from "./mentor-chat.service"
import { missingMentorAIConfigVars } from "./mentor-llm.config"

// Item 8 (P1) — chat do Mentor e mensagem honesta de "IA não configurada".
// Tudo com provedor FALSO: nenhuma chamada de rede.

const DISCIPLINE_ID = "33333333-3333-4333-8333-333333333333"

const CONTEXT: StudentMentorContext = {
  version: MENTOR_CONTEXT_VERSION,
  generatedAt: "2026-12-22T12:00:00.000Z",
  timezone: "America/Sao_Paulo",
  todayKey: "2026-12-22",
  identity: { knownAliases: 0 },
  target: { status: "OK", examName: "Concurso secreto", examDate: null, daysToExam: null },
  study: { status: "OK", totalMinutes: 600, totalSessions: 10, last7: { minutes: 300, sessions: 5, studiedDays: 4 }, previous7: null, last28: null, currentWeekMinutes: 120, streak: null, lastStudyDate: "2026-12-21", daysSinceLastStudy: 1 },
  simulations: { status: "OK", count: 3, averageAccuracy: 70, firstAccuracy: 65, lastAccuracy: 72, bestAccuracy: 75, worstAccuracy: 65, firstToLastPp: 7, trend: null, lastDate: "2026-12-20", bottleneck: null },
  reviews: { status: "OK", activeItems: 10, overdue: 2, dueToday: 1, upcoming: 7, completedLast30: 5 },
  cycle: { status: "OK", name: "Ciclo", currentRound: 1, totalRoundsDone: 0, roundProgressPct: 40, currentItem: null, nextItem: null },
  planning: { status: "OK", weeklyTargetMinutes: 900, targetSource: "configured", actualWeekMinutes: 120, adherencePct: 13 },
  goals: { status: "OK", weeklyStudy: null, weeklyQuestions: null, weeklyDays: null, notes: [] },
  edital: { status: "OK", total: 20, completed: 5, studying: 2, revising: 1, notStarted: 12, percentage: 25 },
  disciplines: [{
    disciplineId: DISCIPLINE_ID, name: "Português", mergedNames: [], studyMinutesLast28: 240,
    studyMinutesTotal: 600, sessionsTotal: 10, lastStudyDate: "2026-12-21", simuladosCount: 3,
    simuladoAverage: 70, simuladoFirst: 65, simuladoLast: 72, simuladoEvolutionPp: 7,
    simuladoTrend: null, studyPerformanceStatus: null, editalStatus: null, overdueReviews: 2,
  }],
  contextQuality: {
    level: "MEDIUM",
    signals: { totalSessions: 10, sessionsLast28: 8, simulados: 3, activeReviewItems: 10, hasCycle: true, hasPlan: true, hasGoal: false },
    reasons: ["dados parciais"],
  },
  insights: [{
    id: "insight-1", type: "DISCIPLINE_ATTENTION", priority: "HIGH", disciplineId: DISCIPLINE_ID,
    disciplineName: "Português", period: { key: "all_time", startDate: null, endDate: null },
    evidence: { accuracy: 70 }, message: "Português pede atenção nos simulados.",
  }],
  recommendations: [{
    id: "rec-1", type: "LOW_SIMULADO_PERFORMANCE", priority: "HIGH", disciplineId: DISCIPLINE_ID,
    disciplineName: "Português", period: { key: "all_time", startDate: null, endDate: null },
    evidence: {}, reason: "Analisar os erros dos simulados de Português.",
  }],
  sources: [],
}

const RUNTIME = { timeoutMs: 1000, maxOutputTokens: 500, maxCallsPerHour: 3, maxCallsPerDay: 50, maxCallsPerDayGlobal: 500, pricing: null }
const VALID_ANSWER = { answer: "D1 pede atenção agora; vale revisar os tópicos com mais erros.", refs: ["I1"] }

function deps(steps: FakeStep[], config = RUNTIME) {
  const provider = new FakeMentorLLMProvider(steps)
  return { provider, d: { provider, config, store: new MentorAnalysisMemoryStore(), sleep: async () => undefined } }
}

describe("configuração: o que falta (só nomes)", () => {
  it("sem env, lista todas as pendências de uma vez", () => {
    assert.deepEqual(missingMentorAIConfigVars({}), [
      "MENTOR_AI_ENABLED",
      "MENTOR_AI_API_KEY",
      "MENTOR_AI_MODEL",
      "MENTOR_AI_PILOT_USER_IDS",
    ])
  })

  it("configurado por completo (free tier compatível) → nada falta", () => {
    assert.deepEqual(
      missingMentorAIConfigVars({
        MENTOR_AI_ENABLED: "true",
        MENTOR_AI_BASE_URL: "https://api.groq.com/openai/v1",
        MENTOR_AI_API_KEY: "chave-de-teste",
        MENTOR_AI_MODEL: "modelo-gratuito",
        MENTOR_AI_PILOT_USER_IDS: "11111111-1111-4111-8111-111111111111",
      }),
      [],
    )
  })

  it("base http (local) e piloto inválido aparecem como pendência", () => {
    const missing = missingMentorAIConfigVars({
      MENTOR_AI_ENABLED: "true",
      MENTOR_AI_BASE_URL: "http://localhost:20128/v1",
      MENTOR_AI_API_KEY: "k",
      MENTOR_AI_MODEL: "m",
      MENTOR_AI_PILOT_USER_IDS: "nao-e-uuid",
    })
    assert.deepEqual(missing, ["MENTOR_AI_BASE_URL", "MENTOR_AI_PILOT_USER_IDS"])
  })
})

describe("chat do Mentor (provedor falso)", () => {
  it("responde com contexto do aluno, histórico limitado e fato do sistema", async () => {
    const { d, provider } = deps([FakeMentorLLMProvider.ok(VALID_ANSWER)])
    const r = await generateMentorChatAnswer(
      "u1",
      CONTEXT,
      "O que merece atenção agora?",
      [{ role: "user", content: "Oi" }, { role: "assistant", content: "Olá, como posso ajudar nos estudos?" }],
      d,
    )
    assert.equal(r.status, "OK")
    if (r.status !== "OK") return
    assert.equal(provider.requests.length, 1)
    const sent = must(provider.requests[0]).user
    assert.match(sent, /<dados>/)
    assert.match(sent, /<conversa>/)
    assert.match(sent, /O que merece atenção agora/)
    assert.doesNotMatch(sent, /Concurso secreto/, "nome do concurso não vai ao modelo")
    assert.doesNotMatch(sent, new RegExp(DISCIPLINE_ID), "uuid não vai ao modelo")
    assert.deepEqual(r.facts, ["Português pede atenção nos simulados."])
    assert.ok(r.answer.some((p) => p.kind === "discipline" && p.name === "Português"))
  })

  it("sem provedor configurado → DISABLED, sem fingir resposta", async () => {
    const r = await generateMentorChatAnswer("u1", CONTEXT, "Oi?", [], {
      provider: null,
      config: null,
      store: new MentorAnalysisMemoryStore(),
    })
    assert.equal(r.status, "DISABLED")
  })

  it("pergunta vazia/longa demais ou histórico inválido → não chama o provedor", async () => {
    const { d, provider } = deps([FakeMentorLLMProvider.ok(VALID_ANSWER)])
    assert.equal((await generateMentorChatAnswer("u1", CONTEXT, "  ", [], d)).status, "INVALID_QUESTION")
    assert.equal((await generateMentorChatAnswer("u1", CONTEXT, "a".repeat(1001), [], d)).status, "INVALID_QUESTION")
    assert.equal((await generateMentorChatAnswer("u1", CONTEXT, "Oi?", [{ role: "system", content: "x" }], d)).status, "INVALID_QUESTION")
    assert.equal((await generateMentorChatAnswer("u1", CONTEXT, "Oi?", "não é lista", d)).status, "INVALID_QUESTION")
    assert.equal(provider.requests.length, 0)
  })

  it("histórico é cortado nas últimas mensagens e saneado", () => {
    const history = Array.from({ length: 15 }, (_, i) => ({ role: "user" as const, content: `mensagem ${i}` }))
    const clean = sanitizeChatInput("pergunta", history)
    assert.equal(clean?.history.length, 10)
    assert.equal(clean?.history[0]?.content, "mensagem 5")
    assert.equal(sanitizeChatInput("pergunta", [{ role: "user", content: "a".repeat(1201) }]), null)
  })

  it("resposta com número inventado ou referência inexistente → descartada", async () => {
    const a = deps([FakeMentorLLMProvider.ok({ answer: "Você acertou 72% nos simulados.", refs: ["I1"] })])
    assert.deepEqual(await generateMentorChatAnswer("u1", CONTEXT, "Como estou?", [], a.d), {
      status: "FAILED",
      reason: "INVALID_RESPONSE",
    })
    const b = deps([FakeMentorLLMProvider.ok({ answer: "Vale acompanhar de perto.", refs: ["I99"] })])
    assert.deepEqual(await generateMentorChatAnswer("u1", CONTEXT, "Como estou?", [], b.d), {
      status: "FAILED",
      reason: "INVALID_RESPONSE",
    })
  })

  it("limite compartilhado com a análise: excedente não chama o provedor", async () => {
    const { d, provider } = deps([FakeMentorLLMProvider.ok(VALID_ANSWER)], { ...RUNTIME, maxCallsPerHour: 1 })
    assert.equal((await generateMentorChatAnswer("u1", CONTEXT, "Primeira?", [], d)).status, "OK")
    assert.equal((await generateMentorChatAnswer("u1", CONTEXT, "Segunda?", [], d)).status, "RATE_LIMITED")
    assert.equal(provider.requests.length, 1)
  })

  it("timeout e erro do provedor viram falha tratada", async () => {
    const a = deps([FakeMentorLLMProvider.fail("TIMEOUT")])
    assert.deepEqual(await generateMentorChatAnswer("u1", CONTEXT, "Oi?", [], a.d), { status: "FAILED", reason: "TIMEOUT" })
    const b = deps([FakeMentorLLMProvider.fail("RATE_LIMITED", 429)])
    assert.deepEqual(await generateMentorChatAnswer("u1", CONTEXT, "Oi?", [], b.d), { status: "FAILED", reason: "PROVIDER_ERROR" })
  })
})

describe("wiring do chat", () => {
  const read = (p: string) => readFileSync(p, "utf8")

  it("painel cliente: sem segredo/config, com mensagem honesta e histórico", () => {
    const panel = read("src/features/mentor/components/mentor-chat-panel.tsx")
    assert.match(panel, /^"use client"/)
    assert.doesNotMatch(panel, /mentor-llm\.config|mentor-llm\.runtime|openai-compatible|MENTOR_AI_|NEXT_PUBLIC_/)
    assert.match(panel, /IA não configurada/)
    assert.match(panel, /requestMentorChatAction/)
  })

  it("action: servidor, aluno da sessão, suporte bloqueado, diagnóstico só piloto/admin (A3)", () => {
    const src = read("src/application/mentor-llm/mentor-chat.action.ts")
    assert.match(src, /^"use server"/)
    assert.match(src, /getEffectiveSessionUser\(supabase\)/)
    assert.match(src, /SUPPORT_MODE/)
    // A3: nomes de variáveis só pelo caminho restrito (piloto/admin), nunca
    // a lista crua para qualquer chamador.
    assert.match(src, /mentorAIDiagnosticMissingVars\(viewer\)/)
    assert.doesNotMatch(src, /missingMentorAIConfigVars/)
    assert.doesNotMatch(src, /\.(insert|update|upsert|delete)\(/)
  })

  it("página mostra o chat e não chama o LLM no render", () => {
    const page = read("src/app/(protected)/mentor/page.tsx")
    assert.match(page, /MentorChatPanel/)
    assert.match(page, /getMentorAIStateForSessionUser\(\)/)
    assert.doesNotMatch(page, /requestMentorChatAction|generateMentorChatAnswer|generateMentorAnalysis/)
  })

  it(".env.example: só nomes do Mentor, nenhuma variável pública", () => {
    const example = read(".env.example")
    assert.match(example, /MENTOR_AI_API_KEY=/)
    assert.doesNotMatch(example, /^NEXT_PUBLIC_/m)
  })
})
