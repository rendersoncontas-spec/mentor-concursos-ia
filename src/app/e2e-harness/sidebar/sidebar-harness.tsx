"use client"

import { useState } from "react"

import { AppSidebar } from "@/components/layout/sidebar"

/**
 * Fase 4 (qualidade, 25/12/2026) — sidebar real (AppSidebar) com estado
 * de drawer local, sem sessão e sem banco. Trava o padrão compacto único
 * de 25/12/2026 no navegador: 232px em toda largura, ícone + rótulo
 * sempre visíveis, sem modo recolhido. Só existe com a flag do harness.
 */
export function SidebarHarness() {
  const [isOpen, setIsOpen] = useState(false)
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      <AppSidebar isOpen={isOpen} onClose={() => setIsOpen(false)} />
      <main className="min-w-0 flex-1 p-4">
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="rounded-md border border-border px-3 py-2 text-sm md:hidden"
        >
          Abrir menu
        </button>
        <h1 className="type-h2 mt-4 text-foreground">Harness E2E — sidebar</h1>
        <p className="type-secondary mt-2">
          Página de teste com dados sintéticos. Só existe quando a flag do harness está ligada.
        </p>
      </main>
    </div>
  )
}
