import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

/**
 * Trava contra o retorno do nome da plataforma externa antiga ao projeto.
 *
 * O nome não pode aparecer em código, interface, documentação nem nomes de
 * arquivo/pasta. Restam apenas duas exceções documentadas:
 *
 * 1. Compatibilidade silenciosa de leitura: o slug antigo pode estar
 *    gravado no banco (origin_source / study_imports.source), então ele
 *    continua aceito na leitura e convertido para o rótulo genérico
 *    "Plataforma anterior", sem nunca ser exibido. Nos arquivos dessa
 *    compatibilidade só o slug minúsculo entre aspas é tolerado; qualquer
 *    forma de exibição (capitalizada, com prefixo ou domínio) falha.
 * 2. Histórico imutável: SQL legado e migrations já aplicadas não são
 *    reescritos; eles registram o que foi executado no banco na época.
 *
 * A frase comum do onboarding ("já ... antes", verbo) não é a marca e
 * continua permitida.
 *
 * Limpeza executada em 26/12/2026, sem publicar.
 */

const BRAND = ["estu", "dei"].join("")
const COMMON_PHRASE = new RegExp(`j[aá] ${BRAND} antes`, "gi")

const IGNORED_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  ".vercel",
  ".gradle",
  "coverage",
  "out",
  "build",
  "playwright-report",
  "test-results",
])

const IGNORED_FILES = new Set(["resultado-testes-p0.txt", "tsconfig.tsbuildinfo"])

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".tgz", ".zip",
  ".pdf", ".woff", ".woff2", ".ttf", ".eot", ".mp4", ".mp3", ".wav",
  ".keystore", ".jks", ".aab", ".apk", ".class", ".jar", ".dex",
  ".so", ".dll", ".exe", ".bin", ".dat",
])

/** Arquivos onde só o slug legado entre aspas é tolerado (leitura do banco). */
const COMPAT_SLUG_FILES = new Set([
  "src/features/importacao/lib/origin.ts",
  "src/domain/study-history/study-history.types.ts",
])

/** Histórico já aplicado no banco: não reescrever. */
const HISTORICAL_FILES = new Set([
  "docs/sql-legado/import-origin-platform.sql",
  "docs/sql-legado/backfill-legacy-import.sql",
])
const HISTORICAL_PREFIXES = ["supabase/migrations/"]

function collectFiles(dir: string, root: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) collectFiles(full, root, out)
      continue
    }
    if (!entry.isFile()) continue
    if (IGNORED_FILES.has(entry.name)) continue
    if (entry.name.startsWith(".env")) continue
    if (BINARY_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue
    out.push(path.relative(root, full).split(path.sep).join("/"))
  }
}

test("marca legada de importação não aparece fora da compatibilidade documentada", () => {
  const root = process.cwd()
  const files: string[] = []
  collectFiles(root, root, files)

  const hits: string[] = []
  for (const relative of files) {
    if (relative.toLowerCase().includes(BRAND)) {
      hits.push(`${relative} (nome de arquivo/pasta)`)
      continue
    }
    if (HISTORICAL_FILES.has(relative)) continue
    if (HISTORICAL_PREFIXES.some((prefix) => relative.startsWith(prefix))) continue

    const full = path.join(root, relative)
    if (fs.statSync(full).size > 5_000_000) continue
    let content = fs.readFileSync(full, "utf-8")
    content = content.replace(COMMON_PHRASE, "")
    if (COMPAT_SLUG_FILES.has(relative)) {
      content = content.split(`"${BRAND}"`).join("").split(`'${BRAND}'`).join("")
    }
    const lines = content.split("\n")
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? ""
      if (line.toLowerCase().includes(BRAND)) {
        hits.push(`${relative}:${i + 1}: ${line.trim().slice(0, 160)}`)
        if (hits.length >= 200) break
      }
    }
    if (hits.length >= 200) break
  }

  assert.deepEqual(
    hits,
    [],
    `Referências à marca legada fora da compatibilidade documentada:\n${hits.join("\n")}`,
  )
})
