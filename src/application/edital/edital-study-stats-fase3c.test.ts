import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  aggregateEditalStudyStats,
  formatEditalLastStudy,
  normalizeEditalTopicKey,
} from "./edital-study-stats"

/**
 * Fase 3C (números honestos 2) — Edital com questões/sessões/último
 * estudo reais por disciplina + escopo dos totais de Disciplinas.
 * Ao vivo: Edital zerado contra Disciplinas com 10 questões (8/2).
 */
describe("edital com histórico real por disciplina (fase 3C)", () => {
  const disciplines = [
    {
      disciplineId: "disc-constitucional",
      topics: [
        { id: "t1", title: "Controle de Constitucionalidade" },
        { id: "t2", title: "Direitos Fundamentais" },
      ],
    },
  ]

  it("10 questões 8/2 do histórico aparecem na disciplina (não o zero gravado)", () => {
    const stats = aggregateEditalStudyStats({
      disciplines,
      attempts: [],
      sessions: [
        {
          disciplineId: "disc-constitucional",
          startedAt: "2026-12-24T15:00:00-03:00",
          metadata: {
            questions_answered: 10,
            questions_correct: 8,
            topic_name: "controle de constitucionalidade",
          },
        },
      ],
    })
    const disc = stats["disc-constitucional"]
    assert.equal(disc?.questions, 10)
    assert.equal(disc?.correct, 8)
    assert.equal(disc?.wrong, 2)
    assert.equal(disc?.accuracy, 80)
    assert.equal(disc?.sessions, 1)
    assert.equal(disc?.lastStudy, "24/12/2026")
    // Linha do tópico nomeado na sessão recebe os mesmos números.
    assert.equal(disc?.topics["t1"]?.questions, 10)
    assert.equal(disc?.topics["t1"]?.correct, 8)
    assert.equal(disc?.topics["t1"]?.studyCount, 1)
    assert.equal(disc?.topics["t1"]?.lastStudy, "24/12/2026")
    // Tópico sem sessão: zero de verdade, acurácia sem base é null.
    assert.equal(disc?.topics["t2"]?.questions, 0)
    assert.equal(disc?.topics["t2"]?.accuracy, null)
    assert.equal(disc?.topics["t2"]?.lastStudy, null)
  })

  it("alias e canônica somam juntos; sessão sem tópico conta só no cabeçalho", () => {
    const stats = aggregateEditalStudyStats({
      disciplines,
      attempts: [
        { disciplineId: "alias-constitucional", correct: true, answeredAt: "2026-12-25T10:00:00-03:00" },
        { disciplineId: "disc-constitucional", correct: false, answeredAt: "2026-12-25T11:00:00-03:00" },
        { disciplineId: "outra-disciplina", correct: true, answeredAt: "2026-12-25T12:00:00-03:00" },
        { disciplineId: null, correct: true, answeredAt: "2026-12-25T12:00:00-03:00" },
      ],
      sessions: [
        {
          disciplineId: "alias-constitucional",
          startedAt: "2026-12-23T15:00:00-03:00",
          metadata: { questions_answered: 4, questions_correct: 9 },
        },
      ],
      canonicalize: (id) => (id === "alias-constitucional" ? "disc-constitucional" : id),
    })
    const disc = stats["disc-constitucional"]
    // 2 tentativas + 4 do metadata; acertos do metadata limitados a 4.
    assert.equal(disc?.questions, 6)
    assert.equal(disc?.correct, 5)
    assert.equal(disc?.wrong, 1)
    assert.equal(disc?.sessions, 1)
    assert.equal(disc?.lastStudy, "25/12/2026")
    // Sem topic_name, nenhuma linha recebe a sessão.
    assert.equal(disc?.topics["t1"]?.studyCount, 0)
    assert.equal(disc?.topics["t2"]?.studyCount, 0)
  })

  it("casamento de tópico ignora acento/caixa/pontuação; topic_id manda", () => {
    assert.equal(
      normalizeEditalTopicKey("  Controle de Constitucionalidade! "),
      normalizeEditalTopicKey("controle de constitucionalidade"),
    )
    assert.equal(normalizeEditalTopicKey("Função"), "funcao")
    assert.equal(normalizeEditalTopicKey(42), "")
    const stats = aggregateEditalStudyStats({
      disciplines,
      attempts: [],
      sessions: [
        {
          disciplineId: "disc-constitucional",
          startedAt: "2026-12-24T15:00:00-03:00",
          metadata: { questions_answered: 2, questions_correct: 1, topic_id: "t2", topic_name: "outro nome" },
        },
      ],
    })
    assert.equal(stats["disc-constitucional"]?.topics["t2"]?.questions, 2)
    assert.equal(stats["disc-constitucional"]?.topics["t1"]?.questions, 0)
  })

  it("último estudo em America/Sao_Paulo; inválido vira null", () => {
    // 02:00 UTC ainda é 24/12 em São Paulo.
    assert.equal(formatEditalLastStudy("2026-12-25T02:00:00Z"), "24/12/2026")
    assert.equal(formatEditalLastStudy("lixo"), null)
    assert.equal(formatEditalLastStudy(null), null)
  })

  it("wiring: página lê o histórico real e a tela mostra sessões/último estudo", () => {
    const page = readFileSync("src/app/(protected)/edital/page.tsx", "utf8")
    assert.match(page, /getEditalStudyStatsForUser/)
    assert.match(page, /studyStatsUnavailable: studyStats === null/)

    const service = readFileSync(
      "src/application/disciplines/disciplines.service.ts",
      "utf8",
    )
    assert.match(service, /export async function getEditalStudyStatsForUser/)
    assert.match(service, /aggregateEditalStudyStats/)
    // Erro de leitura é null (indisponível), nunca lista vazia/zero.
    assert.match(service, /attemptsResult\.error \|\| historyResult\.error/)

    const accordion = readFileSync(
      "src/features/edital/components/edital-accordion.tsx",
      "utf8",
    )
    assert.match(accordion, /disc\.studyStats\?\.correct/)
    assert.match(accordion, /questões e sessões indisponíveis/)
    assert.match(accordion, /último estudo \{disc\.studyStats\.lastStudy/)
    assert.match(accordion, /só entram sessões registradas com o nome do tópico/)
  })

  it("wiring: totais de Disciplinas rotulados por escopo", () => {
    const view = readFileSync(
      "src/features/disciplines/components/disciplines-view.tsx",
      "utf8",
    )
    // Tempo/questões/acerto: histórico geral (decisão P0 preservada).
    assert.equal((view.match(/hint="histórico geral"/g) ?? []).length, 3)
    // Disciplinas/progresso: linhas e tópicos do concurso ativo.
    assert.match(view, /hint="no concurso ativo"/)
    assert.match(view, /do concurso ativo/)
  })
})
