"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { LayoutDashboard, ListCheck, Menu, Plus, RefreshCcw } from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"

// Navegabilidade (28/12/2026): no celular, trocar de tela custava 2 toques
// + varrer o drawer de 16 itens. A barra inferior põe os destinos mais
// usados a 1 toque; o resto continua no drawer ("Menu"). Só abaixo de md —
// no desktop a sidebar já está sempre visível. "Registrar" abre o mesmo
// registro do botão flutuante (evento que o FloatingActionButton escuta),
// então no celular o flutuante de registro some para não duplicar a ação.
// Em 30/12/2026 o ícone de menu do header também saiu pelo mesmo motivo:
// este "Menu" é o único abridor do drawer no celular.

type BottomNavItem = {
  href: string
  label: string
  icon: LucideIcon
}

const ITEMS_BEFORE: BottomNavItem[] = [
  { href: "/dashboard", label: "Início", icon: LayoutDashboard },
  { href: "/dashboard/reviews", label: "Revisões", icon: RefreshCcw },
]

const ITEMS_AFTER: BottomNavItem[] = [
  { href: "/simulados", label: "Simulados", icon: ListCheck },
]

function NavLink({ item, pathname }: { item: BottomNavItem; pathname: string }) {
  const Icon = item.icon
  const active =
    item.href === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(item.href)
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active ? "text-primary" : "text-muted-foreground",
      )}
    >
      {/* Ativo não é só cor: barrinha no topo da célula. */}
      <span
        aria-hidden
        className={cn(
          "absolute inset-x-4 top-0 h-0.5 rounded-b-full bg-primary transition-opacity",
          active ? "opacity-100" : "opacity-0",
        )}
      />
      <Icon aria-hidden className="h-5 w-5 shrink-0" />
      <span className="max-w-full truncate">{item.label}</span>
    </Link>
  )
}

export function MobileBottomNav({
  onOpenMenu,
  isMenuOpen = false,
}: {
  onOpenMenu: () => void
  isMenuOpen?: boolean
}) {
  const pathname = usePathname()

  return (
    <nav
      aria-label="Navegação principal do celular"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom,0px)] md:hidden"
    >
      <div className="grid h-14 grid-cols-5 items-stretch">
        {ITEMS_BEFORE.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}

        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(new CustomEvent("open-study-session-modal"))
          }
          aria-label="Registrar estudo"
          className="flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md">
            <Plus aria-hidden className="h-5 w-5" />
          </span>
          <span className="max-w-full truncate">Registrar</span>
        </button>

        {ITEMS_AFTER.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}

        <button
          type="button"
          onClick={onOpenMenu}
          aria-label="Abrir menu de navegação"
          aria-haspopup="true"
          aria-expanded={isMenuOpen}
          aria-controls="app-sidebar"
          className="flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Menu aria-hidden className="h-5 w-5 shrink-0" />
          <span className="max-w-full truncate">Menu</span>
        </button>
      </div>
    </nav>
  )
}
