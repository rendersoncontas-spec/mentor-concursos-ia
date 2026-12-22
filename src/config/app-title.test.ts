import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const rootLayout = readFileSync("src/app/layout.tsx", "utf8")
const manifest = readFileSync("src/app/manifest.ts", "utf8")
const dashboard = readFileSync("src/app/(protected)/dashboard/page.tsx", "utf8")
const profile = readFileSync("src/app/(protected)/profile/page.tsx", "utf8")
const doacaoLayout = readFileSync("src/app/(protected)/doacao/layout.tsx", "utf8")

const authPages: Record<string, string> = {
  login: readFileSync("src/app/(auth)/login/page.tsx", "utf8"),
  register: readFileSync("src/app/(auth)/register/page.tsx", "utf8"),
  "forgot-password": readFileSync("src/app/(auth)/forgot-password/page.tsx", "utf8"),
  "update-password": readFileSync("src/app/(auth)/update-password/page.tsx", "utf8"),
}

// A4: título da aba consistente — a marca é "NomeIA" (nunca "Nomeia") e
// quem monta o sufixo é só o template do layout raiz, uma vez.
describe("título da aba consistente (A4)", () => {
  it("layout raiz define template e padrão com NomeIA", () => {
    assert.match(rootLayout, /template: "%s \| NomeIA"/)
    assert.match(rootLayout, /default: "NomeIA"/)
    assert.match(rootLayout, /title: "NomeIA"/)
    assert.doesNotMatch(rootLayout, /\bNomeia\b/)
  })

  it("manifest e dashboard usam NomeIA", () => {
    assert.match(manifest, /name: "NomeIA"/)
    assert.match(manifest, /short_name: "NomeIA"/)
    assert.match(dashboard, /absolute: "NomeIA"/)
    assert.doesNotMatch(manifest, /\bNomeia\b/)
  })

  it("páginas de auth não repetem o sufixo da marca no título", () => {
    // Antes: "Login — NomeIA" + template = "Login — NomeIA | NomeIA".
    for (const [page, source] of Object.entries(authPages)) {
      assert.doesNotMatch(source, /title: "[^"]*NomeIA"/, page)
      assert.doesNotMatch(source, /\bNomeia\b/, page)
    }
    assert.match(authPages["login"] ?? "", /title: "Login"/)
    assert.match(authPages["register"] ?? "", /title: "Cadastro"/)
  })

  it("perfil e doação têm título próprio no mesmo padrão", () => {
    assert.match(profile, /export const metadata: Metadata = \{\s*title: "Perfil"/)
    assert.match(doacaoLayout, /title: "Apoie o projeto"/)
  })
})
