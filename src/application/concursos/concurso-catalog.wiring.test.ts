import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const action = readFileSync("src/application/concursos/concurso.action.ts", "utf8")
const seed = readFileSync("src/application/concursos/concurso-template-seed.ts", "utf8")
const view = readFileSync(
  "src/features/concursos/components/concursos-manager-view.tsx",
  "utf8",
)

describe("concurso-catalog wiring (P4)", () => {
  it("criar pelo catálogo resolve o modelo no servidor e semeia as disciplinas", () => {
    assert.match(action, /getConcursoTemplate\(input\.template_id\)/)
    assert.match(action, /Modelo de concurso não encontrado no catálogo/)
    assert.match(action, /seedTemplateDisciplines\(/)
    // Falha parcial do seed volta como aviso, não sucesso silencioso.
    assert.match(action, /warning/)
  })

  it("seed é escopado ao concurso novo e idempotente", () => {
    assert.match(seed, /target_id: targetId/)
    assert.match(seed, /onConflict: "user_id,target_id,discipline_id"/)
    assert.match(seed, /ignoreDuplicates: true/)
    assert.match(seed, /status: "NOT_STARTED"/)
  })

  it("troca de idioma atualiza só o vínculo deste concurso", () => {
    assert.match(seed, /updateTemplateForeignLanguageDisplay/)
    assert.match(action, /updateTemplateForeignLanguageDisplay\(/)
  })

  it("tela de concursos expõe o catálogo e a escolha de idioma", () => {
    assert.match(view, /Catálogo de concursos/)
    assert.match(view, /CONCURSO_CATALOG\.map/)
    assert.match(view, /Usar modelo/)
    assert.match(view, /Língua Estrangeira \(uma disciplina só\)/)
    assert.match(view, /template_id: template\.id/)
  })
})
