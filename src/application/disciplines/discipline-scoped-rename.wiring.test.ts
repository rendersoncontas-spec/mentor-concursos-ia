import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

// A2 (frente disciplinas) — garantias de fiação que os testes puros não
// alcançam (actions com Supabase/Next e a tela). Não prova o banco; trava
// o texto para o rename não voltar a vazar entre concursos, a exclusão
// não voltar a ser clique direto e o sucesso não voltar sem linha afetada.

const ACTIONS = readFileSync("src/application/disciplines/discipline-actions.ts", "utf8")
const SERVICE = readFileSync("src/application/disciplines/disciplines.service.ts", "utf8")
const VIEW = readFileSync("src/features/disciplines/components/disciplines-view.tsx", "utf8")
const MODAL = readFileSync("src/features/disciplines/components/edit-discipline-modal.tsx", "utf8")
const DIALOG = readFileSync(
  "src/features/disciplines/components/remove-discipline-dialog.tsx",
  "utf8",
)

describe("A2 disciplinas — rename escopado, alias/canônica e exclusão confirmada", () => {
  it("rename escreve só no vínculo do concurso (por id), nunca em todos os vínculos", () => {
    assert.match(ACTIONS, /\.eq\("id", linkId\)/)
    assert.doesNotMatch(
      ACTIONS,
      /\.update\(personal\)\s*\.eq\("user_id", effectiveUserId\)\s*\.eq\("discipline_id", disciplineId\)/,
      "update pessoal sem escopo de concurso não pode voltar",
    )
    assert.match(ACTIONS, /row\.disciplineId === disciplineId && row\.targetId === scopeTargetId/)
    assert.match(ACTIONS, /targetId: scopeTargetId/)
  })

  it("com escopo informado e sem vínculo nele, nada é escrito no global", () => {
    const scopedGuard = ACTIONS.indexOf("if (data.targetId !== undefined) {")
    const globalWrite = ACTIONS.indexOf('.from("disciplines")\n      .update(payload)')
    assert.ok(scopedGuard > 0 && globalWrite > scopedGuard)
    assert.match(ACTIONS, /o nome é por concurso e nada foi alterado/)
  })

  it("criação bloqueia alias×canônica pela identidade antes do insert do vínculo", () => {
    assert.match(ACTIONS, /canonicalDisciplineId: disc\.canonicalDisciplineId \?\? null/)
    const duplicateCheck = ACTIONS.lastIndexOf("findDuplicateForCreate({")
    const linkInsert = ACTIONS.indexOf('.from("user_disciplines")\n      .insert({')
    assert.ok(duplicateCheck > 0 && linkInsert > duplicateCheck)
  })

  it("excluir só tem sucesso com linha afetada e não toca o histórico", () => {
    assert.match(ACTIONS, /\.delete\(\)[\s\S]*?\.select\("id"\)/)
    assert.match(ACTIONS, /Disciplina não encontrada neste concurso\. Nada foi excluído\./)
    const removeStart = ACTIONS.indexOf("export async function removeUserDisciplineAction")
    const removeEnd = ACTIONS.indexOf("export async function updateDisciplineAppearanceAction")
    const removeBody = ACTIONS.slice(removeStart, removeEnd)
    assert.doesNotMatch(removeBody, /\.from\("(study_history|question_attempts)"\)/)
  })

  it("leitura da página de Disciplinas resolve o nome só do concurso ativo", () => {
    assert.match(SERVICE, /activeTargetId: rawTarget\?\.id \?\? null/)
    assert.match(SERVICE, /\{ targetId: rawTarget\?\.id \?\? null \}/)
  })

  it("lixeira e modal pedem confirmação; o diálogo diz a verdade do que apaga", () => {
    assert.match(VIEW, /onClick=\{\(\) => setPendingRemove\(disc\)\}/)
    assert.doesNotMatch(VIEW, /onClick=\{\(\) => handleRemoveDiscipline\(disc\.id/)
    assert.match(VIEW, /<RemoveDisciplineDialog/)
    assert.match(MODAL, /<RemoveDisciplineDialog/)
    assert.match(MODAL, /setIsRemoveConfirmOpen\(true\)/)
    assert.match(DIALOG, /Excluir disciplina deste concurso\?/)
    assert.match(DIALOG, /histórico de sessões e questões é preservado/)
    assert.match(DIALOG, /não são apagados agora e podem reaparecer/)
    assert.match(DIALOG, /Outros concursos não são afetados/)
    assert.match(DIALOG, /Cancelar/)
  })

  it("modal passa o escopo do concurso e a linha do vínculo para o rename", () => {
    assert.match(VIEW, /targetId=\{initialData\?\.target\?\.id \?\? null\}/)
    assert.match(VIEW, /appearanceDisciplineId=\{editingDisc\?\.linkDisciplineId/)
    assert.match(MODAL, /appearanceDisciplineId \?\? disciplineId/)
  })
})
