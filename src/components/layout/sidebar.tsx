"use client"

import { useEffect, useRef, useState, type MouseEventHandler } from "react" 

import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"

import {
  BarChart3,
  BookOpen,
  CalendarDays,
  CalendarRange,
  CircleDot,
  Compass,
  FileText,
  GraduationCap,
  Heart,
  History,
  LayoutDashboard,
  Library,
  ListCheck,
  Medal,
  RefreshCcw,
  ShieldCheck,
  Trophy,
  X,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"

// Sidebar compacta única (25/12/2026, pedido do Renderson com prints):
// antes havia três padrões convivendo — desktop 232px com item de 32px,
// drawer mobile 280px com item de 40px e recolhida de 60px só com ícones
// (auto-colapso em 768–1279px + preferência salva no navegador). Dependendo
// da largura/zoom da janela, o menu mudava de tamanho e espaçamento entre
// telas. Agora é um padrão só em toda rota e largura: 232px
// (--sidebar-width), ícone de 18px sempre visível ao lado do rótulo, item
// de 32px no desktop e 40px abaixo de md (piso de toque, sem inflar o
// desktop). Sem modo recolhido e sem preferência salva mudando o layout.

type NavItem = {
  href: string
  label: string
  icon: LucideIcon
}

interface AppSidebarProps {
  className?: string
  isOpen?: boolean
  onClose?: () => void
  userRole?: string
}

export function AppSidebar({ className, isOpen, onClose, userRole }: AppSidebarProps) {
  const pathname = usePathname()
  // Drawer fechado no celular sai da ordem de foco e da árvore de
  // acessibilidade (inert + aria-hidden); no desktop a sidebar é fixa e
  // nunca fica inerte. A largura é lida do ambiente, sem mudar o layout.
  const [isMobile, setIsMobile] = useState(false)
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)")
    const update = () => setIsMobile(query.matches)
    update()
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [])
  const drawerClosed = isMobile && !isOpen
  // Drawer aberto no celular: o foco entra no menu (botão fechar) em vez de
  // ficar atrás do overlay, onde Tab percorria a página coberta.
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (isMobile && isOpen) closeButtonRef.current?.focus()
  }, [isMobile, isOpen])

  const navGroups: { label: string; items: NavItem[] }[] = [
    {
      label: "Estudos",
      items: [
        { href: "/dashboard", label: "Início", icon: LayoutDashboard },
        { href: "/disciplines", label: "Disciplinas", icon: BookOpen },
        { href: "/ciclos", label: "Ciclos", icon: CircleDot },
        { href: "/planejamento", label: "Planejamento", icon: CalendarDays },
        { href: "/dashboard/reviews", label: "Revisões", icon: RefreshCcw },
        { href: "/dashboard/history", label: "Histórico", icon: History },
        { href: "/estatisticas", label: "Estatísticas", icon: BarChart3 },
        { href: "/mentor", label: "Mentor", icon: Compass },
      ],
    },
    {
      label: "Preparação",
      items: [
        { href: "/concursos", label: "Concursos", icon: GraduationCap },
        { href: "/edital", label: "Edital", icon: FileText },
        { href: "/planos", label: "Planos", icon: CalendarRange },
        { href: "/simulados", label: "Simulados", icon: ListCheck },
        { href: "/biblioteca", label: "Biblioteca", icon: Library },
      ],
    },
    {
      label: "Comunidade",
      items: [
        { href: "/ranking", label: "Ranking", icon: Trophy },
        { href: "/conquistas", label: "Conquistas", icon: Medal },
      ],
    },
    ...(userRole === "admin" || userRole === "moderator"
      ? [
          {
            label: "Gestão",
            items: [
              {
                href: "/admin",
                label: "Administração",
                icon: ShieldCheck,
              },
            ],
          },
        ]
      : []),
    {
      label: "Outros",
      items: [{ href: "/doacao", label: "Doação", icon: Heart }],
    },
  ]

  const isActive = (href: string) => {
    if (href === "/dashboard") return pathname === "/dashboard"
    return pathname.startsWith(href)
  }

  return (
    <aside
      id="app-sidebar"
      inert={drawerClosed}
      aria-hidden={drawerClosed || undefined}
      className={cn( 
        "relative flex h-dvh w-[var(--sidebar-width)] max-w-[85vw] shrink-0 flex-col overflow-x-hidden border-r border-border bg-[hsl(var(--sidebar-background))] transition-transform duration-200 ease-out",
        // Mobile/tablet: drawer fixo com overlay. Desktop: estático.
        // A largura é a mesma nos dois — nada de 280px no drawer.
        "fixed inset-y-0 left-0 z-50 md:relative",
        isOpen ? "translate-x-0 shadow-xl md:shadow-none" : "-translate-x-full md:translate-x-0",
        className,
      )}
    >
      {/* Botão fechar mobile */}
      {isOpen && (
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          className="absolute top-2 right-2 z-10 flex h-10 w-10 items-center justify-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:hidden"
          aria-label="Fechar menu"
        >
          <X className="h-5 w-5" />
        </button>
      )}

      {/* Cabeçalho: logo leva ao início (e fecha o drawer no mobile) */}
      <Link
        href="/dashboard"
        onClick={onClose as MouseEventHandler<HTMLAnchorElement>}
        aria-label="NomeIA — ir para o início"
        className="group relative flex h-14 w-full shrink-0 items-center gap-2.5 border-b border-border px-4 text-left transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex shrink-0 items-center justify-center">
          <Image
            src="/branding/nomeia-icon.png"
            alt="NomeIA"
            width={30}
            height={30}
            className="h-[30px] w-[30px] rounded-md object-contain"
            priority
          />
        </span>
        <span className="min-w-0 flex-1 pr-8 leading-tight md:pr-0">
          <span className="flex items-center text-[15px] font-semibold tracking-tight text-foreground">
            <span>Nome</span>
            <span className="text-primary">IA</span>
          </span>
        </span>
      </Link>

      {/* Navegação agrupada: mesmo respiro em toda tela */}
      <nav
        aria-label="Menu principal"
        className="relative min-w-0 flex-1 space-y-2.5 overflow-x-hidden overflow-y-auto px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]"
      >
        {navGroups.map((group) => (
          <div key={group.label} className="min-w-0 space-y-0.5">
            <p className="type-label truncate px-2.5 pb-0.5">{group.label}</p>

            {group.items.map((item) => {
              const Icon = item.icon
              const active = isActive(item.href)

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onClose as MouseEventHandler<HTMLAnchorElement>}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-10 min-w-0 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150 outline-none md:h-8",
                    active
                      ? "bg-primary/[0.08] text-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                  )}
                >
                  {/* Indicação lateral sutil do item ativo */}
                  <span
                    aria-hidden
                    className={cn(
                      "absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-primary transition-opacity duration-150",
                      active ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <Icon
                    aria-hidden
                    className={cn(
                      "shrink-0 transition-colors duration-150",
                      active
                        ? "text-primary"
                        : "text-muted-foreground/70 group-hover:text-foreground",
                    )}
                    style={{ width: 18, height: 18 }}
                  />
                  <span className="min-w-0 truncate">{item.label}</span>
                </Link>
              )
            })}
          </div>
        ))}
      </nav>
    </aside>
  )
}
