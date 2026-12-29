// ============================================================================
// Auditoria visual frente A — 29/12/2026 (layout global, sidebar, barra
// inferior, páginas públicas, globals.css, toast). Por inspeção de fonte,
// no padrão dos wiring tests do repo: trava as correções claras para não
// regredirem — dvh nas telas globais, toast dentro da viewport, formulários
// públicos na mesma altura do login, links com piso de toque e sem classe
// morta, foco do drawer/menu e rótulo da barra inferior legível.
// ============================================================================

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

// Comentários citam de propósito o padrão proibido (ex.: o layout de auth
// explica "<p>, não <h1>" num comentário JSX); a trava é sobre o código,
// não sobre o comentário que documenta a decisão.
const semComentarios = (source: string) =>
  source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1")

const globals = read("src/app/globals.css")
const rootLayout = read("src/app/layout.tsx")
const errorPage = read("src/app/error.tsx")
const notFound = read("src/app/not-found.tsx")
const loading = read("src/app/loading.tsx")
const globalError = read("src/app/global-error.tsx")
const authLayout = read("src/app/(auth)/layout.tsx")
const registerPage = read("src/app/(auth)/register/page.tsx")
const forgotPage = read("src/app/(auth)/forgot-password/page.tsx")
const loginForm = read("src/features/auth/components/login-form.tsx")
const registerForm = read("src/features/auth/components/register-form.tsx")
const forgotForm = read("src/features/auth/components/forgot-password-form.tsx")
const updateForm = read("src/features/auth/components/update-password-form.tsx")
const sidebar = read("src/components/layout/sidebar.tsx")
const bottomNav = read("src/components/layout/mobile-bottom-nav.tsx")
const header = read("src/components/layout/header.tsx")

describe("auditoria visual A — telas globais em dvh", () => {
  it("raiz, erro, 404 e loading sem vh/screen", () => {
    for (const source of [rootLayout, errorPage, notFound, loading]) {
      assert.ok(source.includes("min-h-dvh"))
      assert.doesNotMatch(source, /min-h-screen|h-screen/)
    }
  })

  it("loading anunciado e erro sem promessa de notificação", () => {
    assert.ok(loading.includes('role="status"'))
    assert.doesNotMatch(errorPage, /já foi notificada/)
  })

  it("erro global em português, sem página padrão do Next", () => {
    assert.ok(globalError.includes('lang="pt-BR"'))
    assert.doesNotMatch(globalError, /NextError/)
  })
})

describe("auditoria visual A — toast dentro da tela", () => {
  it("largura do sonner limitada à viewport e palavra longa quebra", () => {
    assert.ok(globals.includes("--width: min(356px, calc(100vw - 2rem))"))
    assert.match(globals, /\[data-sonner-toast\] \{[^}]*overflow-wrap: anywhere/)
  })
})

describe("auditoria visual A — páginas públicas", () => {
  it("auth sem dois h1 e sem respiro exagerado", () => {
    assert.doesNotMatch(semComentarios(authLayout), /<h1/)
    assert.ok(authLayout.includes("p-5 sm:p-8 lg:p-10"))
  })

  it("links de rodapé com toque de 40px e sem classe morta", () => {
    for (const source of [registerPage, forgotPage]) {
      assert.ok(source.includes("min-h-10"))
      assert.doesNotMatch(source, /text-brand/)
    }
  })

  it("cadastro/recuperar/redefinir na altura do login (h-11)", () => {
    for (const source of [registerForm, forgotForm, updateForm]) {
      assert.ok(source.includes("h-11 bg-background"))
      assert.ok(source.includes("h-11 w-full font-semibold"))
    }
    assert.ok(registerForm.includes('autoComplete="new-password"'))
    assert.ok(registerForm.includes("break-all"))
  })

  it("erro de formulário público dura mais que o toast rápido", () => {
    for (const source of [registerForm, forgotForm, updateForm]) {
      assert.ok(source.includes("duration: 6000"))
    }
  })

  it("mostrar senha alcançável por teclado", () => {
    assert.doesNotMatch(loginForm, /tabIndex=\{-1\}/)
    assert.ok(loginForm.includes("aria-pressed={showPassword}"))
  })
})

describe("auditoria visual A — sidebar, barra inferior e header", () => {
  it("drawer aberto recebe foco e fim do menu respeita safe-area", () => {
    assert.ok(sidebar.includes("closeButtonRef.current?.focus()"))
    assert.ok(sidebar.includes("env(safe-area-inset-bottom,0px)"))
  })

  it("barra inferior: rótulo de 11px truncável e ativo além da cor", () => {
    assert.ok(bottomNav.includes("text-[11px]"))
    assert.doesNotMatch(bottomNav, /text-\[10px\]/)
    assert.ok(bottomNav.includes("max-w-full truncate"))
    assert.ok(bottomNav.includes("inset-x-4 top-0 h-0.5"))
  })

  it("menu do usuário: Escape devolve foco e largura cabe na tela", () => {
    assert.ok(header.includes("menuButtonRef.current?.focus()"))
    assert.ok(header.includes("max-w-[calc(100vw-2rem)]"))
  })
})
