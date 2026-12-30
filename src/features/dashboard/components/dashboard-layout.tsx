"use client"

import React, { useEffect, useState } from "react"
import type { ReactNode } from "react"

import { Plus } from "lucide-react"

import { Button } from "@/components/ui/button"
import { type DashboardSnapshot } from "@/domain/dashboard/dashboard.types"
import { getDailyMessage } from "@/features/dashboard/components/daily-message-banner"
import { TargetSelectorDropdown } from "@/features/dashboard/components/target-selector-dropdown"
import { UserExamModal } from "@/features/dashboard/components/user-exam-modal"
import { WeeklyGoalsModal } from "@/features/dashboard/components/weekly-goals-modal"
import { formatDisplayName } from "@/lib/display-name"
import { StudyRegisterModal } from "@/features/study-session/components/study-register-modal"

export interface DashboardLayoutProps {
  snapshot: DashboardSnapshot
  serverDate: string
  children: ReactNode
}

/**
 * Fase F.3 (performance) — cuidava antes também do estado de layout
 * (`layout`, `isCustomizationOpen`) e da renderização da grade de widgets.
 * Essas duas coisas foram extraídas para `DashboardWidgetsGrid`
 * (ver dashboard-widgets-grid.tsx), que agora fica atrás de um <Suspense> em
 * page.tsx e chega aqui via `children`. Isso deixa o cabeçalho (este
 * componente) livre para aparecer assim que `snapshot` estiver pronto, sem
 * esperar os 4 loaders mais lentos dos widgets.
 *
 * `onOpenGoalsModal` deixou de ser passado por prop para os widgets daqui —
 * eles agora disparam o evento global `open-dashboard-goals-modal`, que este
 * componente escuta abaixo, no mesmo padrão já usado por `header.tsx` para
 * abrir a personalização (`open-dashboard-customization`, escutado antes em
 * `DashboardWidgetsGrid`). O comportamento para quem usa o app é idêntico: o
 * clique no botão "Metas" de um widget continua abrindo o mesmo
 * `WeeklyGoalsModal`.
 */
export function DashboardLayout({ snapshot, serverDate, children }: DashboardLayoutProps) {
  const [isGoalsModalOpen, setIsGoalsModalOpen] = useState(false)
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false)
  const [isExamModalOpen, setIsExamModalOpen] = useState(false)

  useEffect(() => {
    const handleOpenGoalsModal = () => setIsGoalsModalOpen(true)
    // Cartão "Data da prova" (30/12/2026): "Cadastrar prova" no estado
    // vazio e "Editar prova" com prova cadastrada disparam este evento;
    // antes nada abria o UserExamModal montado abaixo.
    const handleOpenExamModal = () => setIsExamModalOpen(true)
    window.addEventListener("open-dashboard-goals-modal", handleOpenGoalsModal)
    window.addEventListener("open-dashboard-exam-modal", handleOpenExamModal)
    return () => {
      window.removeEventListener("open-dashboard-goals-modal", handleOpenGoalsModal)
      window.removeEventListener("open-dashboard-exam-modal", handleOpenExamModal)
    }
  }, [])

  const examName =
    snapshot?.activeTarget?.exam_name || snapshot?.activeTarget?.target_exam || "Minha Prova"
  const date = new Date(serverDate)
  const formattedTodayDate = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date)
  const capitalizedDate = formattedTodayDate.charAt(0).toUpperCase() + formattedTodayDate.slice(1)

  return (
    <div className="flex flex-col min-h-full bg-background">
      {/* Fase E: mesmo container de todas as páginas (antes: 1440px fixos,
          que deixavam faixas vazias nas laterais em monitores de 1600–1920px). */}
      {/* Fase 2 estética (frente A): sem pb próprio — o respiro inferior é
          só o do <main> (reserva dos flutuantes). Home compacta
          (22/12/2026): pt-3 e space-y-3.5 (antes pt-4/space-y-5).
          Segunda passada (24/12/2026, frente A): no desktop (md+, mouse e
          notebook de 768px) pt-2 e space-y-2.5 — 8px a menos antes dos
          widgets; no celular os respiros ficam, que é onde a leitura e o
          toque pedem ar. */}
      <div className="flex-1 page-container pt-3 space-y-3.5 md:pt-2 md:space-y-2.5">
        {/* 1. Header: Saudação + Frase Motivacional */}
{(() => {
            const msg = getDailyMessage(date)
          return (
            // Redesign 2.0 — cabeçalho editorial: data como contexto, saudação
            // em grafite (sem destaque colorido), mensagem do dia como linha
            // secundária discreta e ações à direita.
            // V2.5 — cabeçalho compacto (o espaço vertical é o recurso mais caro
            // num notebook de 768 px de altura): saudação e data na mesma linha,
            // mensagem do dia inteira, quebrando linha quando precisar
            // (25/12/2026: o corte em 1 linha escondia o fim no PC), ações à direita.
            // Segunda passada (24/12/2026, frente A): pb-2 (antes 2.5),
            // gap-1.5 no empilhamento do celular (antes 2) e saudação sem
            // space-y próprio — a frase encosta na linha da saudação.
            <header className="flex flex-col md:flex-row md:items-center justify-between gap-1.5 min-w-0 border-b border-border pb-2">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <h1 className="min-w-0 break-words text-lg font-semibold leading-6 tracking-[-0.01em] text-foreground">
                    Olá, {formatDisplayName(snapshot?.user?.name)}
                  </h1>
                  <p className="text-xs tabular-nums text-muted-foreground">{capitalizedDate}</p>
                </div>
                <p
                  className="text-[13px] text-muted-foreground leading-tight text-pretty break-words"
                  style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                  title={`“${msg.text}” — ${msg.author}`}
                >
                  &ldquo;{msg.text}&rdquo;
                  <span className="not-italic font-sans text-[12px] ml-1.5">— {msg.author}</span>
                </p>
              </div>
              {/* Fase 1 estética (frente A): no celular seletor e botão empilham
                  em largura total — lado a lado, o botão fixo truncava o nome
                  do concurso no seletor. */}
              {/* Segunda passada (24/12/2026, frente A): gap-1 no
                  empilhamento e botão com 40px de altura abaixo de md
                  (antes h-8/32px em tudo, abaixo do piso de toque de 40px;
                  o seletor já era h-10 md:h-8). No desktop segue h-8. */}
              <div className="flex flex-col gap-1 w-full sm:flex-row sm:items-center sm:gap-1.5 md:w-auto shrink-0">
                <TargetSelectorDropdown initialActiveTargetName={examName} className="w-full sm:flex-1 md:flex-initial md:w-[240px] lg:w-[270px] min-w-0" />
                <Button
                  onClick={() => setIsRegisterModalOpen(true)}
                  className="h-10 md:h-8 shrink-0 whitespace-nowrap px-3 text-[13px] max-sm:w-full [&_svg]:size-3.5"
                >
                  <Plus aria-hidden className="w-4 h-4" />
                  <span>Adicionar estudo</span>
                </Button>
              </div>
            </header>
          )
        })()}

        {/* 2. Área de widgets: "Foco de hoje" + grade personalizável.
            Atrás de um <Suspense> em page.tsx (ver dashboard-widgets-section.tsx
            e dashboard-widgets-grid.tsx) — chega pronta ou em streaming. */}
        {children}
      </div>

      {/* key por abertura + data salva: os campos do modal nascem do
          initialData na montagem, então remontar ao abrir garante que
          cadastrar e depois editar mostre o que foi salvo, sem campo
          vazio ou resíduo da abertura anterior. */}
      <UserExamModal
        key={`${isExamModalOpen}-${snapshot?.activeTarget?.exam_date ?? "sem-prova"}`}
        open={isExamModalOpen}
        onOpenChange={setIsExamModalOpen}
        initialData={snapshot?.activeTarget}
        defaultExamName={snapshot?.activeTarget?.target_exam}
      />
      <WeeklyGoalsModal
        open={isGoalsModalOpen}
        onOpenChange={setIsGoalsModalOpen}
        profile={snapshot?.user}
      />
      <StudyRegisterModal open={isRegisterModalOpen} onOpenChange={setIsRegisterModalOpen} />
    </div>
  )
}
