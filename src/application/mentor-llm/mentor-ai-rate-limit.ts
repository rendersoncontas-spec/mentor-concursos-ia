import type { MentorAnalysisMemoryStore, MentorCallPermit } from "./mentor-analysis.service"

/**
 * A3 (segurança) — tetos da IA do Mentor persistentes.
 *
 * Antes os tetos (aluno/hora, aluno/dia, global/dia) viviam só na memória
 * do processo: cada instância tinha o próprio contador, um restart zerava
 * tudo e o teto global de custo valia por instância. Agora a fonte
 * principal é o contador no banco (RPC mentor_ai_take_call, migração
 * supabase/migrations/20261222_a3_mentor_ai_rate_limit.sql): conferir +
 * incrementar é atômico entre instâncias e negar não consome cota.
 *
 * FALLBACK HONESTO: enquanto a migração não for aplicada (RPC ausente,
 * PGRST202) — ou se o contador responder erro/formato inesperado — vale o
 * contador em memória atual (MentorAnalysisMemoryStore.takeCall), por
 * instância. A IA não quebra com a tabela ausente e nunca fica sem teto;
 * só o alcance do teto global é menor até a migração ser aplicada. Uma
 * NEGATIVA do contador persistente nunca cai para a memória (seria furar
 * o teto); o fallback só entra quando o contador não respondeu.
 *
 * SOMENTE SERVIDOR: importado pelas Server Actions/serviços do Mentor.
 * Nenhuma chave, modelo ou endpoint passa por aqui.
 */

export const MENTOR_AI_RATE_LIMIT_RPC = "mentor_ai_take_call"

export interface MentorAIRateLimits {
  maxCallsPerHour: number
  maxCallsPerDay: number
  maxCallsPerDayGlobal: number
}

export interface MentorAIRateLimitInput {
  userId: string
  nowMs: number
  limits: MentorAIRateLimits
}

/**
 * Porta do contador persistente. null = indisponível (migração não
 * aplicada ou resposta inválida) → quem chama usa o fallback em memória.
 * Uma permissão/negativa devolvida é definitiva.
 */
export interface MentorAIRateLimitRepository {
  takeCall(input: MentorAIRateLimitInput): Promise<MentorCallPermit | null>
}

export type MentorAIRateLimitSource = "persistent" | "memory"

/**
 * Pede uma vaga nos tetos: persistente quando disponível, memória como
 * fallback documentado. `source` é só para teste/observabilidade interna —
 * não vai para a tela nem para o log com dados do aluno.
 */
export async function takeMentorAICall(args: {
  input: MentorAIRateLimitInput
  repository: MentorAIRateLimitRepository | null | undefined
  memory: MentorAnalysisMemoryStore
}): Promise<MentorCallPermit & { source: MentorAIRateLimitSource }> {
  if (args.repository) {
    try {
      const permit = await args.repository.takeCall(args.input)
      if (permit) return { ...permit, source: "persistent" }
    } catch {
      // Contador indisponível: cai para a memória abaixo (nunca sem teto).
    }
  }
  const permit = args.memory.takeCall(args.input.userId, args.input.nowMs, args.input.limits)
  return { ...permit, source: "memory" }
}

/** Cliente mínimo da RPC (estrutural: o SupabaseClient do servidor serve). */
export interface MentorAIRateLimitRpcClient {
  rpc(
    fn: string,
    args: Record<string, number>,
  ): PromiseLike<{ data: unknown; error: { code?: string } | null }>
}

/** Valida a resposta da RPC; qualquer formato inesperado vira null (fallback). */
export function parseMentorAIRateLimitRpcResult(data: unknown): MentorCallPermit | null {
  const row = Array.isArray(data) ? data[0] : data
  if (!row || typeof row !== "object") return null
  const { allowed, retry_after_seconds: retryAfterSeconds, scope } = row as {
    allowed?: unknown
    retry_after_seconds?: unknown
    scope?: unknown
  }
  if (allowed === true) return { ok: true }
  if (allowed !== false) return null
  if (scope !== "HOUR" && scope !== "DAY" && scope !== "GLOBAL") return null
  if (typeof retryAfterSeconds !== "number" || !Number.isFinite(retryAfterSeconds)) return null
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterSeconds)), scope }
}

/**
 * Adapter Supabase do contador. A identidade NÃO vai como parâmetro: a RPC
 * usa auth.uid() do JWT da sessão (ninguém consome a cota de outro aluno)
 * e a janela é o relógio do banco. Só os tetos configurados no servidor
 * são enviados. Erro qualquer (incl. PGRST202, RPC ainda não criada pela
 * migração) devolve null → fallback em memória, sem quebrar a IA.
 */
export function createSupabaseMentorAIRateLimitRepository(
  client: MentorAIRateLimitRpcClient,
): MentorAIRateLimitRepository {
  return {
    async takeCall({ limits }) {
      try {
        const { data, error } = await client.rpc(MENTOR_AI_RATE_LIMIT_RPC, {
          p_max_per_hour: limits.maxCallsPerHour,
          p_max_per_day: limits.maxCallsPerDay,
          p_max_per_day_global: limits.maxCallsPerDayGlobal,
        })
        if (error) return null
        return parseMentorAIRateLimitRpcResult(data)
      } catch {
        return null
      }
    },
  }
}
