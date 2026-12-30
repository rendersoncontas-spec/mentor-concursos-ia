"use client"

import React, { useState } from "react"

import dynamic from "next/dynamic" 

import { FloatingActionButton } from "@/components/layout/floating-action-button"
import { AppHeader } from "@/components/layout/header"
import { MobileBottomNav } from "@/components/layout/mobile-bottom-nav" 
import { AppSidebar } from "@/components/layout/sidebar"
import { SupportModeBanner } from "@/components/layout/support-mode-banner"
import type { ActiveSupportSession, UserRole } from "@/application/admin/auth-guard"

// Paleta de comandos (Ctrl+K): chunk sob demanda, montada no primeiro uso.
const CommandPalette = dynamic(
  () =>
    import("@/components/layout/command-palette").then((mod) => mod.CommandPalette),
  { ssr: false },
)

interface ProtectedLayoutClientProps {
  userEmail: string
  userName: string
  userId: string
  avatarUrl?: string | null
  userRole?: UserRole
  supportSession?: ActiveSupportSession | null
  logoutAction: () => Promise<void>
  children: React.ReactNode
}

export function ProtectedLayoutClient({
  userEmail,
  userName,
  userId,
  avatarUrl = null,
  userRole = "user",
  supportSession = null,
  logoutAction,
  children,
}: ProtectedLayoutClientProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [isPaletteOpen, setIsPaletteOpen] = useState(false)
  const [paletteMounted, setPaletteMounted] = useState(false)

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsSidebarOpen(false)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteMounted(true)
        setIsPaletteOpen((prev) => !prev)
      }
    } 
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  return (
    <div className="flex flex-col h-dvh overflow-hidden bg-background relative w-full max-w-full">
      {/* Atalho de teclado: pula menu/header direto para o conteúdo */}
      <a
        href="#app-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        Ir para o conteúdo
      </a> 
      {/* Banner de Modo de Suporte Ativo (se houver sessão em andamento) */}
      {supportSession && (
        <SupportModeBanner
          targetUserName={supportSession.targetUserName}
          targetUserEmail={supportSession.targetUserEmail}
          expiresAt={supportSession.expiresAt}
        />
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden relative w-full max-w-full">
        {/* Overlay escuro em telas menores */}
        {isSidebarOpen && (
          <div
            onClick={() => setIsSidebarOpen(false)}
            className="md:hidden fixed inset-0 bg-black/40 z-40 transition-opacity duration-200"
            aria-hidden="true"
          />
        )}

        {/* Sidebar (Fixo no Desktop / Drawer Flutuante no Mobile) */}
        <AppSidebar
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          userRole={userRole}
        />

        {/* Área de conteúdo que expande para 100% da largura */}
        <div className="flex flex-col flex-1 min-w-0 overflow-hidden w-full max-w-full">
          <AppHeader
            userEmail={userEmail}
            userName={userName}
            userId={userId}
            avatarUrl={avatarUrl}
            logoutAction={logoutAction}
          />

          {/* Reserva inferior para nada cobrir o fim das páginas.
              Celular: barra inferior (56px) + bloco de notas flutuante
              acima dela (topo a ~120px) → 8.5rem = 136px + safe-area.
              Desktop: fileira baixa de flutuantes (44px a 24px da borda,
              topo a 68px) → 5rem = 80px + safe-area, sem os 136px vazios
              de antes em toda página. */}
          <main
            id="app-main"
            tabIndex={-1}
            className="flex-1 overflow-y-auto overflow-x-hidden w-full max-w-full pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] md:pb-[calc(5rem+env(safe-area-inset-bottom,0px))] focus:outline-none"
          > 
            {children}
          </main>
        </div>
      </div>
      <FloatingActionButton />
      {/* Único abridor do drawer no celular: o "Menu" da barra inferior
          (o ícone do header saiu em 30/12/2026 por duplicar a ação). */}
      <MobileBottomNav
        onOpenMenu={() => setIsSidebarOpen(true)}
        isMenuOpen={isSidebarOpen}
      />
      {(isPaletteOpen || paletteMounted) && (
        <CommandPalette
          open={isPaletteOpen}
          onOpenChange={setIsPaletteOpen}
          userRole={userRole}
        />
      )} 
    </div> 
  )
}

