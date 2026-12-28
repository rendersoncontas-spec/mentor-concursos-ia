// ============================================================================
// Toast rápido e não-bloqueante — 28/12/2026. Por inspeção de fonte, no
// padrão dos wiring tests do repo: a mensagem verde (ex.: "Estudo do ciclo
// iniciado") ficava na frente da tela e segurava o clique de
// pausar/resetar. Trava: duração padrão curta (2s, padrão do sonner é 4s)
// no Toaster central e pointer-events atravessando toast/container no
// globals.css, com botões internos (ação/fechar) ainda clicáveis.
// ============================================================================
// Verificação pelo vigia disparada em 28/12/2026, após o Renderson abrir a
// janela do vigia.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

const read = (path: string) => readFileSync(path, "utf8")

const providers = read("src/components/providers.tsx")
const globals = read("src/app/globals.css")

describe("toast rápido e não-bloqueante", () => {
  it("Toaster central usa duração curta de 2s", () => {
    assert.match(providers, /<Toaster[^>]*duration=\{2000\}/)
  })

  it("clique atravessa container e toast do sonner", () => {
    assert.match(
      globals,
      /\[data-sonner-toaster\][^{]*\{[^}]*pointer-events:\s*none/
    )
    assert.match(
      globals,
      /\[data-sonner-toast\][^{]*\{[^}]*pointer-events:\s*none/
    )
  })

  it("botões dentro do toast continuam clicáveis", () => {
    assert.match(
      globals,
      /\[data-sonner-toast\]\s+button\s*\{[^}]*pointer-events:\s*auto/
    )
  })
})
