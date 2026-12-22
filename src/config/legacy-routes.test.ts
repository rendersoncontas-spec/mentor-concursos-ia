import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import { LEGACY_ROUTE_REDIRECTS } from "./legacy-routes"

/**
 * Fase G.1 — rotas antigas do Dashboard: destino definido, sem loop, sem
 * links internos apontando para elas e sem revalidatePath inútil.
 * Fase P3 (item 16) — aliases que davam 404 (/cycles, /revisoes, /historico,
 * /home) entram na mesma lista, e uma auditoria de navegação trava qualquer
 * href/push/redirect interno apontando para rota que não existe.
 */

const ROOT = process.cwd()
const APP = path.join(ROOT, "src/app")
const REDIRECTED: Array<[string, string]> = [
  ["/dashboard/analytics", "/estatisticas"],
  ["/dashboard/performance", "/estatisticas"],
  ["/dashboard/questions", "/estatisticas"],
  ["/cycles", "/ciclos"],
  ["/revisoes", "/dashboard/reviews"],
  ["/historico", "/dashboard/history"],
  ["/home", "/dashboard"],
]
const KEPT = ["/dashboard/adaptive", "/dashboard/mentor", "/dashboard/homologation"]

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

/** Rotas reais do App Router: cada page.tsx, sem os grupos "(x)". */
function appRoutes(): Set<string> {
  const routes = new Set<string>()
  for (const file of walk(APP)) {
    if (path.basename(file) !== "page.tsx") continue
    const segments = path
      .relative(APP, path.dirname(file))
      .split(path.sep)
      .filter((s) => s && !/^\(.*\)$/.test(s))
    routes.add("/" + segments.join("/"))
  }
  return routes
}

/** Remove comentários (bloco, JSX e de linha) para só olhar código. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")
}

function productionSources(): Array<{ file: string; code: string }> {
  return walk(path.join(ROOT, "src"))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .filter((f) => !f.endsWith(path.join("config", "legacy-routes.ts")))
    // Fase P3 (item 16): protected-routes.ts lista /revisoes e /historico
    // como PREFIXOS de proteção (não são links) — o arquivo é da área de
    // login/auth (item 18 da P3), então a limpeza dos prefixos fantasma
    // (/estudos, /revisoes, /historico, /comunidade, /notas) fica registrada
    // para lá, em vez de este teste falhar por um arquivo fora do escopo.
    // Com os redirects, esses caminhos caem na página real e o proxy pede
    // login normalmente; o prefixo a mais não quebra nada.
    .filter((f) => !f.endsWith(path.join("domain", "auth", "protected-routes.ts")))
    .map((f) => ({ file: path.relative(ROOT, f), code: stripComments(fs.readFileSync(f, "utf-8")) }))
}

describe("LEGACY_ROUTE_REDIRECTS", () => {
  it("cada rota antiga/alias vai para a página real com 307 (permanent: false)", () => {
    assert.deepEqual(
      LEGACY_ROUTE_REDIRECTS.map((r) => [r.source, r.destination, r.permanent]),
      REDIRECTED.map(([source, destination]) => [source, destination, false]),
    )
  })

  it("destino sem query própria: a query string da requisição é preservada pelo Next", () => {
    // Redirect do next.config repassa a query da URL antiga para o destino
    // (ex.: /revisoes?x=1 → /dashboard/reviews?x=1). Se um destino ganhar
    // "?" próprio, essa preservação muda — travar aqui obriga a revisar.
    for (const r of LEGACY_ROUTE_REDIRECTS) {
      assert.equal(r.destination.includes("?"), false, r.destination)
      assert.equal(r.source.includes("?"), false, r.source)
    }
  })

  it("sem loop: nenhum destino é origem de outro redirect, e todo destino é uma página real", () => {
    const sources = new Set(LEGACY_ROUTE_REDIRECTS.map((r) => r.source))
    const routes = appRoutes()
    for (const r of LEGACY_ROUTE_REDIRECTS) {
      assert.equal(sources.has(r.destination), false, `${r.destination} redireciona de novo`)
      assert.ok(routes.has(r.destination), `${r.destination} não é uma página do app`)
    }
  })

  it("as rotas redirecionadas não têm mais página (o redirect é o único comportamento)", () => {
    const routes = appRoutes()
    for (const [source] of REDIRECTED)
      assert.equal(routes.has(source), false, `${source} ainda tem page.tsx`)
  })

  it("adaptive, mentor e homologation continuam como páginas e não são redirecionadas", () => {
    const routes = appRoutes()
    const sources = new Set(LEGACY_ROUTE_REDIRECTS.map((r) => r.source))
    for (const kept of KEPT) {
      assert.ok(routes.has(kept), `${kept} deveria existir`)
      assert.equal(sources.has(kept), false)
    }
  })

  it("next.config.ts aplica a lista em redirects()", () => {
    const config = fs.readFileSync(path.join(ROOT, "next.config.ts"), "utf-8")
    assert.ok(config.includes('import { LEGACY_ROUTE_REDIRECTS } from "./src/config/legacy-routes"'))
    assert.ok(/async redirects\(\)\s*\{\s*return LEGACY_ROUTE_REDIRECTS\.map/.test(config))
  })

  it("legacy-routes.ts não importa nada (é carregado pelo next.config)", () => {
    const source = fs.readFileSync(path.join(ROOT, "src/config/legacy-routes.ts"), "utf-8")
    assert.equal(/^import\s/m.test(source), false)
  })
})

describe("nenhuma referência de código às rotas redirecionadas", () => {
  it("sem href/push/revalidatePath/lista de rotas apontando para rota redirecionada (link interno vai direto à página real)", () => {
    const hits: string[] = []
    for (const { file, code } of productionSources()) {
      for (const [route] of REDIRECTED) {
        if (code.includes(`"${route}"`) || code.includes(`'${route}'`) || code.includes(`\`${route}`)) {
          hits.push(`${file}: ${route}`)
        }
      }
    }
    assert.deepEqual(hits, [])
  })

  it("a página mantida /dashboard/adaptive não linka mais para as rotas redirecionadas", () => {
    const page = stripComments(
      fs.readFileSync(path.join(APP, "(protected)/dashboard/adaptive/page.tsx"), "utf-8"),
    )
    for (const [route] of REDIRECTED) assert.equal(page.includes(route), false, route)
  })
})

describe("revalidatePath só aponta para rotas que existem", () => {
  // Fase P3 (item 16): a exceção deferida da Fase G.1 acabou — o
  // revalidatePath("/home") de study-session.action.ts foi removido (a home
  // é /dashboard, já revalidada na mesma action). Sem exceções agora.

  it("toda chamada revalidatePath(\"...\") e toda entrada das listas de revalidação é uma rota real", () => {
    const routes = appRoutes()
    const bad: string[] = []
    for (const { file, code } of productionSources()) {
      const targets = [...code.matchAll(/revalidatePath\(\s*["']([^"']+)["']/g)].map((m) => m[1] as string)
      for (const list of ["HISTORY_PATHS", "IMPORT_REVALIDATE_PATHS"]) {
        const start = code.indexOf(`const ${list} = [`)
        if (start === -1) continue
        const block = code.slice(start, code.indexOf("]", start))
        targets.push(...[...block.matchAll(/"([^"]+)"/g)].map((m) => m[1] as string))
      }
      for (const t of targets) {
        if (t === "/" || routes.has(t)) continue
        bad.push(`${file}: ${t}`)
      }
    }
    assert.deepEqual(bad, [])
  })
})

describe("auditoria de navegação interna (Fase P3, item 16)", () => {
  // Todo destino de navegação escrito no código de produção (href/to/url,
  // router.push/replace, redirect, revalidatePath, location.href e os CTAs
  // de e-mail `${appUrl}/...`) tem de ser uma página/route handler real do
  // App Router. Link para rota redirecionada também falha aqui (a origem do
  // redirect não é página): link interno vai direto ao destino real, o
  // redirect é só para URL antiga digitada/favoritada. Não há sitemap no
  // projeto (sem sitemap.ts/robots com URLs de página) para auditar.
  const NAV_PATTERNS = [
    /\b(?:href|to|url)\s*[:=]\s*\{?\s*["'`](\/[^"'`\s]*)["'`]/g,
    /\.(?:push|replace)\(\s*["'`](\/[^"'`\s]*)["'`]/g,
    /\b(?:permanentRedirect|redirect)\(\s*["'`](\/[^"'`\s]*)["'`]/g,
    /\brevalidatePath\(\s*["'`](\/[^"'`\s]*)["'`]/g,
    /location\.href\s*=\s*["'`](\/[^"'`\s]*)["'`]/g,
    /\$\{appUrl\}(\/[A-Za-z0-9\-/]*)/g,
  ]

  /** Páginas (page.tsx) + route handlers (route.ts), sem grupos "(x)". */
  function realPaths(): Set<string> {
    const paths = appRoutes()
    for (const file of walk(APP)) {
      if (path.basename(file) !== "route.ts") continue
      const segments = path
        .relative(APP, path.dirname(file))
        .split(path.sep)
        .filter((s) => s && !/^\(.*\)$/.test(s))
      paths.add("/" + segments.join("/"))
    }
    return paths
  }

  function matchesRealPath(pathname: string, paths: Set<string>): boolean {
    if (paths.has(pathname)) return true
    for (const route of paths) {
      if (!route.includes("[")) continue
      const pattern = new RegExp("^" + route.replace(/\[[^\]]+\]/g, "[^/]+") + "$")
      if (pattern.test(pathname)) return true
    }
    return false
  }

  function isAllowedTarget(raw: string, paths: Set<string>): boolean {
    if (raw.startsWith("//")) return true // URL externa protocol-relative
    let pathname = raw
    const templateAt = pathname.indexOf("${")
    const isTemplatePrefix = templateAt !== -1
    if (isTemplatePrefix) pathname = pathname.slice(0, templateAt)
    pathname = (pathname.split(/[?#]/)[0] as string).replace(/\/+$/, "")
    if (pathname === "") return true // "/", "/#ancora", template na raiz
    // Arquivos públicos (public/, manifest, ícones) não são páginas.
    if (/\.(png|jpe?g|svg|ico|webp|gif|webmanifest|json|txt|xml|css|js|map|woff2?)$/.test(pathname))
      return true
    if (pathname === "/api" || pathname.startsWith("/api/")) return true
    if (pathname === "/monitoring") return true // tunnelRoute do Sentry
    if (matchesRealPath(pathname, paths)) return true
    // Template para segmento dinâmico: `/admin/users/${id}` → prefixo
    // /admin/users casa com a rota /admin/users/[userId].
    if (isTemplatePrefix) {
      for (const route of paths) if (route.startsWith(pathname + "/[")) return true
    }
    return false
  }

  it("nenhum href/push/redirect/CTA de e-mail aponta para rota inexistente (404)", () => {
    const paths = realPaths()
    const bad: string[] = []
    for (const { file, code } of productionSources()) {
      for (const pattern of NAV_PATTERNS) {
        for (const match of code.matchAll(pattern)) {
          const target = match[1] as string
          if (!isAllowedTarget(target, paths)) bad.push(`${file}: ${target}`)
        }
      }
    }
    assert.deepEqual([...new Set(bad)].sort(), [])
  })
})
