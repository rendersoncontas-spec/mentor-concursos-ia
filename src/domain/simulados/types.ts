// ============================================================================
// Tipos do módulo Simulados (Mentor Concursos IA)
// ============================================================================

export type SimuladoMode =
  | "COMPLETO"
  | "DISCIPLINA"
  | "MATERIA"
  | "TOPICO"
  | "REVISAO"
  | "ERROS"
  | "PERSONALIZADO"
  | "RAPIDO"
  | "DESAFIO"
  | "ADAPTATIVO"

export type DifficultyFilter = "TODAS" | "FACIL" | "MEDIA" | "DIFICIL" | "ADAPTATIVO"

export type SimuladoStatus = "CONFIG" | "IN_PROGRESS" | "FINISHED" | "CANCELED"

export type ScoreBand = "EXCELENTE" | "BOM" | "REGULAR" | "BAIXO"

export interface SimuladoAlternative {
  label: string
  text: string
}

/** Questão pronta para o player (sem gabarito). */
export interface PlayerQuestion {
  id: string
  orderIndex: number
  statement: string
  alternatives: SimuladoAlternative[] | null
  isCertoErrado: boolean
  disciplineId: string
  disciplineName: string
  topicName: string | null
  difficultyLabel: string | null
}

/** Configuração pedida pelo usuário ao criar o simulado. */
export interface SimuladoConfigInput {
  name: string
  examName: string | null
  roleName: string | null
  examBoard?: string | null
  mode: SimuladoMode
  total: number
  disciplineIds: string[]
  /** Distribuição personalizada: disciplineId -> quantidade (soma deve ser === total). */
  distribution: Record<string, number>
  topicIds: string[]
  difficulty: DifficultyFilter
  /** true = somente questões erradas anteriormente; false = sem restrição. */
  onlyWrong: boolean
  /** true = priorizar questões erradas dentro de cada disciplina. */
  prioritizeWrong: boolean
  allTopics: boolean
  onlyStudiedTopics: boolean
  onlyPendingTopics: boolean
  durationLimitSeconds: number | null
}

export interface SimuladoConfigSnapshot {
  name: string
  examName: string | null
  roleName: string | null
  mode: SimuladoMode
  total: number
  disciplineIds: string[]
  distribution: Record<string, number>
  topicIds: string[]
  difficulty: DifficultyFilter
  onlyWrong: boolean
  prioritizeWrong: boolean
  durationLimitSeconds: number | null
}

export interface SimuladoHeader {
  id: string
  name: string
  examName: string | null
  roleName: string | null
  examBoard: string | null
  mode: SimuladoMode
  status: SimuladoStatus
  simuladoDate: string | null
  startedAt: string | null
  finishedAt: string | null
  timeSpentSeconds: number | null
  durationLimitSeconds: number | null
  totalQuestions: number
  totalCorrect: number
  totalWrong: number
  totalBlank: number
  accuracy: number | null
  score: ScoreBand | null
  avgTimePerQuestionSeconds: number | null
  difficulty: DifficultyFilter | null
}

export interface SimuladoAnswerRow {
  questionId: string
  orderIndex: number
  selectedAnswer: string | null
  isMarked: boolean
  answered: boolean
  isCorrect: boolean | null
  responseTimeSeconds: number | null
}

export interface SimuladoDisciplineResult {
  disciplineId: string | null
  disciplineName: string
  questions: number
  correct: number
  wrong: number
  blank: number
  accuracy: number | null
}

export interface SimuladoTopicResult {
  topicId: string | null
  topicName: string
  disciplineName: string
  questions: number
  correct: number
  accuracy: number | null
}

export interface SimuladoQuestionResult {
  questionId: string
  orderIndex: number
  statement: string
  alternatives: SimuladoAlternative[] | null
  isCertoErrado: boolean
  disciplineId: string | null
  disciplineName: string
  topicId: string | null
  topicName: string | null
  selectedAnswer: string | null
  correctAnswer: string
  explanation: string | null
  isCorrect: boolean | null
  isMarked: boolean
  answered: boolean
  responseTimeSeconds: number | null
  difficultyLabel: string | null
}

export interface SimuladoTimeStats {
  totalSeconds: number
  avgPerQuestionSeconds: number | null
  avgPerCorrectSeconds: number | null
  avgPerWrongSeconds: number | null
}

export interface SimuladoComparisonEntry {
  id: string
  name: string
  date: string | null
  accuracy: number | null
  correct: number
  wrong: number
  total: number
  timeSpentSeconds: number | null
}

export interface TrendSummary {
  accuracy: "UP" | "STABLE" | "DOWN" | null
  correct: "UP" | "STABLE" | "DOWN" | null
  time: "FASTER" | "STABLE" | "SLOWER" | null
}

export interface PersonalBests {
  bestAccuracy: { value: number; simuladoId: string; name: string } | null
  bestCorrect: { value: number; simuladoId: string; name: string } | null
  fastestTime: { value: number; simuladoId: string; name: string } | null
  bestByDiscipline: { disciplineName: string; accuracy: number | null; simuladoId: string } | null
}

export interface SimuladoAnalysisInsight {
  severity: "info" | "positive" | "warning"
  message: string
}

export interface SimuladoResultPayload {
  header: SimuladoHeader
  byDiscipline: SimuladoDisciplineResult[]
  byTopic: SimuladoTopicResult[]
  questions: SimuladoQuestionResult[]
  timeStats: SimuladoTimeStats
  markedCount: number
  insights: SimuladoAnalysisInsight[]
  comparison: SimuladoComparisonEntry[]
  trend: TrendSummary
  bests: PersonalBests
  previousAvgAccuracy: number | null
}

export interface SimuladoConfigData {
  hasQuestions: boolean
  concursos: { id: string; targetExam: string; targetRole: string | null; isActive: boolean }[]
  disciplines: { id: string; name: string; area: string | null; availableCount: number; studied: boolean }[]
  topics: { id: string; disciplineId: string; name: string }[]
  wrongQuestionCount: number
  hasDifficultyData: boolean
}

export interface SimuladoPreview {
  ok: boolean
  available: number
  byDiscipline: Record<string, number>
  wrongOnlyAvailable: number
  hasDifficultyData: boolean
  message: string | null
}

export interface SimuladoDraft {
  simuladoId: string
  answers: Record<string, { selected: string | null; marked: boolean; elapsed: number }>
  currentIndex: number
  elapsedMs: number
  savedAt: number
}

// ============================================================================
// MÓDULO DE REGISTRO DE SIMULADOS EXTERNOS (novo conceito)
// ============================================================================

/** Fonte onde o aluno fez o simulado fora do sistema. */
export type SimuladoRecordSource =
  | "TEC"
  | "GRAN"
  | "ESTRATEGIA"
  | "QCONCURSOS"
  | "PDF"
  | "PROVA_ANTERIOR"
  | "OUTRO"

/** Regra de pontuação escolhida pelo usuário. */
export type SimuladoScoringRule = "PERCENTUAL" | "CEBRASPE" | "PENALIZACAO" | "PERSONALIZADO"

/** Penalização padrão CEBRASPE/CESPE: 1 erro anula 1 acerto. */
export const CEBRASPE_DEFAULT_PENALTY = 1

/** Faixas de desempenho configuradas centralizadas. */
export const PERFORMANCE_BANDS = {
  EXCELENTE: { min: 85, label: "Excelente", color: "text-emerald-700 dark:text-emerald-400", bg: "bg-emerald-500/10", border: "border-emerald-500/30" },
  BOM: { min: 75, label: "Bom", color: "text-primary", bg: "bg-primary/10", border: "border-primary/30" },
  ATENCAO: { min: 60, label: "Atenção", color: "text-amber-700 dark:text-amber-400", bg: "bg-amber-500/10", border: "border-amber-500/30" },
  FRACO: { min: 0, label: "Fraco", color: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10", border: "border-rose-500/30" },
} as const

/** Um simulado registrado manualmente pelo aluno (feito fora do sistema). */
export interface SimuladoRecordInput {
  id?: string | undefined
  /**
   * G2.10: id gerado pelo navegador quando o formulário de NOVO registro abre.
   * Vira o id do simulado; reenviar o mesmo formulário (duplo clique, retry
   * depois de timeout) não cria um segundo registro — atualiza o mesmo.
   */
  requestId?: string | undefined
  name: string
  examName: string
  roleName: string
  simuladoDate: string // YYYY-MM-DD
  source: SimuladoRecordSource
  sourceCustom?: string | undefined
  totalQuestions: number
  totalCorrect: number
  totalWrong: number
  totalBlank: number
  timeSpentSeconds?: number | null | undefined
  notes?: string | null | undefined
  scoringRule: SimuladoScoringRule
  /** Penalização por erro (CEBRASPE/PENALIZACAO). Default 1 = 1 erro anula 1 acerto. */
  penaltyPerWrong?: number | null | undefined
  /** Percentual final informado manualmente (PENALIZACAO/PERSONALIZADO). */
  penaltyScore?: number | null | undefined
  /** Nota máxima da prova (ex.: 120 pontos). Null/ausente = sem máxima informada. */
  maxScore?: number | null
  /** Nota de corte (mesma escala de maxScore). Null/ausente = sem corte informado. */
  cutoffScore?: number | null
  subjects: SimuladoRecordSubjectInput[]
  exam_board: string // Banca examinadora (ex: CEBRASPE, FCC, FGV, VUNESP, FUMARC, FUNDEP, IBFC, Instituto AOCP, CETAP, Consulplan, Outra)
  exam_board_custom?: string | null // Banca personalizada quando "Outra" for selecionada
}

/** Resultado por matéria informado pelo aluno. */
export interface SimuladoRecordSubjectInput {
  disciplineId?: string | null
  disciplineName: string
  questionsCount: number
  correctCount: number
  wrongCount: number
  blankCount?: number
  /** Peso da matéria na nota ponderada (ex.: 1, 1.5, 2). Ausente = 1 nos cálculos. */
  weight?: number
}

/** Linha de registro de simulado completa (com valores computados). */
export interface SimuladoRecord {
  id: string
  userId: string
  name: string
  examName: string
  roleName: string
  simuladoDate: string
  source: SimuladoRecordSource
  sourceCustom: string | null
  exam_board: string | null
  exam_board_custom: string | null
  totalQuestions: number
  totalCorrect: number
  totalWrong: number
  totalBlank: number
  accuracy: number | null
  /** Pontuação líquida considerando a regra (ex: CEBRASPE). */
  netScore?: number | null
  /** Percentual líquido de aproveitamento (netScore / totalQuestions). */
  netAccuracy?: number | null
  timeSpentSeconds: number | null
  notes: string | null
  scoringRule: SimuladoScoringRule
  /** Penalização por erro (CEBRASPE). Null quando não aplicável. */
  penaltyPerWrong?: number | null
  penaltyScore: number | null
  /** Nota máxima da prova. Null/ausente = sem máxima informada. */
  maxScore?: number | null
  /** Nota de corte (mesma escala de maxScore). Null/ausente = sem corte informado. */
  cutoffScore?: number | null
  /**
   * Aproveitamento ponderado (%) — Σ(acertos×peso) ÷ Σ(questões×peso) × 100
   * (CEBRASPE: acertos líquidos por matéria). Sem matérias detalhadas, igual
   * a `accuracy`. Calculado por `weightedAccuracyOfRecord`; o campo pode vir
   * gravado ou ser derivado na leitura — com matérias presentes, o cálculo
   * a partir delas é a fonte da verdade.
   */
  weightedAccuracy?: number | null
  /** Nota ponderada na escala da prova: weightedAccuracy/100 × maxScore. Null sem máxima. */
  weightedScore?: number | null
  subjects: SimuladoRecordSubject[]
  createdAt: string
  updatedAt: string
}

export interface SimuladoRecordSubject {
  disciplineId: string | null
  disciplineName: string
  questionsCount: number
  correctCount: number
  wrongCount: number
  blankCount: number
  accuracy: number | null
  /** Pontuação líquida por matéria (quando regra CEBRASPE). */
  netScore?: number | null
  /** Peso da matéria na nota ponderada. Ausente = 1 nos cálculos. */
  weight?: number
  /**
   * Somas ponderadas exatas (pontos obtidos / pontos máximos) — SOMENTE na
   * cópia de análise de `canonicalizeSimuladoRecords`, quando alias e
   * canônica com pesos diferentes são fundidas numa linha só: nenhum peso
   * único reproduz as duas somas, então elas viajam explícitas e o cálculo
   * ponderado as prefere. Não persistir; registro gravado não traz estes campos.
   */
  weightedPoints?: number
  weightedMaxPoints?: number
}

/** Estatísticas gerais do painel de simulados. */
export interface SimuladoPanelStats {
  totalSimulados: number
  totalQuestions: number
  totalCorrect: number
  totalWrong: number
  averageAccuracy: number | null
  bestAccuracy: number | null
  lastAccuracy: number | null
  last5AverageAccuracy: number | null
  worstAccuracy: number | null
  evolutionPp: number | null
  /** G2.10: primeiro simulado (em ordem cronológica) e a variação até o último. */
  firstAccuracy: number | null
  firstToLastPp: number | null
  /** null quando há menos de MIN_TREND_POINTS simulados — nunca se inventa tendência. */
  trend: "UP" | "STABLE" | "DOWN" | null
  trendMessage: string | null
}

/** Ponto do gráfico de evolução. */
export interface SimuladoEvolutionPoint {
  simuladoId: string
  name: string
  date: string
  accuracy: number | null
  /** Aproveitamento ponderado (%) do simulado; sem matérias, igual a `accuracy`. */
  weightedAccuracy: number | null
  /** Corte em % da máxima (cutoffScore/maxScore×100). Null sem máxima ou sem corte. */
  cutoffAccuracy: number | null
}

/**
 * Estatísticas ponderadas do painel — objeto SEPARADO de SimuladoPanelStats
 * (computeWeightedPanelStats), para a nota simples e seus testes não mudarem.
 * Média = Σ pontos ponderados ÷ Σ máximos ponderados de todos os simulados
 * (ponderada pelo tamanho, como a média simples). CEBRASPE pode gerar valor
 * negativo: sem piso 0 aqui — piso é decisão de exibição.
 */
export interface SimuladoWeightedPanelStats {
  totalSimulados: number
  averageWeightedAccuracy: number | null
  bestWeightedAccuracy: number | null
  worstWeightedAccuracy: number | null
  lastWeightedAccuracy: number | null
  last5AverageWeightedAccuracy: number | null
  firstWeightedAccuracy: number | null
  firstToLastWeightedPp: number | null
  evolutionWeightedPp: number | null
  /** null com menos de MIN_TREND_POINTS simulados — nunca se inventa tendência. */
  weightedTrend: "UP" | "STABLE" | "DOWN" | null
  weightedTrendMessage: string | null
}

/** Contribuição ponderada de uma matéria dentro de um simulado. */
export interface SimuladoSubjectWeightedContribution {
  disciplineId: string | null
  disciplineName: string
  /** Peso efetivo usado (ausente/inválido vira 1). */
  weight: number
  /** Pontos ponderados obtidos: acertos×peso (CEBRASPE: líquido×peso, pode ser negativo). */
  weightedPoints: number
  /** Pontos ponderados máximos da matéria: questões×peso. */
  weightedMaxPoints: number
  /** weightedPoints ÷ Σ weightedMaxPoints do simulado × 100 (1 casa). Null sem denominador. */
  percentOfWeightedMax: number | null
}

/** Resultado ponderado de um simulado (percentual, nota na escala e corte em %). */
export interface SimuladoWeightedResult {
  weightedAccuracy: number | null
  /** weightedAccuracy/100 × maxScore (2 casas). Null sem máxima. */
  weightedScore: number | null
  /** cutoffScore/maxScore×100 (1 casa). Null sem máxima ou sem corte. */
  cutoffAccuracy: number | null
}

/** Análise por matéria agregada entre simulados. */
export interface SimuladoSubjectAnalysis {
  disciplineId: string | null
  disciplineName: string
  totalQuestions: number
  totalCorrect: number
  accuracy: number | null
  band: keyof typeof PERFORMANCE_BANDS
  evolutionPp: number | null
  history: { simuladoId: string; name: string; date: string; accuracy: number | null }[]
  /** G2.10: em quantos simulados a matéria aparece. */
  simuladosCount: number
  firstAccuracy: number | null
  lastAccuracy: number | null
  bestAccuracy: number | null
  worstAccuracy: number | null
  /** null com menos de MIN_TREND_POINTS registros da matéria. */
  trend: "UP" | "STABLE" | "DOWN" | null
}

/** G2.10 — motivo determinístico para apontar uma matéria como gargalo. */
export type SimuladoBottleneckReason = "BELOW_AVERAGE" | "LOW_PERFORMANCE" | "RECENT_DROP"

export interface SimuladoBottleneck {
  disciplineId: string | null
  disciplineName: string
  accuracy: number | null
  reasons: SimuladoBottleneckReason[]
  /** Diferença (p.p.) para a média geral; negativa = abaixo. */
  gapToOverallPp: number | null
  /** Queda (p.p.) do penúltimo para o último registro da matéria. */
  recentDropPp: number | null
  simuladosCount: number
  /** Menos de 2 simulados com a matéria: o apontamento é preliminar. */
  lowData: boolean
}

export interface SimuladoBottleneckReport {
  overallAccuracy: number | null
  /** Pior matéria entre as apontadas (null se nenhuma). */
  primary: SimuladoBottleneck | null
  items: SimuladoBottleneck[]
}

/** Comparação entre dois simulados. */
export interface SimuladoComparisonResult {
  firstId: string
  secondId: string
  accuracyDeltaPp: number | null
  subjects: {
    disciplineName: string
    firstAccuracy: number | null
    secondAccuracy: number | null
    deltaPp: number | null
  }[]
}