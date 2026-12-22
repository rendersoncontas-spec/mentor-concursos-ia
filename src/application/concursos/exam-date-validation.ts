/**
 * P2-9 — validação única da data da prova (pura, sem banco e sem rede).
 *
 * Regra (frontend e server action usam ESTA função):
 * - campo vazio é válido (data é opcional) e normaliza para `null`;
 * - formato precisa ser uma data de calendário real "YYYY-MM-DD"
 *   ("2027-02-30" é inválida, não vira março);
 * - data anterior a HOJE em America/Sao_Paulo não salva como prova futura:
 *   erro claro pedindo data a partir de hoje ou campo em branco;
 * - EXCEÇÃO documentada: editar um concurso cuja data JÁ passou mantendo a
 *   MESMA data não trava a edição dos outros campos (nome, local etc.). A
 *   data antiga permanece como registro histórico (o cartão mostra "Prova
 *   realizada"); trocá-la por outra data passada continua bloqueado.
 * - prova HOJE é válida.
 *
 * A comparação é entre chaves "YYYY-MM-DD" (lexicográfica = cronológica),
 * com "hoje" resolvido no fuso de negócio — nunca no fuso do runtime
 * (UTC em produção) nem no fuso do aparelho do aluno.
 */

import { formatDayLabel, todayKeyInSaoPaulo } from "@/lib/sao-paulo"

export type ExamDateValidation =
  | { ok: true; examDate: string | null }
  | { ok: false; error: string }

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** true somente para "YYYY-MM-DD" que existe no calendário. */
export function isRealDateKey(value: string): boolean {
  const match = DATE_KEY_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  // Meio-dia UTC: truque de calendário já usado em src/lib/sao-paulo.ts.
  const probe = new Date(Date.UTC(year, month - 1, day, 12, 0, 0))
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

export function validateExamDateInput(input: {
  /** Valor vindo do formulário/action; vazio limpa a data. */
  examDate: string | null | undefined
  /** Data já salva do concurso em edição (exceção da data inalterada). */
  existingExamDate?: string | null | undefined
  /** Injetável para teste; padrão: hoje em America/Sao_Paulo. */
  todayKey?: string
}): ExamDateValidation {
  const raw = typeof input.examDate === "string" ? input.examDate.trim() : ""
  if (raw === "") return { ok: true, examDate: null }

  if (!isRealDateKey(raw)) {
    return { ok: false, error: "Data da prova inválida. Informe uma data válida ou deixe o campo em branco." }
  }

  const todayKey = input.todayKey ?? todayKeyInSaoPaulo()
  if (raw < todayKey) {
    const existing =
      typeof input.existingExamDate === "string" ? input.existingExamDate.trim() : ""
    if (existing !== "" && existing === raw) {
      // Edição sem mexer na data que já passou: não trava os outros campos.
      return { ok: true, examDate: raw }
    }
    return {
      ok: false,
      error: `A data da prova já passou. Escolha uma data a partir de hoje (${formatDayLabel(todayKey)}) ou deixe o campo em branco.`,
    }
  }

  return { ok: true, examDate: raw }
}
