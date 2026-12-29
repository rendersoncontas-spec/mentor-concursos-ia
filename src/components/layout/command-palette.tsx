"use client"

import { useRouter } from "next/navigation"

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
  Plus,
  RefreshCcw,
  ShieldCheck,
  Trophy,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"

// Busca global (Ctrl+K / Cmd+K), 28/12/2026: mesmos destinos do menu
// lateral e ações rápidas, sem duplicar a navegação do celular.
// lateral + as ações mais usadas. O componente é um chunk sob demanda
// (ver protected-layout-client): o cmdk não entra no bundle inicial.

type PaletteItem = {
  label: string
  icon: LucideIcon
  href?: string
  action?: "registrar-estudo"
}

const GROUPS: { label: string; items: PaletteItem[] }[] = [
  {
    label: "Ações",
    items: [
      { label: "Registrar estudo", icon: Plus, action: "registrar-estudo" },
      { label: "Registrar simulado", icon: ListCheck, href: "/simulados" },
      { label: "Iniciar revisão", icon: RefreshCcw, href: "/dashboard/reviews" },
    ],
  },
  {
    label: "Estudos",
    items: [
      { label: "Início", icon: LayoutDashboard, href: "/dashboard" },
      { label: "Disciplinas", icon: BookOpen, href: "/disciplines" },
      { label: "Ciclos", icon: CircleDot, href: "/ciclos" },
      { label: "Planejamento", icon: CalendarDays, href: "/planejamento" },
      { label: "Revisões", icon: RefreshCcw, href: "/dashboard/reviews" },
      { label: "Histórico", icon: History, href: "/dashboard/history" },
      { label: "Estatísticas", icon: BarChart3, href: "/estatisticas" },
      { label: "Mentor", icon: Compass, href: "/mentor" },
    ],
  },
  {
    label: "Preparação",
    items: [
      { label: "Concursos", icon: GraduationCap, href: "/concursos" },
      { label: "Edital", icon: FileText, href: "/edital" },
      { label: "Planos", icon: CalendarRange, href: "/planos" },
      { label: "Simulados", icon: ListCheck, href: "/simulados" },
      { label: "Biblioteca", icon: Library, href: "/biblioteca" },
    ],
  },
  {
    label: "Comunidade",
    items: [
      { label: "Ranking", icon: Trophy, href: "/ranking" },
      { label: "Conquistas", icon: Medal, href: "/conquistas" },
    ],
  },
  {
    label: "Outros",
    items: [{ label: "Doação", icon: Heart, href: "/doacao" }],
  },
]

export function CommandPalette({
  open,
  onOpenChange,
  userRole,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  userRole?: string
}) {
  const router = useRouter()
  const groups =
    userRole === "admin" || userRole === "moderator"
      ? [
          ...GROUPS,
          {
            label: "Gestão",
            items: [{ label: "Administração", icon: ShieldCheck, href: "/admin" }],
          },
        ]
      : GROUPS

  const run = (item: PaletteItem) => {
    onOpenChange(false)
    if (item.action === "registrar-estudo") {
      window.dispatchEvent(new CustomEvent("open-study-session-modal"))
      return
    }
    if (item.href) router.push(item.href)
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Buscar tela ou ação…" />
      <CommandList>
        <CommandEmpty>Nenhum resultado.</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup key={group.label} heading={group.label}>
            {group.items.map((item) => {
              const Icon = item.icon
              return (
                <CommandItem
                  key={`${group.label}-${item.label}`}
                  value={`${group.label} ${item.label}`}
                  onSelect={() => run(item)}
                >
                  <Icon aria-hidden />
                  {item.label}
                </CommandItem>
              )
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  )
}
