/**
 * A2 (Frente 3) — escrita CAS de `user_targets.main_study_source`.
 *
 * Meta do concurso e `customEdital` (tópicos) moram no MESMO JSON gravado
 * inteiro. Sem trava, duas abas fazem lost update silencioso: a segunda
 * grava por cima da primeira e apaga a mudança dela sem nenhum erro.
 *
 * Correção sem migração: compare-and-swap sobre o valor lido. O UPDATE só
 * acontece se `main_study_source` ainda for exatamente o texto lido
 * (`.eq("main_study_source", rawRead)`, ou `.is(..., null)` quando vazio)
 * e o sucesso exige linha afetada (`.select("id")`). Se outra aba gravou
 * no meio, 0 linhas voltam: relê e reaplica a mudança pontual sobre o
 * valor novo (até `maxAttempts`), preservando o que a outra aba fez.
 * Persistindo o conflito, erro honesto pedindo recarregar — nunca
 * sobrescreve a outra aba em silêncio.
 *
 * JSON corrompido (`parseMainStudySource` inválido) bloqueia a escrita
 * antes de qualquer UPDATE: o conteúdo original fica intacto no banco
 * para recuperação, em vez de virar `{}` e apagar meta + tópicos.
 *
 * O formato do JSON não muda (compatível com os dados existentes e com
 * quem lê os tópicos: sessões/revisões/dashboard).
 */

import { type SupabaseClient } from "@supabase/supabase-js"

import {
  parseMainStudySource,
  type MainStudySourceParsed,
} from "@/application/edital/edital-topics"

export const MAIN_STUDY_SOURCE_CORRUPTED_ERROR =
  "Os dados do concurso estão corrompidos. Nada foi salvo para não apagar seu edital. Recarregue a página e, se continuar, procure suporte."

export const MAIN_STUDY_SOURCE_CONFLICT_ERROR =
  "Este concurso foi alterado em outra aba. Recarregue a página e tente novamente — nada foi sobrescrito."

/** `true` quando existe conteúdo mas ele não é um JSON-objeto válido. */
export function isMainStudySourceCorrupted(raw: unknown): boolean {
  return !parseMainStudySource(raw).valid
}

export type MainStudySourceMutation<R> =
  | {
      kind: "write"
      /** Meta completo a gravar (já mesclado sobre o valor relido). */
      meta: Record<string, unknown>
      /** Colunas extras gravadas no MESMO UPDATE (ex.: `is_active`). */
      extra?: Record<string, unknown> | undefined
      result: R
    }
  | { kind: "error"; error: string }

export type MainStudySourceCasOutcome<R> =
  | { status: "ok"; result: R; attempts: number }
  | { status: "not-found" }
  | { status: "corrupted" }
  | { status: "conflict"; attempts: number }
  | { status: "rejected"; error: string }
  | { status: "error"; error: unknown }

export interface MainStudySourceCasDeps<Row extends { main_study_source: unknown }, R> {
  /** Relê a linha do concurso (chamado de novo a cada tentativa). */
  read: () => Promise<{ row: Row | null; error?: unknown }>
  /**
   * UPDATE condicionado ao valor lido. Deve devolver quantas linhas foram
   * afetadas: 0 = outra aba gravou no meio (conflito), >= 1 = gravou.
   */
  write: (args: {
    row: Row
    rawRead: string | null
    nextRaw: string
    extra?: Record<string, unknown>
  }) => Promise<{ rows: number; error?: unknown }>
  /**
   * Mudança pontual reaplicável: recebe o valor FRESCO a cada tentativa e
   * devolve a meta mesclada sobre ele. Não pode capturar a meta da
   * primeira leitura — é isso que preserva a mudança da outra aba.
   */
  mutate: (args: {
    row: Row
    parsed: MainStudySourceParsed
    attempt: number
  }) => MainStudySourceMutation<R>
  maxAttempts?: number
}

const DEFAULT_MAX_ATTEMPTS = 3

export async function mutateMainStudySourceCas<Row extends { main_study_source: unknown }, R>(
  deps: MainStudySourceCasDeps<Row, R>,
): Promise<MainStudySourceCasOutcome<R>> {
  const maxAttempts = Math.max(1, deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const { row, error: readError } = await deps.read()
    if (readError) return { status: "error", error: readError }
    if (!row) return { status: "not-found" }

    const rawRead = row.main_study_source
    // A coluna é texto: só `string | null` admite CAS exato. Qualquer
    // outro formato é tratado como corrompido (nunca sobrescrever).
    if (rawRead !== null && rawRead !== undefined && typeof rawRead !== "string") {
      return { status: "corrupted" }
    }

    const parsed = parseMainStudySource(rawRead)
    if (!parsed.valid) return { status: "corrupted" }

    const mutation = deps.mutate({ row, parsed, attempt })
    if (mutation.kind === "error") return { status: "rejected", error: mutation.error }

    const { rows, error: writeError } = await deps.write({
      row,
      rawRead: typeof rawRead === "string" ? rawRead : null,
      nextRaw: JSON.stringify(mutation.meta),
      ...(mutation.extra ? { extra: mutation.extra } : {}),
    })
    if (writeError) return { status: "error", error: writeError }
    // Sucesso só com linha afetada: 0 linhas = conflito, reler/reaplicar.
    if (rows >= 1) return { status: "ok", result: mutation.result, attempts: attempt + 1 }
  }

  return { status: "conflict", attempts: maxAttempts }
}

/**
 * UPDATE CAS no Supabase: só grava se `main_study_source` ainda for o
 * valor lido. Devolve as linhas afetadas via `.select("id")`.
 */
export async function casWriteMainStudySource(
  supabase: SupabaseClient,
  args: {
    targetId: string
    userId: string
    rawRead: string | null
    nextRaw: string
    extra?: Record<string, unknown> | undefined
  },
): Promise<{ rows: number; error?: unknown }> {
  const base = supabase
    .from("user_targets")
    .update({ ...(args.extra ?? {}), main_study_source: args.nextRaw })
    .eq("id", args.targetId)
    .eq("user_id", args.userId)
  const conditioned =
    args.rawRead === null
      ? base.is("main_study_source", null)
      : base.eq("main_study_source", args.rawRead)
  const { data, error } = await conditioned.select("id")
  if (error) return { rows: 0, error }
  return { rows: data?.length ?? 0 }
}
