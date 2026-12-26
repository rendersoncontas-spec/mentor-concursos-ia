import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  PRF_TEMPLATE,
  type ConcursoTemplate,
} from "@/domain/concursos/concurso-catalog"
import { resolveTemplateTopics } from "@/domain/concursos/concurso-template-topics"
import type { EditalTopicItem } from "@/application/edital/edital-topics"

import {
  mergeTemplateTopicsIntoCustomEdital,
  type TemplateTopicsDisciplineInput,
} from "./concurso-template-topics"

function resolvedWithIds(
  template: ConcursoTemplate,
  choice: "Inglês" | "Espanhol" = "Inglês",
): TemplateTopicsDisciplineInput[] {
  return resolveTemplateTopics(template, choice).map((discipline, i) => ({
    ...discipline,
    disciplineId: `disc-${i}`,
  }))
}

function topic(partial: Partial<EditalTopicItem> & { id: string; title: string }): EditalTopicItem {
  return {
    number: 1,
    correct: 0,
    wrong: 0,
    questions: 0,
    accuracy: 0,
    lastStudy: null,
    studyCount: 0,
    link: null,
    ...partial,
  }
}

describe("merge de tópicos do modelo no customEdital (genérico)", () => {
  it("concurso novo pelo modelo PRF nasce com os 234 tópicos zerados", () => {
    const merge = mergeTemplateTopicsIntoCustomEdital(
      {},
      PRF_TEMPLATE,
      resolvedWithIds(PRF_TEMPLATE),
      "Inglês",
    )
    assert.equal(merge.added, 234)
    assert.equal(merge.alreadyPresent, 0)
    const all = Object.values(merge.customEdital).flat()
    assert.equal(all.length, 234)
    assert.ok(all.every((item) => item.correct === 0 && item.studyCount === 0))
    // Numeração sequencial dentro de cada disciplina, na ordem do edital.
    const portugues = merge.customEdital["disc-0"] ?? []
    assert.deepEqual(
      portugues.map((item) => item.number),
      portugues.map((_, i) => i + 1),
    )
    assert.match(portugues[0]?.title ?? "", /^1 Compreensão e interpretação/)
    // Título repetido na disciplina ("Conceito" em 3.2.1 e 8.1) não é
    // duplicata: os dois itens do edital entram.
    const administrativo = merge.customEdital["disc-8"] ?? []
    assert.equal(
      administrativo.filter((item) => item.title.endsWith("Conceito.")).length,
      2,
    )
  })

  it("idempotente: reaplicar não duplica nem muda o edital", () => {
    const disciplines = resolvedWithIds(PRF_TEMPLATE)
    const first = mergeTemplateTopicsIntoCustomEdital(
      {},
      PRF_TEMPLATE,
      disciplines,
      "Inglês",
    )
    const second = mergeTemplateTopicsIntoCustomEdital(
      first.customEdital,
      PRF_TEMPLATE,
      disciplines,
      "Inglês",
    )
    assert.equal(second.added, 0)
    assert.equal(second.alreadyPresent, 234)
    assert.deepEqual(second.customEdital, first.customEdital)
  })

  it("concurso existente: completa só o que falta e preserva progresso/tópicos do aluno", () => {
    const disciplines = resolvedWithIds(PRF_TEMPLATE)
    const portuguesId = disciplines[0]?.disciplineId as string
    const existing: Record<string, EditalTopicItem[]> = {
      [portuguesId]: [
        // Tópico do modelo já estudado (estatísticas não podem zerar).
        topic({
          id: "prf-2021:lingua-portuguesa:1",
          title: "1 Compreensão e interpretação de textos de gêneros variados.",
          number: 1,
          correct: 8,
          wrong: 2,
          questions: 10,
          accuracy: 80,
          lastStudy: "2026-12-20",
          studyCount: 3,
        }),
        // Mesmo item cadastrado manualmente, sem o código: não duplica.
        topic({
          id: "custom-123",
          title: "Reconhecimento de tipos e gêneros textuais",
          number: 2,
          correct: 1,
          questions: 1,
          studyCount: 1,
        }),
        // Tópico próprio do aluno, fora do edital: fica.
        topic({ id: "custom-456", title: "Revisão de crase (meu resumo)", number: 3 }),
      ],
      // Disciplina fora do modelo / chave antiga: intacta.
      "disc-fora-do-modelo": [
        topic({ id: "custom-789", title: "História do Brasil", number: 1 }),
      ],
    }

    const merge = mergeTemplateTopicsIntoCustomEdital(
      existing,
      PRF_TEMPLATE,
      disciplines,
      "Inglês",
    )
    assert.equal(merge.alreadyPresent, 2)
    assert.equal(merge.added, 232)

    const portugues = merge.customEdital[portuguesId] ?? []
    assert.equal(portugues.length, 3 + 23)
    assert.equal(portugues[0]?.correct, 8)
    assert.equal(portugues[0]?.studyCount, 3)
    assert.equal(portugues[1]?.id, "custom-123")
    assert.equal(portugues[2]?.id, "custom-456")
    // Novos entram depois dos existentes, sem renumerar os antigos.
    assert.equal(portugues[3]?.number, 4)
    assert.deepEqual(
      merge.customEdital["disc-fora-do-modelo"],
      existing["disc-fora-do-modelo"],
    )
  })

  it("isolamento: aplicar num concurso não toca o customEdital de outro", () => {
    const disciplines = resolvedWithIds(PRF_TEMPLATE)
    const outroConcurso: Record<string, EditalTopicItem[]> = {
      "disc-0": [topic({ id: "custom-1", title: "Só deste concurso", number: 1 })],
    }
    const snapshot = JSON.parse(JSON.stringify(outroConcurso)) as unknown

    const merge = mergeTemplateTopicsIntoCustomEdital(
      {},
      PRF_TEMPLATE,
      disciplines,
      "Inglês",
    )
    assert.equal(merge.added, 234)
    assert.deepEqual(outroConcurso, snapshot)
    // Progresso é por concurso (user+target+topic): os ids do modelo são
    // os mesmos, mas cada concurso tem seu customEdital/progresso próprio.
    assert.equal(merge.customEdital["disc-0"]?.length, 25)
  })

  it("troca de idioma troca só os tópicos do modelo da variante antiga", () => {
    const ingles = mergeTemplateTopicsIntoCustomEdital(
      {},
      PRF_TEMPLATE,
      resolvedWithIds(PRF_TEMPLATE, "Inglês"),
      "Inglês",
    )
    const estrangeiraId = "disc-1"
    const comTopicoDoAluno: Record<string, EditalTopicItem[]> = {
      ...ingles.customEdital,
      [estrangeiraId]: [
        ...(ingles.customEdital[estrangeiraId] ?? []),
        topic({ id: "custom-999", title: "Vocabulário que eu montei", number: 3 }),
      ],
    }

    const espanhol = mergeTemplateTopicsIntoCustomEdital(
      comTopicoDoAluno,
      PRF_TEMPLATE,
      resolvedWithIds(PRF_TEMPLATE, "Espanhol"),
      "Espanhol",
    )
    assert.equal(espanhol.removedVariantTopics, 2)
    assert.equal(espanhol.added, 2)
    const estrangeira = espanhol.customEdital[estrangeiraId] ?? []
    assert.equal(estrangeira.length, 3)
    assert.ok(estrangeira.some((item) => item.id === "custom-999"))
    assert.ok(
      estrangeira.some((item) => /língua espanhola/.test(item.title)),
    )
    assert.equal(
      estrangeira.some((item) => /língua inglesa/.test(item.title)),
      false,
    )
    // As outras disciplinas não mudam na troca de idioma.
    assert.deepEqual(
      espanhol.customEdital["disc-0"],
      ingles.customEdital["disc-0"],
    )
  })

  it("modelo não-PRF usa a mesma estrutura (nada assume PRF/banca)", () => {
    const outroModelo: ConcursoTemplate = {
      id: "exemplo-2030",
      name: "Concurso Exemplo",
      role: "Analista",
      banca: "Banca Exemplo",
      icon: "briefcase",
      sourceLabel: "Modelo de teste",
      disciplines: ["Matemática", "Direito Civil"],
      topicsSource: { label: "Edital Exemplo nº 1/2030, item 10" },
      topicsByDiscipline: {
        Matemática: [
          { code: "1", title: "Porcentagem." },
          { code: "2", title: "Juros simples." },
        ],
        "Direito Civil": [{ code: "1", title: "Contratos." }],
      },
    }
    const disciplines = resolvedWithIds(outroModelo)
    const first = mergeTemplateTopicsIntoCustomEdital(
      {},
      outroModelo,
      disciplines,
      null,
    )
    assert.equal(first.added, 3)
    assert.deepEqual(
      (first.customEdital["disc-0"] ?? []).map((item) => item.id),
      ["exemplo-2030:matematica:1", "exemplo-2030:matematica:2"],
    )
    const second = mergeTemplateTopicsIntoCustomEdital(
      first.customEdital,
      outroModelo,
      disciplines,
      null,
    )
    assert.equal(second.added, 0)
    assert.equal(second.alreadyPresent, 3)
  })

  it("modelo sem tópicos cadastrados não mexe no edital", () => {
    const semTopicos: ConcursoTemplate = {
      id: "sem-topicos",
      name: "Sem Tópicos",
      role: "Cargo",
      banca: "Banca",
      icon: "target",
      sourceLabel: "Modelo de teste",
      disciplines: ["Matemática"],
    }
    const existing = {
      "disc-0": [topic({ id: "custom-1", title: "Meu tópico", number: 1 })],
    }
    const merge = mergeTemplateTopicsIntoCustomEdital(
      existing,
      semTopicos,
      resolvedWithIds(semTopicos),
      null,
    )
    assert.equal(merge.added, 0)
    assert.deepEqual(merge.customEdital, existing)
  })
})
