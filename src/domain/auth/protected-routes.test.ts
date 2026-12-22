import assert from "node:assert/strict"
import test from "node:test"

import { isProtectedPath, PROTECTED_ROUTE_PREFIXES } from "./protected-routes"

// Toda rota real de src/app/(protected)/**/page.tsx (levantada manualmente em
// 2026-09 durante o QA funcional). Se uma rota nova for adicionada aqui e o
// middleware nao for atualizado, este teste falha - e' a rede de seguranca
// contra a lacuna que permitia acesso anonimo a /assinatura, /disciplines,
// /doacao, /edital, /pedidos-editais e /study-plan.
const REAL_PROTECTED_PAGES = [
  "/admin",
  "/admin/users/abc123",
  "/assinatura",
  "/biblioteca",
  "/ciclos",
  "/concursos",
  "/conquistas",
  "/dashboard",
  "/dashboard/adaptive",
  "/dashboard/history",
  "/dashboard/homologation",
  "/dashboard/mentor",
  "/dashboard/reviews",
  "/dashboard/study-session",
  "/disciplines",
  "/doacao",
  "/edital",
  "/estatisticas",
  "/mentor",
  "/onboarding",
  "/pedidos-editais",
  "/planejamento",
  "/planos",
  "/profile",
  "/ranking",
  "/simulados",
  "/study-plan",
]

test("isProtectedPath: cobre todas as rotas reais de src/app/(protected)", () => {
  for (const path of REAL_PROTECTED_PAGES) {
    assert.equal(isProtectedPath(path), true, `rota protegida real nao coberta pelo middleware: ${path}`)
  }
})

test("isProtectedPath: rotas antigas que viraram redirect (Fase G.1) continuam cobertas pelo proxy", () => {
  // /dashboard/analytics, /performance e /questions nao tem mais page.tsx
  // (redirect em src/config/legacy-routes.ts). Se o redirect for removido um
  // dia, o prefixo /dashboard ainda exige login.
  for (const path of ["/dashboard/analytics", "/dashboard/performance", "/dashboard/questions"]) {
    assert.equal(isProtectedPath(path), true, path)
  }
})

test("isProtectedPath: nao marca rotas publicas/de auth como protegidas", () => {
  assert.equal(isProtectedPath("/login"), false)
  assert.equal(isProtectedPath("/register"), false)
  assert.equal(isProtectedPath("/forgot-password"), false)
  assert.equal(isProtectedPath("/"), false)
})

test("isProtectedPath: bug encontrado no QA funcional (2026-09) - regressao", () => {
  // Estas 7 rotas existiam como paginas reais mas nao estavam na lista do
  // middleware antes da correcao; usuario anonimo conseguia abri-las sem
  // ser redirecionado para /login.
  assert.equal(isProtectedPath("/assinatura"), true)
  assert.equal(isProtectedPath("/ciclos"), true)
  assert.equal(isProtectedPath("/disciplines"), true)
  assert.equal(isProtectedPath("/doacao"), true)
  assert.equal(isProtectedPath("/edital"), true)
  assert.equal(isProtectedPath("/pedidos-editais"), true)
  assert.equal(isProtectedPath("/study-plan"), true)
})

test("PROTECTED_ROUTE_PREFIXES: nao tem prefixos duplicados", () => {
  const unique = new Set(PROTECTED_ROUTE_PREFIXES)
  assert.equal(unique.size, PROTECTED_ROUTE_PREFIXES.length)
})

test("isProtectedPath: A4 - prefixos fantasma sem pagina nem redirect legado sairam", () => {
  // /estudos, /comunidade e /notas nao tem page.tsx em
  // src/app/(protected)/ nem entrada em src/config/legacy-routes.ts.
  for (const path of ["/estudos", "/comunidade", "/notas"]) {
    assert.equal(isProtectedPath(path), false, `prefixo fantasma voltou: ${path}`)
    assert.equal((PROTECTED_ROUTE_PREFIXES as readonly string[]).includes(path), false, path)
  }
})

test("isProtectedPath: A4 - redirects legados da P3 continuam atras de login", () => {
  // /revisoes e /historico sao redirects de src/config/legacy-routes.ts
  // (P3) para /dashboard/reviews e /dashboard/history; o prefixo fica
  // para o caminho antigo nao abrir sem sessao se o redirect sair.
  assert.equal(isProtectedPath("/revisoes"), true)
  assert.equal(isProtectedPath("/historico"), true)
})

test("PROTECTED_ROUTE_PREFIXES: A4 - todo prefixo e rota real ou redirect legado", () => {
  // Segmentos de topo reais de src/app/(protected)/ (conferidos contra
  // os page.tsx do projeto) + os dois redirects legados mantidos acima.
  const realTopSegments = new Set([
    "/admin",
    "/assinatura",
    "/biblioteca",
    "/ciclos",
    "/concursos",
    "/conquistas",
    "/dashboard",
    "/disciplines",
    "/doacao",
    "/edital",
    "/estatisticas",
    "/mentor",
    "/onboarding",
    "/pedidos-editais",
    "/planejamento",
    "/planos",
    "/profile",
    "/ranking",
    "/simulados",
    "/study-plan",
  ])
  const legacyRedirectSources = new Set(["/revisoes", "/historico"])
  for (const prefix of PROTECTED_ROUTE_PREFIXES) {
    assert.equal(
      realTopSegments.has(prefix) || legacyRedirectSources.has(prefix),
      true,
      `prefixo sem pagina real nem redirect legado: ${prefix}`,
    )
  }
})
