export interface SessionSummary {
  durationMinutes: number
  focusVariation: number
  energyVariation: number
  questionsAnswered: number
  accuracy: number
  // Fase I.6 (M6): a contagem de revisões saiu daqui. Era a anotação do campo
  // "Revisões concluídas" do cronômetro, que nada lia e que sugeria ao aluno ter
  // concluído revisões reais — nenhuma era concluída.
  // Fase I.6 (M1): `igaBefore`/`igaAfter` saíram. `igaBefore` era um placeholder
  // fixo em 0 e `igaAfter` vinha do Global Score do Mentor, cujos componentes não
  // eram medidos. O resumo da sessão passa a ter só o que foi medido de verdade.
  // 26/12/2026: `mentorResponse` saiu junto com o Mentor antigo
  // (src/application/mentor-ai + src/domain/mentor-ai, feed heurístico
  // @deprecated sem IA real). O Mentor atual é o mentor-llm, na tela /mentor;
  // o resumo da sessão tem só o que foi medido.
  /** Fase A2: sucesso parcial — sessão gravada, falha posterior (ciclo/revisão) como aviso, nunca erro. */
  warning?: string | null
}

export interface SessionCompletionPayload {
  sessionId: string
  planId?: string
  disciplineId?: string
  durationMinutes: number
  
  // Feedback
  energyInitial: number
  energyFinal: number
  focusInitial: number
  focusFinal: number
  interrupted: boolean
  
  // Prática
  questionsAnswered: number
  correctAnswers: number
  wrongAnswers: number
}
