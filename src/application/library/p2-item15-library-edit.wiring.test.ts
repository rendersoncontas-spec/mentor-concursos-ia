import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

/**
 * P2 item 15 — Biblioteca: edição de material existente com a mesma
 * validação do cadastro, ownership por usuário e feedback só após a
 * confirmação do servidor. A validação em si é coberta por
 * src/domain/library/library-material.test.ts.
 */
const action = fs.readFileSync(
  path.join(process.cwd(), "src", "application", "library", "library.action.ts"),
  "utf-8",
)
const view = fs.readFileSync(
  path.join(
    process.cwd(),
    "src", "features", "biblioteca", "components", "biblioteca-view.tsx",
  ),
  "utf-8",
)

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`)
  assert.ok(start >= 0, `${name} deveria existir`)
  const next = source.indexOf("export async function", start + 10)
  return source.slice(start, next === -1 ? source.length : next)
}

describe("P2 item 15 — edição na Biblioteca (servidor)", () => {
  it("create e update usam a mesma validação compartilhada", () => {
    assert.match(functionBody(action, "createLibraryMaterialAction"), /validateLibraryMaterialInput\(input\)/)
    assert.match(functionBody(action, "updateLibraryMaterialAction"), /validateLibraryMaterialInput\(input\)/)
  })

  it("update é por id + user_id e confere a linha afetada", () => {
    const body = functionBody(action, "updateLibraryMaterialAction")
    assert.match(body, /\.update\(\{/)
    assert.match(body, /\.eq\("id", materialId\)/)
    assert.match(body, /\.eq\("user_id", user\.id\)/)
    assert.match(body, /if \(!updatedRow\)/)
    assert.match(body, /Material não encontrado/)
    // Devolve o item salvo para a UI atualizar a lista sem reload manual.
    assert.match(body, /return \{ success: true, data: mapLibraryMaterialRow\(updatedRow\) \}/)
  })

  it("delete continua por id + user_id e não finge sucesso sem match", () => {
    const body = functionBody(action, "deleteLibraryMaterialAction")
    assert.match(body, /\.eq\("user_id", user\.id\)/)
    assert.match(body, /data\.length === 0/)
  })
})

describe("P2 item 15 — edição na Biblioteca (UI)", () => {
  it("cada linha tem botão Editar que pré-preenche os campos do cadastro", () => {
    assert.match(view, /aria-label=\{`Editar \$\{item\.title\}`\}/)
    assert.match(view, /onClick=\{\(\) => openEditMaterial\(item\)\}/)
    const openIdx = view.indexOf("const openEditMaterial")
    const openBody = view.slice(openIdx, view.indexOf("const closeMaterialModal", openIdx))
    for (const field of ["setTitleInput(item.title)", "setDisciplineInput(item.disciplineName)", "setTypeInput(item.type)", "setUrlInput(item.url)"]) {
      assert.ok(openBody.includes(field), `openEditMaterial deveria fazer ${field}`)
    }
  })

  it("sucesso da edição só após o servidor e lista atualizada sem reload", () => {
    const submitIdx = view.indexOf("const handleSubmitMaterial")
    const body = view.slice(submitIdx, view.indexOf("const handleRemoveMaterial", submitIdx))
    const updateIdx = body.indexOf("await updateLibraryMaterialAction(editingItem.id, input)")
    const errorIdx = body.indexOf("if (!res.success)", updateIdx)
    const successIdx = body.indexOf('toast.success("Material atualizado!")')
    assert.ok(updateIdx >= 0 && errorIdx > updateIdx)
    assert.ok(successIdx > errorIdx, "toast de sucesso vem depois da checagem de erro")
    assert.match(body, /setMaterials\(\(prev\) => prev\.map\(/)
  })

  it("adicionar, buscar e remover continuam ligados", () => {
    assert.match(view, /await createLibraryMaterialAction\(input\)/)
    assert.match(view, /onClick=\{openAddMaterial\}/)
    assert.match(view, /placeholder="Pesquisar por título ou disciplina"/)
    assert.match(view, /await deleteLibraryMaterialAction\(id\)/)
  })
})
