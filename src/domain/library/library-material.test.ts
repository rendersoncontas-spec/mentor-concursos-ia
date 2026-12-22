import { describe, it } from "node:test"
import assert from "node:assert/strict"

import { validateLibraryMaterialInput } from "./library-material"

/**
 * P2 item 15 — cadastro e edição da Biblioteca compartilham esta validação
 * no servidor (título, tipo na allowlist, URL só http(s) — G1.1/G-28).
 */
describe("P2 item 15 — validateLibraryMaterialInput", () => {
  it("aceita material completo e normaliza espaços", () => {
    const result = validateLibraryMaterialInput({
      title: "  Apostila de Tributário  ",
      disciplineName: "  Direito Tributário ",
      type: "PDF",
      url: "  https://drive.google.com/file/abc  ",
    })
    assert.deepEqual(result, {
      ok: true,
      value: {
        title: "Apostila de Tributário",
        disciplineName: "Direito Tributário",
        type: "PDF",
        url: "https://drive.google.com/file/abc",
      },
    })
  })

  it("aceita sem disciplina e sem link (estados válidos do cadastro)", () => {
    const result = validateLibraryMaterialInput({ title: "Resumo", type: "Resumo" })
    assert.deepEqual(result, {
      ok: true,
      value: { title: "Resumo", disciplineName: null, type: "Resumo", url: "" },
    })
    const blank = validateLibraryMaterialInput({
      title: "Aula",
      disciplineName: "   ",
      type: "Vídeo",
      url: "   ",
    })
    assert.equal(blank.ok, true)
    if (blank.ok) {
      assert.equal(blank.value.disciplineName, null)
      assert.equal(blank.value.url, "")
    }
  })

  it("rejeita título vazio ou só espaços", () => {
    for (const title of ["", "   "]) {
      const result = validateLibraryMaterialInput({ title, type: "Link" })
      assert.equal(result.ok, false)
      if (!result.ok) assert.match(result.error, /título/)
    }
  })

  it("rejeita URL que não é http(s), igual ao cadastro", () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,oi",
      "file:///etc/passwd",
      "www.exemplo.com",
      "/relativo",
      "https://exemplo.com/com espaco",
    ]) {
      const result = validateLibraryMaterialInput({ title: "X", type: "Link", url })
      assert.equal(result.ok, false, `deveria rejeitar ${url}`)
      if (!result.ok) assert.match(result.error, /URL inválida/)
    }
  })

  it("rejeita tipo fora da allowlist", () => {
    const result = validateLibraryMaterialInput({
      title: "X",
      // Valor forjado fora do select — o servidor não confia no cliente.
      type: "Executável" as never,
      url: "https://exemplo.com",
    })
    assert.equal(result.ok, false)
    if (!result.ok) assert.match(result.error, /Tipo de material inválido/)
  })
})
