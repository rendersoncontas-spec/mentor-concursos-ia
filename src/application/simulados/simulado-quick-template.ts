import type {
  SimuladoRecord,
  SimuladoRecordSource,
  SimuladoScoringRule,
} from "@/domain/simulados/types"

/**
 * Lançamento rápido ("em 30s"): estrutura reaproveitada do ÚLTIMO simulado
 * do próprio aluno — qualquer concurso, banca e fonte, sem padrão assumido
 * (nada de concurso/banca preferidos: o que vale é o que ele registrou).
 *
 * Só a estrutura viaja: nome, concurso, cargo, fonte, banca, regra de
 * pontuação, matérias com questões e pesos, nota máxima e de corte.
 * Resultado NÃO viaja: acertos e brancos nascem zerados para ele preencher,
 * a data nasce hoje (editável) e tempo/observações nascem vazios.
 * Sem simulado anterior, devolve null — nenhum dado é inventado.
 */
export interface SimuladoQuickTemplate {
  name: string
  examName: string
  roleName: string
  simuladoDate: string
  source: SimuladoRecordSource
  sourceCustom: string
  examBoard: string
  examBoardCustom: string
  scoringRule: SimuladoScoringRule
  penaltyScore: number | null
  penaltyPerWrong: number | null
  maxScore: number | null
  cutoffScore: number | null
  entryMode: "GERAL" | "DETALHADO"
  totalQuestions: number
  subjects: {
    disciplineId: string | null
    disciplineName: string
    questionsCount: number
    weight: number
  }[]
}

export function buildSimuladoQuickTemplate(
  last: SimuladoRecord | null | undefined,
  todayKey: string,
): SimuladoQuickTemplate | null {
  if (!last) return null
  return {
    name: last.name,
    examName: last.examName || "",
    roleName: last.roleName || "",
    simuladoDate: todayKey,
    source: last.source,
    sourceCustom: last.sourceCustom || "",
    examBoard: last.exam_board || "",
    examBoardCustom: last.exam_board_custom || "",
    scoringRule: last.scoringRule,
    penaltyScore:
      last.scoringRule === "PENALIZACAO" || last.scoringRule === "PERSONALIZADO"
        ? last.penaltyScore
        : null,
    penaltyPerWrong: last.penaltyPerWrong ?? null,
    maxScore: last.maxScore ?? null,
    cutoffScore: last.cutoffScore ?? null,
    entryMode: last.subjects.length > 0 ? "DETALHADO" : "GERAL",
    totalQuestions: last.totalQuestions,
    subjects: last.subjects.map((subject) => ({
      disciplineId: subject.disciplineId,
      disciplineName: subject.disciplineName,
      questionsCount: subject.questionsCount,
      weight: subject.weight ?? 1,
    })),
  }
}
