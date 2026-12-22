import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import type { StudentMentorContext } from "@/domain/mentor/student-mentor-context"
import { FakeMentorLLMProvider } from "@/lib/testing/fake-mentor-llm-provider"
import { pilotScenario } from "@/lib/testing/mentor-pilot-scenarios"
import { must } from "@/lib/testing/must"

import {
  createSupabaseMentorAIRateLimitRepository,
  MENTOR_AI_RATE_LIMIT_RPC,
  parseMentorAIRateLimitRpcResult,
  takeMentorAICall,
  type MentorAIRateLimitInput,
  type MentorAIRateLimitRepository,
  type MentorAIRateLimitRpcClient,
} from "./mentor-ai-rate-limit"
import {
  generateMentorAnalysis,
  MentorAnalysisMemoryStore,
  type MentorCallPermit,
  type MentorLLMRuntimeConfig,
} from "./mentor-analysis.service"
import { generateMentorChatAnswer } from "./mentor-chat.service"
import { buildMentorLLMInput } from "./mentor-llm-input"
import {
  canSeeMentorAIDiagnostic,
  mentorAIDiagnosticMissingVars,
  missingMentorAIConfigVars,
} from "./mentor-llm.config"
import { getMentorAIAccess, getMentorLLMRuntime, isMentorAIEnabled } from "./mentor-llm.runtime"

// A3 (segurança) — tetos persistentes da IA + diagnóstico restrito.
// Tudo com provedor/repositório FALSOS: nenhuma rede, nenhum banco.

const PILOT = "11111111-1111-4111-8111-111111111111"
const COMMON = "22222222-2222-4222-8222-222222222222"
const LIMITS = { maxCallsPerHour: 1, maxCallsPerDay: 12, maxCallsPerDayGlobal: 60 }
const CFG: MentorLLMRuntimeConfig = {
  timeoutMs: 1000,
  maxOutputTokens: 500,
  maxCallsPerHour: 4,
  maxCallsPerDay: 12,
  maxCallsPerDayGlobal: 60,
  pricing: null,
}
const HIGH = pilotScenario("high").build()
const NOW = 1_800_000_000_000

function input(userId = PILOT): MentorAIRateLimitInput {
  return { userId, nowMs: NOW, limits: LIMITS }
}

/** Repositório falso que simula o contador no banco (janela já cheia etc.). */
function fakeRepository(answers: (MentorCallPermit | null)[]) {
  const calls: MentorAIRateLimitInput[] = []
  const repository: MentorAIRateLimitRepository = {
    async takeCall(received) {
      calls.push(received)
      return answers[calls.length - 1] ?? null
    },
  }
  return { repository, calls }
}

function validAnalysis(ctx: StudentMentorContext) {
  const { input: llmInput } = buildMentorLLMInput(ctx)
  const i1 = must(llmInput.insights[0]).ref
  const cand = must(llmInput.candidates[0])
  return {
    summary: "Seu momento mostra consistência e um ponto que pede cuidado.",
    summaryRefs: [i1],
    highlights: [{ insightRef: i1, kind: "INTERPRETATION", text: "Bom ritmo de estudo na semana." }],
    attentionPoints: [],
    recommendations: [
      { id: "rec-1", candidateId: cand.ref, title: "Próximo passo", explanation: "Pode ajudar priorizar este ponto.", evidenceIds: [cand.ref, i1] },
    ],
    confidence: "medium",
    insufficientData: false,
  }
}

describe("A3 — limite persistente (mock do repositório)", () => {
  it("permissão e negativa vêm do contador persistente; memória não é tocada", async () => {
    const memory = new MentorAnalysisMemoryStore()
    const { repository, calls } = fakeRepository([
      { ok: true },
      { ok: false, retryAfterSeconds: 600, scope: "HOUR" },
    ])
    assert.deepEqual(await takeMentorAICall({ input: input(), repository, memory }), { ok: true, source: "persistent" })
    // A negativa persistente é definitiva: não cai para a memória (que
    // permitiria) nem consome cota nela.
    assert.deepEqual(await takeMentorAICall({ input: input(), repository, memory }), {
      ok: false,
      retryAfterSeconds: 600,
      scope: "HOUR",
      source: "persistent",
    })
    assert.equal(calls.length, 2)
    assert.deepEqual(must(calls[0]).limits, LIMITS)
    assert.equal(memory.calls.size, 0)
    assert.equal(memory.globalCalls.length, 0)
  })

  it("chat respeita o teto persistente: excedente não chama o provedor", async () => {
    const provider = new FakeMentorLLMProvider([
      FakeMentorLLMProvider.ok({ answer: "Vale revisar os tópicos com mais erros.", refs: ["I1"] }),
    ])
    const memory = new MentorAnalysisMemoryStore()
    const { repository } = fakeRepository([{ ok: true }, { ok: false, retryAfterSeconds: 3600, scope: "GLOBAL" }])
    const deps = { provider, config: CFG, store: memory, rateLimitRepository: repository, sleep: async () => undefined }
    assert.equal((await generateMentorChatAnswer(PILOT, HIGH, "O que merece atenção?", [], deps)).status, "OK")
    const denied = await generateMentorChatAnswer(PILOT, HIGH, "E agora?", [], deps)
    assert.deepEqual(denied, { status: "RATE_LIMITED", retryAfterSeconds: 3600, scope: "GLOBAL" })
    assert.equal(provider.requests.length, 1)
    assert.equal(memory.calls.size, 0, "contador persistente é a fonte; memória intacta")
  })

  it("análise simultânea idêntica com contador assíncrono: uma ida ao provedor, uma cota", async () => {
    const provider = new FakeMentorLLMProvider([{ text: JSON.stringify(validAnalysis(HIGH)), delayMs: 20 }])
    const { repository, calls } = fakeRepository([{ ok: true }])
    const deps = {
      provider,
      config: CFG,
      store: new MentorAnalysisMemoryStore(),
      rateLimitRepository: repository,
      sleep: async () => undefined,
    }
    const [a, b] = await Promise.all([
      generateMentorAnalysis(PILOT, HIGH, deps),
      generateMentorAnalysis(PILOT, HIGH, deps),
    ])
    assert.equal(a.status, "OK")
    assert.equal(b.status, "OK")
    assert.equal(provider.requests.length, 1)
    assert.equal(calls.length, 1, "dedupe antes de pedir cota: a segunda não consome")
  })
})

describe("A3 — fallback sem a tabela/RPC (migração não aplicada)", () => {
  it("repositório indisponível (null) → memória atual impõe o teto por instância", async () => {
    const memory = new MentorAnalysisMemoryStore()
    const { repository } = fakeRepository([null, null])
    assert.deepEqual(await takeMentorAICall({ input: input(), repository, memory }), { ok: true, source: "memory" })
    const denied = await takeMentorAICall({ input: input(), repository, memory })
    assert.equal(denied.ok, false)
    assert.equal(denied.source, "memory")
    if (!denied.ok) assert.equal(denied.scope, "HOUR")
  })

  it("repositório que lança → memória, nunca sem teto nem exceção para a tela", async () => {
    const memory = new MentorAnalysisMemoryStore()
    const repository: MentorAIRateLimitRepository = {
      async takeCall() {
        throw new Error("banco fora do ar")
      },
    }
    assert.deepEqual(await takeMentorAICall({ input: input(), repository, memory }), { ok: true, source: "memory" })
    assert.deepEqual(await takeMentorAICall({ input: input(), repository: null, memory }), {
      ok: false,
      retryAfterSeconds: 3600,
      scope: "HOUR",
      source: "memory",
    })
  })

  it("adapter Supabase: RPC ausente (PGRST202) e formato inesperado viram null; identidade não vai como parâmetro", async () => {
    const seen: { fn: string; args: Record<string, number> }[] = []
    const client: MentorAIRateLimitRpcClient = {
      async rpc(fn, args) {
        seen.push({ fn, args })
        return { data: null, error: { code: "PGRST202" } }
      },
    }
    const repository = createSupabaseMentorAIRateLimitRepository(client)
    assert.equal(await repository.takeCall(input()), null)
    assert.equal(must(seen[0]).fn, MENTOR_AI_RATE_LIMIT_RPC)
    assert.deepEqual(must(seen[0]).args, {
      p_max_per_hour: LIMITS.maxCallsPerHour,
      p_max_per_day: LIMITS.maxCallsPerDay,
      p_max_per_day_global: LIMITS.maxCallsPerDayGlobal,
    })
    assert.doesNotMatch(JSON.stringify(seen), new RegExp(PILOT), "uuid do aluno não vai à RPC: vale auth.uid()")

    // Com a RPC presente, o mesmo adapter devolve permissão/negativa.
    const present: MentorAIRateLimitRpcClient = {
      async rpc() {
        return { data: [{ allowed: false, retry_after_seconds: 42, scope: "DAY" }], error: null }
      },
    }
    assert.deepEqual(await createSupabaseMentorAIRateLimitRepository(present).takeCall(input()), {
      ok: false,
      retryAfterSeconds: 42,
      scope: "DAY",
    })
    assert.deepEqual(parseMentorAIRateLimitRpcResult([{ allowed: true, retry_after_seconds: 0, scope: null }]), { ok: true })
    assert.equal(parseMentorAIRateLimitRpcResult([{ allowed: "sim" }]), null)
    assert.equal(parseMentorAIRateLimitRpcResult(null), null)
    assert.equal(parseMentorAIRateLimitRpcResult([{ allowed: false, retry_after_seconds: 10, scope: "SEMANA" }]), null)
  })
})

describe("A3 — diagnóstico sem nomes de variáveis para quem não é piloto/admin", () => {
  const env = { MENTOR_AI_PILOT_USER_IDS: PILOT }

  it("não autenticado, usuário comum, moderador e modo suporte: lista vazia", () => {
    assert.deepEqual(mentorAIDiagnosticMissingVars(null, env), [])
    assert.deepEqual(mentorAIDiagnosticMissingVars({ id: COMMON, role: "user", isSupportMode: false }, env), [])
    assert.deepEqual(mentorAIDiagnosticMissingVars({ id: COMMON, role: "moderator", isSupportMode: false }, env), [])
    assert.deepEqual(mentorAIDiagnosticMissingVars({ id: PILOT, role: "user", isSupportMode: true }, env), [])
    assert.deepEqual(mentorAIDiagnosticMissingVars({ id: COMMON, role: "admin", isSupportMode: true }, env), [])
    const exposed = JSON.stringify(mentorAIDiagnosticMissingVars({ id: COMMON, role: "user", isSupportMode: false }, {}))
    assert.doesNotMatch(exposed, /MENTOR_AI_/)
  })

  it("piloto da allowlist e admin autenticados veem os nomes (nunca valores)", () => {
    const forPilot = mentorAIDiagnosticMissingVars({ id: PILOT, role: "user", isSupportMode: false }, env)
    assert.deepEqual(forPilot, ["MENTOR_AI_ENABLED", "MENTOR_AI_API_KEY", "MENTOR_AI_MODEL"])
    assert.deepEqual(mentorAIDiagnosticMissingVars({ id: COMMON, role: "admin", isSupportMode: false }, {}), missingMentorAIConfigVars({}))
    assert.equal(canSeeMentorAIDiagnostic({ id: PILOT.toUpperCase(), isSupportMode: false }, env), true)
    assert.equal(canSeeMentorAIDiagnostic({ id: COMMON, role: "user", isSupportMode: false }, env), false)
  })
})

describe("A3 — IA desligada continua desligada", () => {
  it("sem configuração: sem runtime, sem acesso, diagnóstico genérico e chat DISABLED sem nomes", async () => {
    assert.equal(getMentorLLMRuntime({}), null)
    assert.equal(isMentorAIEnabled({}), false)
    assert.deepEqual(getMentorAIAccess({ id: PILOT, isSupportMode: false }, {}), { allowed: false, reason: "FLAG_OFF" })
    assert.deepEqual(mentorAIDiagnosticMissingVars({ id: COMMON, role: "user", isSupportMode: false }, {}), [])
    const chat = await generateMentorChatAnswer(PILOT, HIGH, "Oi?", [], {
      provider: null,
      config: null,
      store: new MentorAnalysisMemoryStore(),
    })
    assert.deepEqual(chat, { status: "DISABLED", missing: [] })
  })
})

describe("A3 — wiring e migração escrita (não aplicada)", () => {
  const read = (p: string) => readFileSync(p, "utf8")

  it("tela/action só expõem diagnóstico pelo caminho restrito e injetam o contador", () => {
    const availability = read("src/application/mentor-llm/mentor-ai-availability.ts")
    assert.match(availability, /mentorAIDiagnosticMissingVars\(viewer\)/)
    assert.doesNotMatch(availability, /missing: missingMentorAIConfigVars/)
    const chatAction = read("src/application/mentor-llm/mentor-chat.action.ts")
    assert.match(chatAction, /mentorAIDiagnosticMissingVars\(viewer\)/)
    assert.doesNotMatch(chatAction, /missingMentorAIConfigVars/)
    assert.match(chatAction, /rateLimitRepository: createSupabaseMentorAIRateLimitRepository\(supabase\)/)
    const analysisAction = read("src/application/mentor-llm/mentor-analysis.action.ts")
    assert.match(analysisAction, /rateLimitRepository: createSupabaseMentorAIRateLimitRepository\(supabase\)/)
    const panel = read("src/features/mentor/components/mentor-chat-panel.tsx")
    assert.match(panel, /IA não configurada/)
    assert.doesNotMatch(panel, /MENTOR_AI_/)
  })

  it("migração: contador com RLS/ownership, RPC atômica por auth.uid(), sem escrita direta", () => {
    const sql = read("supabase/migrations/20261222_a3_mentor_ai_rate_limit.sql")
    assert.match(sql, /create table if not exists public\.mentor_ai_rate_limit_counters/)
    assert.match(sql, /enable row level security/)
    assert.match(sql, /for select using \(user_id = auth\.uid\(\)\)/)
    assert.match(sql, new RegExp(`create or replace function public\\.${MENTOR_AI_RATE_LIMIT_RPC}\\(`))
    assert.match(sql, /security definer/)
    assert.match(sql, /set search_path = ''/)
    assert.match(sql, /v_user_id uuid := auth\.uid\(\)/)
    assert.match(sql, /pg_advisory_xact_lock/)
    assert.match(sql, /on conflict \(subject_key, window_kind, window_start\) do update/)
    assert.match(sql, /revoke all on public\.mentor_ai_rate_limit_counters from public, anon, authenticated/)
    assert.match(sql, /grant select on public\.mentor_ai_rate_limit_counters to authenticated/)
    assert.doesNotMatch(sql, /grant (insert|update|delete)[^;]*mentor_ai_rate_limit_counters/i)
    assert.match(sql, /grant execute on function public\.mentor_ai_take_call\(integer, integer, integer\) to authenticated/)
    assert.match(sql, /NÃO APLICAR automaticamente/)
  })
})
