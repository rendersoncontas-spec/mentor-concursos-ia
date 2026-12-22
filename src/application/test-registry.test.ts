import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"

// G2.11 — todo *.test.ts de src/ precisa rodar no `npm test`. Antes os
// arquivos eram listados um a um no script (package.json) e esquecer de
// registrar um fazia ele nunca rodar: a auditoria da G2.11 encontrou 32
// arquivos (424 testes) nessa situação. Em 22/12/2026 a lista passou de
// 11 mil caracteres e estourou o limite de linha de comando do Windows
// ("Linha de comando muito longa"), então o script usa o glob
// "src/**/*.test.ts", que cobre exatamente os mesmos arquivos. Esta trava
// aceita o glob ou a lista explícita e falha se algum teste ficar fora.

function findTests(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) findTests(full, out)
    else if (name.endsWith(".test.ts")) out.push(full.split("\\").join("/"))
  }
  return out
}

const TEST_GLOB = "src/**/*.test.ts"

test("todo arquivo *.test.ts de src/ está registrado no script npm test", () => {
  const script = (JSON.parse(readFileSync("package.json", "utf-8")) as { scripts: Record<string, string> }).scripts["test"] ?? ""
  // Glob cobre todos os *.test.ts de src/ por construção; sem ele, vale a
  // lista explícita arquivo a arquivo.
  if (script.includes(TEST_GLOB)) return
  const listed = new Set(script.split(/\s+/).filter((t) => t.endsWith(".test.ts")))
  const missing = findTests("src").filter((f) => !listed.has(f)).sort()
  assert.deepEqual(missing, [], `Registre no script "test" do package.json:\n${missing.join("\n")}`)
})

test("o script não lista arquivo de teste que não existe mais", () => {
  const script = (JSON.parse(readFileSync("package.json", "utf-8")) as { scripts: Record<string, string> }).scripts["test"] ?? ""
  const existing = new Set(findTests("src"))
  const stale = script.split(/\s+/).filter((t) => t.endsWith(".test.ts") && !existing.has(t))
  assert.deepEqual(stale, [])
})
