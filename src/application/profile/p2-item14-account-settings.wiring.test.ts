import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

/**
 * P2 item 14 — Minha Conta: 27 UFs, modal rolável com rodapé
 * Salvar/Cancelar sempre visível (todas as abas) e salvamento com
 * feedback verdadeiro do servidor. Verificação estática no padrão dos
 * demais testes wiring; a lista de UFs em si é coberta por
 * src/domain/profile/brazil-uf.test.ts.
 */
const modal = fs.readFileSync(
  path.join(
    process.cwd(),
    "src", "features", "profile", "components", "account-settings-modal.tsx",
  ),
  "utf-8",
)
const profileAction = fs.readFileSync(
  path.join(process.cwd(), "src", "application", "profile", "profile.action.ts"),
  "utf-8",
)
// A3: a validação de UF (e do payload inteiro) mora no sanitizador puro,
// chamado pela action antes de qualquer efeito colateral.
const profileValidation = fs.readFileSync(
  path.join(process.cwd(), "src", "application", "profile", "profile-validation.ts"),
  "utf-8",
)

describe("P2 item 14 — Minha Conta", () => {
  it("select de UF vem das 27 UFs, sem a lista fixa antiga", () => {
    assert.match(modal, /BRAZIL_UFS\.map\(/)
    assert.doesNotMatch(modal, /<option value="ES">ES<\/option>/)
    // Valor legado fora da lista continua visível (não some ao abrir).
    assert.match(modal, /uf && !isBrazilUf\(uf\)/)
  })

  it("modal tem altura máxima em dvh e só o conteúdo da aba rola", () => {
    assert.match(modal, /max-h-\[calc\(100dvh-2rem\)\]/)
    // 29/12/2026 (auditoria visual): respiro menor no celular
    // (p-4) e o p-6 original a partir de sm.
    assert.match(modal, /role="tabpanel"[^>]*className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6"/)
  })

  it("rodapé Salvar/Cancelar é fixo, fora da área rolável", () => {
    const panelIdx = modal.indexOf('role="tabpanel"')
    const footerIdx = modal.indexOf("shrink-0 flex items-center justify-end")
    assert.ok(panelIdx >= 0 && footerIdx > panelIdx)
    assert.match(modal, /onClick=\{handleSave\}/)
    // Um único rodapé compartilhado por todas as abas.
    assert.equal(modal.split("onClick={handleSave}").length - 1, 1)
    for (const tab of ["PREFERENCIAS", "RANKING", "CATEGORIAS", "NOTIFICACOES", "SEGURANCA"]) {
      assert.ok(modal.includes(`activeTab === "${tab}"`), `aba ${tab} deveria existir`)
    }
  })

  it("sucesso só depois da confirmação do servidor; erro mantém o modal", () => {
    const saveIdx = modal.indexOf("const handleSave")
    const body = modal.slice(saveIdx, modal.indexOf("const handleAddCategory", saveIdx))
    const updateIdx = body.indexOf("await updateProfileAction(update)")
    const errorIdx = body.indexOf("if (!res.success)")
    const successIdx = body.indexOf("toast.success")
    const closeIdx = body.indexOf("onOpenChange(false)")
    assert.ok(updateIdx >= 0 && errorIdx > updateIdx)
    assert.ok(successIdx > errorIdx, "toast de sucesso vem depois da checagem de erro")
    assert.ok(closeIdx > successIdx, "só fecha depois do sucesso confirmado")
    // Falha de upload do avatar aborta em vez de salvar a imagem crua.
    assert.match(body, /if \(!uploadRes\.success\)/)
  })

  it("servidor valida a UF e confere que o perfil realmente persistiu", () => {
    assert.match(profileValidation, /isBrazilUf\(normalizedUf\)/)
    assert.match(profileValidation, /UF inválida/)
    assert.match(profileAction, /sanitizeProfileUpdate\(input/)
    // UPDATE confere linhas; sem linha do perfil, cria em vez de fingir sucesso.
    assert.match(profileAction, /const \{ data: updatedRows, error \} = await supabase/)
    assert.match(profileAction, /updatedRows\.length === 0/)
    assert.match(profileAction, /\.insert\(\{ id: user\.id, \.\.\.updateData \}\)/)
  })
})
