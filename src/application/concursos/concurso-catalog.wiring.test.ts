import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  CONCURSO_CATALOG,
  getConcursoTemplate,
  resolveTemplateDisciplines,
} from "@/domain/concursos/concurso-catalog"

import { buildTemplateSeedRows } from "./concurso-template-seed"

// Fase 4 (qualidade, 25/12/2026): convertido de wiring textual puro para
// comportamento + ligação mínima. Antes travava texto exato da tela
// ("Catálogo de concursos", "Usar modelo"...) e detalhes do seed no
// texto-fonte; a garantia real é o catálogo resolver no servidor, a
// língua estrangeira ser uma disciplina só e o seed nascer escopado ao
// concurso novo. Só a ligação action→seed continua textual, porque a
// action depende de Supabase/sessão e não roda aqui.

const action = readFileSync("src/application/concursos/concurso.action.ts", "utf8")
const seed = readFileSync("src/application/concursos/concurso-template-seed.ts", "utf8")
const topicsSeed = readFileSync(
  "src/application/concursos/concurso-template-topics.ts",
  "utf8",
)
const managerView = readFileSync(
  "src/features/concursos/components/concursos-manager-view.tsx",
  "utf8",
)

describe("concurso-catalog (P4) — comportamento", () => {
  it("catálogo resolve modelo conhecido e rejeita desconhecido/vazio", () => {
    assert.ok(CONCURSO_CATALOG.length >= 1)
    const prf = getConcursoTemplate("prf-2021")
    assert.ok(prf)
    assert.equal(prf.disciplines.length, 14)
    assert.equal(getConcursoTemplate("nao-existe"), null)
    assert.equal(getConcursoTemplate(null), null)
    assert.equal(getConcursoTemplate(undefined), null)
  })

  it("língua estrangeira é uma disciplina só; a escolha muda só o nome exibido", () => {
    const prf = getConcursoTemplate("prf-2021")
    assert.ok(prf)
    for (const choice of ["Inglês", "Espanhol"] as const) {
      const resolved = resolveTemplateDisciplines(prf, choice)
      assert.equal(resolved.length, 14)
      const foreign = resolved.filter((d) => d.name === "Língua Estrangeira")
      assert.equal(foreign.length, 1)
      assert.equal(foreign[0]?.displayName, `Língua Estrangeira (${choice})`)
    }
    // Escolha inválida cai no padrão do modelo, sem inventar disciplina.
    const fallback = resolveTemplateDisciplines(prf, "Francês")
    assert.equal(fallback.length, 14)
  })

  it("seed nasce escopado ao concurso novo, zerado e sem duplicar vínculo", () => {
    const prf = getConcursoTemplate("prf-2021")
    assert.ok(prf)
    const resolved = resolveTemplateDisciplines(prf, "Inglês").map((d, i) => ({
      ...d,
      disciplineId: `disc-${i}`,
    }))
    const rows = buildTemplateSeedRows("user-1", "target-novo", resolved)
    assert.equal(rows.length, 14)
    for (const row of rows) {
      assert.equal(row.target_id, "target-novo")
      assert.equal(row.status, "NOT_STARTED")
    }
    assert.equal(new Set(rows.map((r) => r.discipline_id)).size, rows.length)
  })
})

describe("concurso-catalog (P4) — ligação mínima action/seed", () => {
  it("criar pelo catálogo resolve o modelo no servidor e semeia as disciplinas", () => {
    assert.match(action, /getConcursoTemplate\(input\.template_id\)/)
    assert.match(action, /seedTemplateDisciplines\(/)
    // Falha parcial do seed volta como aviso, não sucesso silencioso.
    assert.match(action, /warning/)
  })

  it("seed é idempotente no banco (conflito no vínculo não duplica)", () => {
    assert.match(seed, /onConflict: "user_id,target_id,discipline_id"/)
    assert.match(seed, /ignoreDuplicates: true/)
  })

  it("troca de idioma atualiza só o vínculo deste concurso", () => {
    assert.match(seed, /updateTemplateForeignLanguageDisplay/)
    assert.match(action, /updateTemplateForeignLanguageDisplay\(/)
  })
})

describe("tópicos do modelo (genérico) — ligação action/seed/UI", () => {
  it("criar pelo catálogo semeia disciplinas e tópicos no concurso novo", () => {
    assert.match(action, /ensureTemplateTopicsForConcurso\(supabase, \{/)
    assert.match(action, /preSeeded: seed/)
    // Falha dos tópicos volta como aviso, não sucesso silencioso.
    assert.match(action, /Os tópicos do modelo não foram aplicados/)
  })

  it("concurso existente: aplicar modelo completa sem duplicar/apagar", () => {
    assert.match(action, /export async function applyConcursoTemplateTopicsAction/)
    assert.match(action, /getConcursoTemplate\(input\.template_id\)/)
    // CAS + merge idempotente no seed de tópicos.
    assert.match(topicsSeed, /mutateMainStudySourceCas\(\{/)
    assert.match(topicsSeed, /mergeTemplateTopicsIntoCustomEdital\(/)
    assert.match(topicsSeed, /templateHasTopics\(template\)/)
    // Menu genérico na tela de concursos (qualquer modelo com tópicos).
    assert.match(managerView, /Aplicar tópicos de um modelo/)
    assert.match(managerView, /applyConcursoTemplateTopicsAction\(concurso\.id/)
    assert.match(managerView, /CONCURSO_CATALOG\.some\(templateHasTopics\)/)
  })

  it("troca de idioma também troca os tópicos do modelo", () => {
    assert.match(action, /updateTemplateForeignLanguageDisplay\(/)
    // ensure aparece na criação, na troca de idioma, na duplicação e ao aplicar.
    const occurrences = action.match(/ensureTemplateTopicsForConcurso\(supabase/g) ?? []
    assert.ok(occurrences.length >= 4, `ensure ligado ${occurrences.length}x`)
  })

  it("código genérico não assume PRF/Cebraspe (PRF é só um modelo)", () => {
    for (const source of [action, topicsSeed, managerView]) {
      assert.doesNotMatch(source, /prf-2021/)
    }
    assert.doesNotMatch(topicsSeed, /PRF|Cebraspe/)
  })
})
