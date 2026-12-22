/**
 * A3 — rate limit de e-mail transacional (camada em memória).
 *
 * Janela deslizante por chave (usuário e/ou destinatário). As chaves são
 * guardadas só como hash SHA-256: o mapa em memória nunca contém e-mail
 * nem user id em texto puro. O mapa é podado (entradas expiradas saem) e
 * tem teto de chaves, para não virar vazamento de memória com chaves
 * arbitrárias.
 *
 * Limitação conhecida: memória é por instância do servidor (serverless
 * pode ter várias). A camada durável é a RPC
 * consume_email_rate_limit da migração
 * supabase/migrations/20261222_a3_email_rate_limit.sql, chamada pela
 * Server Action quando disponível; sem ela (migração não aplicada),
 * este limitador é o fallback — ainda barra rajada na mesma instância,
 * mas não soma entre instâncias.
 */

import { createHash } from "node:crypto"

export interface RateLimitRule {
  maxAttempts: number
  windowMs: number
}

export interface EmailRateLimiter {
  /** Registra a tentativa se dentro do limite; false = bloqueado. */
  tryConsume(key: string, rule: RateLimitRule): boolean
  /** Como tryConsume, mas só registra se TODAS as regras permitirem. */
  tryConsumeAll(key: string, rules: readonly RateLimitRule[]): boolean
  /** Quantas chaves vivas existem (para teste/observabilidade sem PII). */
  size(): number
}

const MAX_TRACKED_KEYS = 10_000

export function hashRateLimitKey(key: string): string {
  return createHash("sha256").update(key).digest("hex")
}

export function createEmailRateLimiter(now: () => number = Date.now): EmailRateLimiter {
  const attemptsByKey = new Map<string, number[]>()

  function prune(currentTime: number, windowMs: number): void {
    for (const [key, timestamps] of attemptsByKey) {
      const recent = timestamps.filter((t) => currentTime - t < windowMs)
      if (recent.length === 0) attemptsByKey.delete(key)
      else if (recent.length !== timestamps.length) attemptsByKey.set(key, recent)
    }
  }

  function tryConsumeAll(key: string, rules: readonly RateLimitRule[]): boolean {
    if (rules.length === 0) return true
    const currentTime = now()
    const hashedKey = hashRateLimitKey(key)
    const widestWindowMs = Math.max(...rules.map((rule) => rule.windowMs))
    const timestamps = (attemptsByKey.get(hashedKey) ?? []).filter(
      (t) => currentTime - t < widestWindowMs,
    )
    for (const rule of rules) {
      const inWindow = timestamps.filter((t) => currentTime - t < rule.windowMs).length
      if (inWindow >= rule.maxAttempts) {
        attemptsByKey.set(hashedKey, timestamps)
        return false
      }
    }
    timestamps.push(currentTime)
    attemptsByKey.set(hashedKey, timestamps)
    if (attemptsByKey.size > MAX_TRACKED_KEYS) {
      // Poda com a maior janela conhecida (1h) para não apagar a
      // contagem horária de destinatários ao podar por outra regra.
      prune(currentTime, Math.max(widestWindowMs, 60 * 60 * 1000))
      // Ainda acima do teto (rajada de chaves novas): descarta as mais
      // antigas em vez de crescer sem limite.
      while (attemptsByKey.size > MAX_TRACKED_KEYS) {
        const oldest = attemptsByKey.keys().next().value
        if (oldest === undefined) break
        attemptsByKey.delete(oldest)
      }
    }
    return true
  }

  return {
    tryConsume(key: string, rule: RateLimitRule): boolean {
      return tryConsumeAll(key, [rule])
    },
    tryConsumeAll,
    size(): number {
      return attemptsByKey.size
    },
  }
}

/** Limitador compartilhado do processo (fallback em memória). */
export const sharedEmailRateLimiter = createEmailRateLimiter()

/** Regras por categoria disparável pelo próprio usuário (Server Actions). */
export const EMAIL_ACTION_RATE_LIMITS = {
  test: { maxAttempts: 3, windowMs: 10 * 60 * 1000 },
  welcome: { maxAttempts: 2, windowMs: 60 * 60 * 1000 },
} as const satisfies Record<string, RateLimitRule>

/** Pedidos de troca de e-mail (disparam confirmação para o endereço novo). */
export const EMAIL_CHANGE_RATE_LIMIT: RateLimitRule = { maxAttempts: 3, windowMs: 10 * 60 * 1000 }

/** Regras por destinatário no serviço de envio (todas as categorias). */
export const EMAIL_RECIPIENT_RATE_LIMITS: readonly RateLimitRule[] = [
  { maxAttempts: 5, windowMs: 60 * 1000 },
  { maxAttempts: 30, windowMs: 60 * 60 * 1000 },
]
