"use client"

import React, { useState } from "react"

import { FloatingActionButton } from "@/components/layout/floating-action-button"
import { AppHeader } from "@/components/layout/header"
import { AppSidebar } from "@/components/layout/sidebar"
import { SupportModeBanner } from "@/components/layout/support-mode-banner"
import type { ActiveSupportSession, UserRole } from "@/application/admin/auth-guard"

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

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsSidebarOpen(false)
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  return (
    <div className="flex flex-col h-dvh overflow-hidden bg-background relative w-full max-w-full">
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
            onOpenMenu={() => setIsSidebarOpen(true)}
          />

          {/* Fase E + Fase 1 estética (frente A): reserva ÚNICA para os botões
              flutuantes (Bloco de notas / Registrar estudo) não cobrirem o fim
              das páginas. Eles ocupam até 128px (24 de margem + 44 + 12 de
              respiro + 48); a reserva anterior (104px no mobile, 80px no md+)
              era menor que isso. 8.5rem = 136px + safe-area, em toda largura. */}
          <main
            id="app-main"
            className="flex-1 overflow-y-auto overflow-x-hidden w-full max-w-full pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))]"
          >
            {children}
          </main>
        </div>
      </div>
      <FloatingActionButton />
    </div>
  )
}

