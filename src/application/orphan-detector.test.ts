import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"

/**
 * Detector de órfãos / código morto (frente C, 26/12/2026) — sem
 * (primeira rodada provou os suspeitos; allowlists abaixo são a triagem)
 * dependência nova: só node:fs + node:test, roda no `npm test` e no CI.
 *
 * O que ele trava (ratchet, no espírito do test-registry/wiring-ratchet):
 *  1. Arquivo de `src/` inalcançável a partir dos entrypoints reais
 *     (rotas/layouts/route handlers do Next, proxy, instrumentation,
 *     Server Actions com "use server", testes, e2e, scripts e configs).
 *  2. Arquivo de `src/` alcançável SÓ pelos testes (lógica testada mas
 *     nunca ligada no app é suspeita de feature morta).
 *  3. Dependência declarada no package.json sem uso por import, config,
 *     script, CI ou hook — e o inverso: import de pacote não declarado
 *     (dependência fantasma, que só funciona por transitividade).
 *  4. Asset de `public/` sem referência no código/config/migrações.
 *  5. Script manual (scripts/, *.bat, *.ps1, seed-*.mjs) sem justificativa
 *     registrada aqui — script novo precisa dizer para que serve.
 *
 * Fora do inventário, de propósito: `docs/**` (relatórios e SQL legado —
 * histórico, não é fonte; referência em doc NÃO mantém código/asset vivo),
 * `supabase/migrations/**` e `supabase/seeds/**` (histórico aplicado,
 * entrypoint por definição; só entram como corpus de referência de asset,
 * ex.: URL de medalha semeada), `android/**` e `capacitor-www/**`
 * (casca nativa/placeholder do Capacitor), `vendor/**` (tarball do xlsx),
 * gerados (node_modules, .next, relatórios).
 *
 * Allowlist é dívida visível, não lixeira: cada entrada tem motivo e o
 * teste falha se a entrada ficar obsoleta (o suspeito sumiu e a linha
 * ficou) — ao limpar o item, apague a linha na mesma mudança.
 */

// ─── Allowlists (motivo obrigatório) ─────────────────────────────────────

// Suspeitos provados pelo detector em 26/12/2026 (12 arquivos sem
// nenhum import) foram todos apagados no mesmo dia, então a
// allowlist fica vazia — órfão novo falha direto.
const ORPHAN_ALLOWLIST: Record<string, string> = {}

const TEST_ONLY_ALLOWLIST: Record<string, string> = {
  "src/infrastructure/offline/test-support/fake-indexeddb.ts":
    "Suporte de teste (fake de IndexedDB), como src/lib/testing/; só teste deve importar.",
}

const UNUSED_DEP_ALLOWLIST: Record<string, string> = {
  "@capacitor/core":
    "Runtime da casca Android (Capacitor): nenhum import JS hoje porque o app é " +
    "Remote Web (capacitor.config.ts); o pacote é o par do @capacitor/android " +
    "e do @capacitor/cli — remover só junto com a casca nativa.",
}

// Fantasmas provados em 26/12/2026: funcionam por transitividade e
// quebram se o pacote pai mudar a árvore. Correção é declarar direto
// (npm install -D), o que mexe no lock — fora desta frente sem terminal.
const PHANTOM_DEP_ALLOWLIST: Record<string, string> = {
  "@commitlint/types":
    "Tipo JSDoc em commitlint.config.mjs; vem transitivo do @commitlint/cli. Declarar direto.",
  "@electric-sql/pglite":
    "Referência a banco em memória em teste de migração, sem declaração, lock ou node_modules (26/12/2026): declarar direto ou remover a referência.",
  "@eslint/js":
    "Importado em eslint.config.mjs; vem transitivo do eslint. Declarar direto.",
}

const UNREFERENCED_ASSET_ALLOWLIST: Record<string, string> = {}

const MANUAL_SCRIPT_ALLOWLIST: Record<string, string> = {
  "iniciar-vigia.bat": "Um clique para abrir o vigia de testes (vigia-testes.ps1).",
  "iniciar_9router.bat": "Sobe o 9Router local usado pelo Mentor IA (ferramenta externa, não é dependência).",
  "iniciar_mentor.bat": "Um clique para o servidor de desenvolvimento (npm run dev).",
  "publicar_mentor.bat":
    "Publicação manual do Renderson (tsc + build + commit + push); só roda com o sim dele.",
  "rodar-testes-p0.bat": "Fallback manual da verificação completa, gravando resultado-testes-p0.txt.",
  "scripts/apply-import-delete.mjs":
    "Aplica docs/sql-legado/ensure-import-delete.sql via DATABASE_URL; manual e histórico (ago/2026).",
  "scripts/apply-topic-catalog.mjs":
    "Aplica docs/sql-legado/topic-catalog.sql via DATABASE_URL; manual, par do generate-topic-catalog-sql.",
  "scripts/diagnose-cycle.sql": "Diagnóstico somente-leitura do ciclo, para colar no SQL Editor.",
  "scripts/generate-topic-catalog-sql.mjs":
    "Gera docs/sql-legado/topic-catalog.sql a partir de src/application/topic-catalog/catalog.json.",
  "scripts/inspect_db.sql": "Diagnóstico manual do banco (ciclo/sessões), para o SQL Editor.",
  "scripts/inspect_db.ts": "Inspeção manual via Supabase (ciclos/itens/sessões); diagnóstico local.",
  "scripts/mentor-ai-pilot.ts":
    "Piloto controlado do Mentor IA (G2.17–G2.19), uso local do operador com teto de chamadas.",
  "scripts/verify-topic-catalog.mjs": "Confere contagens do catálogo de tópicos aplicado no banco.",
  "seed-disciplines.mjs": "Seed legado manual de disciplinas (node seed-disciplines.mjs).",
  "vigia-testes.ps1": "Vigia automático: roda testes/tipos/lint/build a cada mudança e grava o log.",
}

// ─── Inventário ──────────────────────────────────────────────────────────

const IGNORED_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  ".vercel",
  "coverage",
  "out",
  "build",
  "playwright-report",
  "test-results",
  ".results",
  ".report",
  ".auth",
  "Claude outputs",
])

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (IGNORED_DIRS.has(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full.split("\\").join("/"))
  }
  return out
}

const CODE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]
const NODE_EXTS = [...CODE_EXTS, ".css", ".json", ".png", ".jpg", ".jpeg", ".svg", ".webp", ".ico", ".gif"]
const TEXT_EXTS = new Set([...CODE_EXTS, ".css", ".json", ".md", ".yml", ".yaml", ".html", ".sql", ".gradle", ".bat", ".ps1", ".txt"])

function extOf(file: string): string {
  const base = file.split("/").pop() ?? ""
  const dot = base.lastIndexOf(".")
  return dot > 0 ? base.slice(dot) : ""
}

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return ""
  }
}

const srcFiles = walk("src")
const scriptFiles = walk("scripts")
const e2eFiles = walk("e2e")
const rootFiles = readdirSync(".").filter((name) => {
  try {
    return statSync(name).isFile()
  } catch {
    return false
  }
})
const rootCodeFiles = rootFiles.filter((name) => CODE_EXTS.includes(extOf(name)))
const docsMjsFiles = walk("docs").filter((file) => file.endsWith(".mjs"))

const graphFiles = [...srcFiles, ...scriptFiles, ...e2eFiles, ...rootCodeFiles, ...docsMjsFiles].filter((file) =>
  NODE_EXTS.includes(extOf(file)),
)
const fileSet = new Set(graphFiles)
const textCache = new Map<string, string>()
function textOf(file: string): string {
  const cached = textCache.get(file)
  if (cached !== undefined) return cached
  const text = TEXT_EXTS.has(extOf(file)) ? readText(file) : ""
  textCache.set(file, text)
  return text
}

// ─── Grafo de imports ────────────────────────────────────────────────────

function specifiersOf(file: string): string[] {
  const text = textOf(file)
  const specs: string[] = []
  // Ancorado no início da linha e exigindo `from`: sem isso, string de
  // wiring test contendo "export ... describe(" vira import fantasma.
  const patterns = [
    /^\s*(?:import|export)\s+(?:type\s+)?[^'";]*?\bfrom\s+['"]([^'"]+)['"]/gm,
    /^\s*import\s+['"]([^'"]+)['"]/gm,
    /import\s*\(\s*['"`]([^'"`$]+)(?:\$\{[^}]*)?['"`]/g,
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g,
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const spec = match[1]
      if (spec) specs.push(spec)
    }
  }
  return specs
}

function normalizePosix(path: string): string {
  const parts: string[] = []
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") parts.pop()
    else parts.push(part)
  }
  return parts.join("/")
}

function resolveLocal(fromFile: string, spec: string): string[] {
  let base: string
  if (spec.startsWith("@/")) {
    base = normalizePosix(`src/${spec.slice(2)}`)
  } else if (spec.startsWith("./") || spec.startsWith("../")) {
    const dir = fromFile.split("/").slice(0, -1).join("/")
    base = normalizePosix(`${dir}/${spec}`)
  } else {
    return []
  }
  // Import dinâmico com prefixo (ex.: `./temas/${nome}`): o specifier
  // capturado é o prefixo; tudo sob ele conta como alcançável
  // (conservador: prefere falso-vivo a falso-órfão).
  if (base.endsWith("/")) {
    return graphFiles.filter((file) => file.startsWith(base))
  }
  const candidates = [base, ...NODE_EXTS.map((ext) => `${base}${ext}`), ...NODE_EXTS.map((ext) => `${base}/index${ext}`)]
  return candidates.filter((candidate) => fileSet.has(candidate))
}

const edges = new Map<string, string[]>()
for (const file of graphFiles) {
  const targets: string[] = []
  for (const spec of specifiersOf(file)) targets.push(...resolveLocal(file, spec))
  // Referência por caminho literal (ex.: script que lê
  // "src/application/topic-catalog/catalog.json" com readFileSync):
  // não é import, mas mantém o arquivo vivo.
  // O próprio detector lista os órfãos na allowlist: ele não pode
  // mantê-los vivos (nem como "só-teste").
  const literalSource = file === "src/application/orphan-detector.test.ts" ? "" : textOf(file)
  for (const match of literalSource.matchAll(/src\/[A-Za-z0-9_@.()[\]-]+(?:\/[A-Za-z0-9_@.()[\]-]+)+/g)) {
    const target = match[0]
    if (target !== file && fileSet.has(target)) targets.push(target)
  }
  edges.set(file, targets)
}

const NEXT_SPECIAL = new Set([
  "page",
  "layout",
  "template",
  "loading",
  "error",
  "global-error",
  "not-found",
  "default",
  "route",
  "manifest",
  "robots",
  "sitemap",
  "icon",
  "apple-icon",
  "opengraph-image",
  "twitter-image",
])

function isRoot(file: string, includeTests: boolean): boolean {
  if (file.startsWith("scripts/") || file.startsWith("e2e/") || file.startsWith("docs/")) return true
  if (!file.includes("/")) return true // config/seed da raiz
  if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) return includeTests
  if (file.endsWith(".d.ts")) return true // declaração ambiente/tipos
  // package.json interno (ex.: {"type":"module"} do stats-engine) é
  // fronteira de módulo, não código: entrypoint de configuração.
  if (file.endsWith("/package.json")) return true
  if (
    file === "src/proxy.ts" ||
    file === "src/middleware.ts" ||
    file === "src/instrumentation.ts" ||
    file === "src/instrumentation-client.ts"
  ) {
    return true
  }
  if (file.startsWith("src/app/")) {
    const base = (file.split("/").pop() ?? "").replace(/\.(e2e\.)?(tsx|ts|jsx|js)$/, "")
    if (NEXT_SPECIAL.has(base)) return true
    // Metadata files do Next: icon.png/apple-icon.png/favicon.ico/
    // opengraph-image.png na pasta da rota são entrypoint por convenção.
    const stem = (file.split("/").pop() ?? "").replace(/\.[^.]+$/, "")
    if (NEXT_SPECIAL.has(stem) || stem === "favicon") return true
  }
  // Server Action: invocável pelo framework (form action), mesmo que
  // nenhum import a alcance a partir de uma rota.
  const head = textOf(file).slice(0, 1000)
  if (head.includes('"use server"') || head.includes("'use server'")) return true
  return false
}

function reachable(includeTests: boolean): Set<string> {
  const seen = new Set<string>()
  const queue = graphFiles.filter((file) => isRoot(file, includeTests))
  for (const file of queue) seen.add(file)
  while (queue.length > 0) {
    const file = queue.pop() ?? ""
    for (const target of edges.get(file) ?? []) {
      if (!seen.has(target)) {
        seen.add(target)
        queue.push(target)
      }
    }
  }
  return seen
}

function assertAllowlist(label: string, suspects: string[], allowlist: Record<string, string>, hint: string): void {
  const allowed = Object.keys(allowlist).sort()
  const sorted = [...suspects].sort()
  const unlisted = sorted.filter((item) => !(item in allowlist))
  const stale = allowed.filter((item) => !sorted.includes(item))
  const noReason = allowed.filter((item) => (allowlist[item] ?? "").trim().length < 10)
  assert.deepEqual(
    { unlisted, stale, noReason },
    { unlisted: [], stale: [], noReason: [] },
    `${label}\n${hint}\nSem justificativa na allowlist:\n${unlisted.join("\n") || "(nenhum)"}` +
      `\nEntradas obsoletas (apague a linha):\n${stale.join("\n") || "(nenhuma)"}` +
      `\nEntradas sem motivo:\n${noReason.join("\n") || "(nenhuma)"}`,
  )
}

// ─── 1/2. Órfãos e só-teste em src/ ──────────────────────────────────────

test("nenhum arquivo de src/ órfão (inalcançável dos entrypoints)", () => {
  const alive = reachable(true)
  const orphans = srcFiles.filter(
    (file) => NODE_EXTS.includes(extOf(file)) && !alive.has(file) && !isRoot(file, true),
  )
  assertAllowlist(
    "Arquivo(s) de src/ que nada alcança (nem rota, action, teste, script ou config).",
    orphans,
    ORPHAN_ALLOWLIST,
    "Apague o arquivo morto ou registre o motivo na ORPHAN_ALLOWLIST deste teste.",
  )
})

test("nenhum arquivo de src/ vivo só pelos testes sem justificativa", () => {
  const aliveWithTests = reachable(true)
  const aliveWithoutTests = reachable(false)
  const testOnly = srcFiles.filter(
    (file) =>
      NODE_EXTS.includes(extOf(file)) &&
      aliveWithTests.has(file) &&
      !aliveWithoutTests.has(file) &&
      !file.endsWith(".test.ts") &&
      !file.startsWith("src/lib/testing/"),
  )
  assertAllowlist(
    "Arquivo(s) alcançável(is) só a partir de *.test.ts — testado, mas nunca ligado no app.",
    testOnly,
    TEST_ONLY_ALLOWLIST,
    "Ligue no app, apague, ou registre o motivo na TEST_ONLY_ALLOWLIST deste teste.",
  )
})

// ─── 3. Dependências ─────────────────────────────────────────────────────

interface PackageJson {
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  "lint-staged"?: Record<string, string[]>
}

const pkg = JSON.parse(readText("package.json")) as PackageJson
const declared = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }

const NODE_BUILTINS = new Set([
  "assert", "buffer", "child_process", "crypto", "events", "fs", "http",
  "https", "net", "os", "path", "process", "stream", "url", "util",
  "worker_threads", "zlib",
])

function packageNameOf(spec: string): string | null {
  if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("@/") || spec.startsWith("node:")) return null
  // Specifier válido de pacote; o resto é texto de teste/comentário que
  // o regex pescou (ex.: "@/application\\" escapado, fragmento de string).
  if (!/^(@[a-z0-9][a-z0-9-._~]*\/)?[a-z0-9][a-z0-9-._~]*(\/[A-Za-z0-9-._~]+)*$/.test(spec)) return null
  const parts = spec.split("/")
  let name: string | null
  if (spec.startsWith("@")) name = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : spec
  else name = parts[0] ?? null
  if (name === null || NODE_BUILTINS.has(name)) return null
  return name
}

const importedPackages = new Set<string>()
for (const file of graphFiles) {
  for (const spec of specifiersOf(file)) {
    const name = packageNameOf(spec)
    if (name) importedPackages.add(name)
  }
}

// Evidência textual fora de import: config que cita o pacote pelo nome
// (postcss, commitlint extends, prettier plugins), binário em script/CI/
// hook e plataforma nativa (gradle do Capacitor). Doc NÃO conta.
const configCorpusFiles = [
  "package.json",
  "components.json",
  "vercel.json",
  "postcss.config.mjs",
  "commitlint.config.mjs",
  ".github/workflows/ci.yml",
  "android/capacitor.settings.gradle",
  "android/settings.gradle",
  "capacitor-www/index.html",
  ...rootFiles.filter((name) => name.startsWith(".prettierrc") || name.startsWith("prettier.config.")),
  ...walk(".husky"),
]
const configCorpus = configCorpusFiles.map((file) => readText(file)).join("\n")

const BINARY_TO_PACKAGE: Record<string, string> = {
  tsc: "typescript",
  eslint: "eslint",
  prettier: "prettier",
  husky: "husky",
  "lint-staged": "lint-staged",
  playwright: "@playwright/test",
  tsx: "tsx",
  next: "next",
  cap: "@capacitor/cli",
  commitlint: "@commitlint/cli",
}

function depHasEvidence(name: string): boolean {
  if (importedPackages.has(name)) return true
  // @types/* é consumido pelo tsc, não por import: vale se o pacote de
  // runtime correspondente está declarado (ou é builtin do Node).
  if (name.startsWith("@types/")) {
    const runtime = name.slice("@types/".length)
    if (runtime === "node" || runtime in declared) return true
  }
  // Nome citado em config/CI/hook/gradle (fora da própria declaração no
  // package.json: a linha `"nome": "versão"` não é evidência de uso).
  // Só a linha de declaração com versão (`"nome": "^1.2.3"`) sai; uso em
  // config (`"@tailwindcss/postcss": {}` no postcss.config) é evidência.
  const corpusWithoutDeclaration = configCorpus
    .split("\n")
    .filter((line) => !line.includes(`"${name}": "`))
    .join("\n")
  if (corpusWithoutDeclaration.includes(name)) return true
  for (const [binary, packageName] of Object.entries(BINARY_TO_PACKAGE)) {
    if (packageName === name && new RegExp(`\\b${binary}\\b`).test(corpusWithoutDeclaration)) return true
  }
  return false
}

test("nenhuma dependência declarada sem uso (import/config/script/CI/hook)", () => {
  const unused = Object.keys(declared).filter((name) => !depHasEvidence(name))
  assertAllowlist(
    "Dependência(s) no package.json sem evidência de uso.",
    unused,
    UNUSED_DEP_ALLOWLIST,
    "Remova com `npm uninstall <pacote>` (atualiza package.json E package-lock juntos) " +
      "ou registre o motivo na UNUSED_DEP_ALLOWLIST. Não edite só o package.json: " +
      "o lock dessincronizado quebra o `npm ci` do CI.",
  )
})

test("nenhum import de pacote não declarado (dependência fantasma)", () => {
  const phantom = [...importedPackages].filter((name) => !(name in declared))
  assertAllowlist(
    "Pacote(s) importado(s) sem estar no package.json — funciona só por transitividade.",
    phantom,
    PHANTOM_DEP_ALLOWLIST,
    "Declare a dependência direta (npm install) ou registre o motivo na PHANTOM_DEP_ALLOWLIST.",
  )
})

// ─── 4. Assets de public/ ────────────────────────────────────────────────

test("nenhum asset de public/ sem referência", () => {
  // Teste/e2e citando o asset não o mantém vivo no app (mesma regra do
  // arquivo só-teste): corpus é código de produção, config e migração.
  const corpusFiles = [
    ...srcFiles.filter((file) => !file.endsWith(".test.ts")),
    ...scriptFiles,
    ...rootCodeFiles,
    "components.json",
    "vercel.json",
    "README.md",
    "capacitor-www/index.html",
    ...walk("supabase/migrations"),
    ...walk("supabase/seeds"),
  ]
  const corpus = corpusFiles
    // O próprio detector cita exemplos de caminho em comentário; ele não
    // pode manter asset vivo.
    .filter((file) => file !== "src/application/orphan-detector.test.ts")
    .filter((file) => TEXT_EXTS.has(extOf(file)))
    .map((file) => textOf(file) || readText(file))
    .join("\n")

  const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const unreferenced = walk("public").filter((asset) => {
    const rel = asset.slice("public/".length)
    const url = `/${rel}`
    if (corpus.includes(url) || corpus.includes(rel)) return false
    const base = rel.split("/").pop() ?? rel
    if (new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegExp(base)}`).test(corpus)) return false
    // Referência dinâmica por prefixo: `/conquistas/medalha-${tier}.webp`
    // ou `/conquistas/${arquivo}` — o prefixo literal consta no código.
    const dir = url.slice(0, url.lastIndexOf("/") + 1)
    if (corpus.includes(`${dir}\${`)) return false
    const prefix = url.replace(/-[^-/]*(\.[^.]+)$/, "-")
    if (prefix !== url && corpus.includes(prefix)) return false
    return true
  })
  assertAllowlist(
    "Asset(s) de public/ que código, config e migrações não referenciam.",
    unreferenced,
    UNREFERENCED_ASSET_ALLOWLIST,
    "Apague o asset morto (com backup) ou registre o motivo na UNREFERENCED_ASSET_ALLOWLIST " +
      "(ex.: convenção do navegador).",
  )
})

// ─── 5. Scripts manuais justificados ─────────────────────────────────────

test("todo script manual tem justificativa registrada", () => {
  const manual = [
    ...scriptFiles,
    ...rootFiles.filter((name) => name.endsWith(".bat") || name.endsWith(".ps1") || /^seed-.*\.mjs$/.test(name)),
  ]
  assertAllowlist(
    "Script(s) manual(is) sem justificativa neste detector.",
    manual,
    MANUAL_SCRIPT_ALLOWLIST,
    "Registre para que o script serve na MANUAL_SCRIPT_ALLOWLIST ou apague o script morto.",
  )
})
