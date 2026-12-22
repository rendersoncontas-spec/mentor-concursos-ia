import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

/**
 * A2 frente 5 — Biblioteca: exclusão com confirmação (título do material,
 * como no Histórico) e sucesso só com linhas afetadas. Material já
 * excluído é aviso honesto (alreadyDeleted + warning), nunca erro que
 * faça repetir nem sucesso de uma exclusão que não houve.
 */
const action = fs.readFileSync(
  path.join(process.cwd(), "src", "application", "library", "library.action.ts"),
  "utf-8",
)
const view = fs.readFileSync(
  path.join(process.cwd(), "src", "features", "biblioteca", "components", "biblioteca-view.tsx"),
  "utf-8",
)

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`)
  assert.ok(start >= 0, `${name} deveria existir`)
  const next = source.indexOf("export async function", start + 10)
  return source.slice(start, next === -1 ? source.length : next)
}

describe("A2 frente 5 — Biblioteca (servidor)", () => {
  it("create confirma a linha inserida antes do sucesso", () => {
    const body = functionBody(action, "createLibraryMaterialAction")
    assert.match(body, /\.insert\(\{/)
    assert.match(body, /\.select\("id"\)/)
    assert.match(body, /inserted\.length === 0/)
  })

  it("delete confere linhas e já excluído vira alreadyDeleted + warning", () => {
    const body = functionBody(action, "deleteLibraryMaterialAction")
    assert.match(body, /\.delete\(\)/)
    assert.match(body, /\.eq\("id", materialId\)/)
    assert.match(body, /\.eq\("user_id", user\.id\)/)
    assert.match(body, /data\.length === 0/)
    assert.match(body, /alreadyDeleted: true/)
    assert.match(body, /já não estava mais na biblioteca/)
  })

  it("update de material já excluído avisa em vez de prender no modal", () => {
    const body = functionBody(action, "updateLibraryMaterialAction")
    assert.match(body, /if \(!updatedRow\)/)
    assert.match(body, /alreadyDeleted: true/)
  })
})

describe("A2 frente 5 — Biblioteca (UI)", () => {
  it("a lixeira abre confirmação com o título, não exclui direto", () => {
    assert.match(view, /onClick=\{\(\) => handleRemoveMaterial\(item\)\}/)
    assert.ok(!view.includes("handleRemoveMaterial(item.id)"))
    assert.match(view, /Excluir material\?/)
    assert.match(view, /pendingDeleteItem\.title/)
    assert.match(view, /será apagado da/)
    assert.match(view, /Não pode ser desfeito/)
    assert.match(view, /onClick=\{\(\) => void confirmDeleteMaterial\(\)\}/)
  })

  it("confirmar exclui, tira da lista e já excluído é toast.info", () => {
    const start = view.indexOf("const confirmDeleteMaterial")
    const body = view.slice(start, view.indexOf("const normalizedSearch", start))
    assert.match(body, /await deleteLibraryMaterialAction\(id\)/)
    assert.match(body, /res\.alreadyDeleted/)
    assert.match(body, /toast\.info/)
    assert.match(body, /toast\.success\("Material removido com sucesso\."\)/)
  })

  it("editar material já excluído fecha o modal e tira a linha obsoleta", () => {
    assert.match(view, /res\.alreadyDeleted/)
    assert.match(view, /closeMaterialModal\(\)/)
  })
})
