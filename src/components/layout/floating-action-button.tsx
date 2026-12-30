"use client"

import { useEffect, useState } from "react"

import { Plus, SquarePen } from "lucide-react" 
import dynamic from "next/dynamic"

import { useStudyActions } from "@/features/study-session/components/study-provider"

// Navegabilidade/velocidade (28/12/2026): os dois modais do shell são
// grandes e ficavam no bundle de toda tela protegida, mesmo fechados.
// Agora são chunks separados, montados só no primeiro clique e
// pré-carregados ao passar o mouse/tocar/focar o botão (o import fica
// em cache, então o clique abre sem esperar a rede).
const loadStickyNotesWidget = () =>
  import("@/features/dashboard/components/sticky-notes-widget").then(
    (mod) => mod.StickyNotesWidget,
  )
const loadStudyRegisterModal = () =>
  import("@/features/study-session/components/study-register-modal").then(
    (mod) => mod.StudyRegisterModal,
  )
const StickyNotesWidget = dynamic(loadStickyNotesWidget, { ssr: false })
const StudyRegisterModal = dynamic(loadStudyRegisterModal, { ssr: false })

export function FloatingActionButton() {
  const { sessionSummary, restoreSession, isCentralOpen } = useStudyActions()
  const [isRegisterOpen, setIsRegisterOpen] = useState(false)
  const [isNotesOpen, setIsNotesOpen] = useState(false)
  // Montagem preguiçosa: o modal só entra na árvore na primeira abertura
  // (e fica montado depois, para a animação de fechar não quebrar).
  const [registerMounted, setRegisterMounted] = useState(false)
  const [notesMounted, setNotesMounted] = useState(false)
  // Fase E — no mobile os botões flutuantes cobriam o conteúdo durante a
  // rolagem. Agora eles saem de cena ao rolar para baixo e voltam ao rolar
  // para cima, no topo e no fim da página (o <main> tem espaço inferior
  // reservado, então no fim nada fica coberto). No desktop ficam sempre.
  const [isHiddenOnScroll, setIsHiddenOnScroll] = useState(false)

  useEffect(() => {
    const main = document.getElementById("app-main")
    if (!main) return
    const mobile = window.matchMedia("(max-width: 767px)")
    let lastY = main.scrollTop
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const y = main.scrollTop
        const delta = y - lastY
        const atEnd = y + main.clientHeight >= main.scrollHeight - 8
        if (!mobile.matches || y < 48 || atEnd) setIsHiddenOnScroll(false)
        else if (delta > 6) setIsHiddenOnScroll(true)
        else if (delta < -6) setIsHiddenOnScroll(false)
        lastY = y
      })
    }
    main.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      main.removeEventListener("scroll", onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  // Escutar evento de reabrir a central (vem do balão flutuante)
  useEffect(() => {
    const handleOpenCentral = () => {
      setIsRegisterOpen(true)
    }
    window.addEventListener("restore-study-session", handleOpenCentral)
    window.addEventListener("open-study-session-modal", handleOpenCentral)
    return () => {
      window.removeEventListener("restore-study-session", handleOpenCentral)
      window.removeEventListener("open-study-session-modal", handleOpenCentral)
    }
  }, [])

  const handleOpenCentral = () => {
    // Se existe uma sessão ativa E a Central está minimizada → REABRIR A CENTRAL
    if (sessionSummary?.isActive && sessionSummary?.isMinimized) {
      restoreSession()
      return
    }

    // Se a Central já está aberta, não fazer nada
    if (isCentralOpen) {
      return
    }

    // Se existe sessão ativa mas NÃO está minimizada (Central já aberta), não criar outra
    if (sessionSummary?.isActive && !sessionSummary?.isMinimized) {
      return
    }

    // Caso contrário, abrir nova Central (modal de registro)
    setIsRegisterOpen(true)
    window.dispatchEvent(new CustomEvent("study-center-opened"))
  }

  const registerStudyLabel = (() => {
    if (sessionSummary?.isActive && sessionSummary?.isMinimized) return "Reabrir sessão de estudo"
    if (sessionSummary?.isActive) return "Sessão de estudo aberta"
    return "Registrar estudo"
  })()

  return (
    <>
      {/* Bloco de Notas Post-it Modal (chunk sob demanda) */}
      {(isNotesOpen || notesMounted) && (
        <StickyNotesWidget
          isOpen={isNotesOpen}
          onClose={() => {
            setNotesMounted(true)
            setIsNotesOpen(false)
          }}
        />
      )}

      {/* Registrar Estudo Modal (chunk sob demanda) */}
      {(isRegisterOpen || registerMounted) && (
        <StudyRegisterModal
          open={isRegisterOpen}
          onOpenChange={(open) => {
            if (!open) setRegisterMounted(true)
            setIsRegisterOpen(open)
          }}
        />
      )}

      {/* Botões Flutuantes de Ação Rápida */}
      <div
        onFocus={() => setIsHiddenOnScroll(false)}
        // Fase 3E: z-30 (antes z-50, igual a dialog/sidebar) — os
        // flutuantes não cobrem mais modal, drawer nem menu.
        // Navegabilidade (28/12/2026): no celular o registro mora na barra
        // inferior ("Registrar"), então aqui sobra só o bloco de notas,
        // acima da barra; no desktop os dois ficam lado a lado numa fileira
        // baixa. Decisão do dono (30/12/2026): registrar é só um balão
        // circular com ícone, sem texto visível (rótulo no aria/title).
        className={`fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:right-6 md:bottom-[calc(1.5rem+env(safe-area-inset-bottom,0px))] z-30 flex items-center gap-2.5 transition-[transform,opacity] duration-200 ease-out ${
          isHiddenOnScroll ? "pointer-events-none translate-y-[calc(100%+2rem)] opacity-0" : ""
        }`}
      >
        {/* Botão 1 (Superior): Bloco de Notas */}
        <button
          id="fab-sticky-note"
          type="button"
          onMouseEnter={() => void loadStickyNotesWidget()}
          onFocus={() => void loadStickyNotesWidget()}
          onTouchStart={() => void loadStickyNotesWidget()}
          onClick={() => setIsNotesOpen((prev) => !prev)}
          className="w-11 h-11 rounded-full border border-border bg-card text-foreground hover:bg-muted shadow-md flex items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          title="Bloco de notas"
          aria-label="Bloco de notas"
        >
          <SquarePen aria-hidden className="h-[18px] w-[18px]" />
        </button>

        {/* Registrar estudo: balão circular só com ícone, sem texto
            visível, só no desktop (no celular quem registra é o botão
            central da barra inferior) */}
        <button
          id="fab-register-study"
          type="button"
          onMouseEnter={() => void loadStudyRegisterModal()}
          onFocus={() => void loadStudyRegisterModal()}
          onTouchStart={() => void loadStudyRegisterModal()}
          onClick={handleOpenCentral}
          className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background hidden h-[52px] w-[52px] items-center justify-center rounded-full bg-primary hover:bg-primary/90 text-primary-foreground shadow-md transition-colors duration-150 cursor-pointer relative md:flex ${
            sessionSummary?.isActive ? "ring-2 ring-primary/25 ring-offset-2 ring-offset-background" : ""
          }`}
          title={registerStudyLabel}
          aria-label={registerStudyLabel}
        >
          {sessionSummary?.isActive && (
            <span aria-hidden className="absolute -top-0.5 -right-0.5 inline-flex rounded-full h-3 w-3 bg-success border-2 border-background" />
          )}
          <Plus aria-hidden className="h-6 w-6" />
        </button>
      </div>
    </>
  )
}
