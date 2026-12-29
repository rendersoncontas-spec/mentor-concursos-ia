"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"

import { useTheme } from "next-themes"
import Image from "next/image"
import dynamic from "next/dynamic"
import { usePathname, useRouter } from "next/navigation"

import {
  CreditCard,
  Library,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  UserCheck,
} from "lucide-react" 
import { clearLegacyAvatarStorage, clearUserLocalData } from "@/utils/user-data"
import { displayableAvatarUrl } from "@/lib/avatar-display"
import { formatDisplayName } from "@/lib/display-name"
import { initialsForName } from "@/lib/initials"
import { clearOfflinePrivateDataForLogout } from "@/infrastructure/offline"
import { StudyHeaderControl } from "@/components/study/study-header-control"
import { ConnectionStatusIndicator } from "@/components/layout/connection-status-indicator"
import { InstallAppMenuItem, type InstallHelpVariant } from "@/components/pwa/install-app-menu-item"

// Navegabilidade/velocidade (28/12/2026): modais do header fora do bundle
// inicial — chunk separado, montagem no primeiro uso e pré-carregamento
// ao passar o mouse/focar o menu do usuário.
const loadAccountSettingsModal = () =>
  import("@/features/profile/components/account-settings-modal").then(
    (mod) => mod.AccountSettingsModal,
  )
const loadInstallAppDialog = () =>
  import("@/components/pwa/install-app-dialog").then((mod) => mod.InstallAppDialog)
const AccountSettingsModal = dynamic(loadAccountSettingsModal, { ssr: false })
const InstallAppDialog = dynamic(loadInstallAppDialog, { ssr: false })

interface AppHeaderProps {
  userEmail?: string
  userName?: string
  userId?: string
  avatarUrl?: string | null
  logoutAction: () => Promise<void>
  onOpenMenu?: () => void
}

export function AppHeader({
  userEmail,
  userName = "Estudante",
  userId = "",
  avatarUrl = null,
  logoutAction,
  onOpenMenu,
}: AppHeaderProps) {
  const router = useRouter()
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()
  // Fase 4C: "mounted" é leitura do ambiente (cliente vs servidor), não
  // estado sincronizado em efeito — useSyncExternalStore devolve false
  // no snapshot do servidor e true no cliente, sem setState em efeito.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false)
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false)
  // UX-PWA-01: instruções de instalação (fora do menu, que fecha ao tocar no item).
  const [installHelp, setInstallHelp] = useState<InstallHelpVariant | null>(null)
  const [accountMounted, setAccountMounted] = useState(false)
  const [installMounted, setInstallMounted] = useState(false)
  // Fase 1 ranking seguro (frente C): a foto exibida vem só do servidor
  // nesta sessão (prop avatarUrl ou payload validado do evento abaixo).
  // Cache local nunca é lido/gravado — em aparelho compartilhado ele podia
  // mostrar a foto da conta anterior e ressuscitar foto após 'iniciais'.
  // Fase 4C: foto do servidor (prop) é a base; o evento avatarUpdated
  // guarda um override chaveado pela base+usuário que o gerou. Se a prop
  // ou o usuário mudar, o override deixa de valer sozinho (derivado no
  // render) — sem efeito sincronizando estado e sem disable.
  const [avatarOverride, setAvatarOverride] = useState<{
    base: string | null
    userId: string
    value: string | null
  } | null>(null)
  const avatarImg =
    avatarOverride &&
    avatarOverride.base === (avatarUrl ?? null) &&
    avatarOverride.userId === userId
      ? avatarOverride.value
      : (avatarUrl ?? null)
  const [failedAvatarSrc, setFailedAvatarSrc] = useState<string | null>(null)
  // Fase 3E: mesmo nome/foto das outras telas — nome padronizado da
  // fonte da sessão e foto genérica/quebrada caindo para as iniciais.
  const displayName = formatDisplayName(userName)
  const rawAvatarSrc = displayableAvatarUrl(avatarImg)
  const avatarSrc = rawAvatarSrc && failedAvatarSrc !== rawAvatarSrc ? rawAvatarSrc : null

  const menuRef = useRef<HTMLDivElement>(null)
  // G2.20: modais abertos pelo menu devolvem o foco ao botão do menu ao fechar
  // (o item que os abriu deixa de existir quando o menu fecha).
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const returnFocusToMenuButton = (event: Event) => {
    if (!menuButtonRef.current) return
    event.preventDefault()
    menuButtonRef.current.focus()
  }

  useEffect(() => {
    // Apaga o cache legado (genérico, escopado e avatar_url) sem exibir nada
    // dele; a foto da sessão é exatamente a que o servidor mandou — nula
    // quando avatarType='iniciais' (o servidor já esvazia avatar_url).
    clearLegacyAvatarStorage()

    // Atualização vinda do modal de conta: o evento carrega no payload a URL
    // nova já validada pelo servidor (ou null ao remover/usar iniciais).
    // Sem payload válido, relê do servidor via router.refresh() — nunca do
    // cache local.
    const handleAvatarUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ avatarUrl?: unknown }>).detail
      if (detail && "avatarUrl" in detail) {
        setAvatarOverride({
          base: avatarUrl ?? null,
          userId,
          value:
            typeof detail.avatarUrl === "string" && detail.avatarUrl ? detail.avatarUrl : null,
        })
      } else {
        router.refresh()
      }
    }
    window.addEventListener("avatarUpdated", handleAvatarUpdate)
    return () => window.removeEventListener("avatarUpdated", handleAvatarUpdate)
  }, [userId, avatarUrl, router])

  // Fechar menu ao clicar fora
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [])

  // Fechar menu com ESC devolvendo o foco ao botão que o abriu (senão o
  // foco caía no body quando o item focado desmontava).
  useEffect(() => {
    if (!isUserMenuOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsUserMenuOpen(false)
        menuButtonRef.current?.focus()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isUserMenuOpen])

  const toggleDarkMode = () => {
    const isDark = resolvedTheme === "dark"
    setTheme(isDark ? "light" : "dark")
  }

  return (
     <header className="sticky top-0 z-40 w-full min-w-0 overflow-x-clip border-b border-border bg-background">
       {/* Fase 1 estética (frente A): o conteúdo do header usa o mesmo
           .page-container das páginas — alinhado ao conteúdo no celular
           e sem esticar além dele em telas ultralargas. */}
       <div className="page-container flex h-14 min-w-0 items-center gap-2">
       {/* Esquerda: Menu Hamburger — identidade fica só no Sidebar */}
       {onOpenMenu && (
         <button
           type="button"
           onClick={onOpenMenu}
          className="h-9 w-9 shrink-0 rounded-md text-foreground hover:bg-muted transition-colors flex items-center justify-center cursor-pointer md:hidden max-md:h-10 max-md:w-10"
           aria-label="Abrir menu de navegação"
           title="Abrir menu"
         >
           <Menu className="w-5 h-5 text-foreground" />
         </button>
       )}

       {/* Central de Estudos — prioridade máxima no mobile, flexível sem overflow */}
       <div className="flex min-w-0 flex-1 items-center justify-start md:justify-start">
         <StudyHeaderControl />
       </div>

      {/* Direita: Ações Superiores + Avatar do Usuário */}
      <div className="flex items-center gap-1 shrink-0">
        <ConnectionStatusIndicator />

        {/* Personalizar início: só no Dashboard, onde a personalização
            existe — nas outras telas o botão não fazia nada. Ajuda e
            Notificações (só toast, sem destino real) saíram do header. */}
        {pathname === "/dashboard" && (
        <button
          onClick={() => {
            window.dispatchEvent(new CustomEvent("open-dashboard-customization"))
          }}
          className="hidden h-9 w-9 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0 md:flex items-center justify-center"
          title="Personalizar início"
          aria-label="Personalizar início"
        >
          <Settings className="h-[18px] w-[18px]" />
        </button>
        )}

        {/* Botão Modo Noturno / Tema — desktop apenas, disponível no perfil em mobile */}
        <button
          onClick={toggleDarkMode}
          className="hidden h-9 w-9 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0 md:flex items-center justify-center"
          title="Alternar tema"
          aria-label="Alternar tema"
        >
          {mounted && resolvedTheme === "dark" ? (
            <Sun className="h-[18px] w-[18px]" />
          ) : (
            <Moon className="h-[18px] w-[18px]" />
          )}
        </button>

        {/* Dropdown Menu do Usuário */}
        <div className="relative shrink-0" ref={menuRef}>
          <button
            ref={menuButtonRef}
            onMouseEnter={() => {
              void loadAccountSettingsModal()
              void loadInstallAppDialog()
            }}
            onFocus={() => {
              void loadAccountSettingsModal()
              void loadInstallAppDialog()
            }}
            onTouchStart={() => {
              void loadAccountSettingsModal()
              void loadInstallAppDialog()
            }}
            onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
            className="ml-1 h-8 w-8 rounded-full border border-border bg-muted text-muted-foreground flex items-center justify-center hover:border-foreground/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background overflow-hidden max-md:h-10 max-md:w-10"
            title="Menu do usuário"
            aria-label="Menu do usuário"
            aria-haspopup="menu"
            aria-expanded={isUserMenuOpen}
          >
            {avatarSrc ? (
              <Image
                src={avatarSrc}
                alt={`Foto de ${displayName}`}
                width={36}
                height={36}
                unoptimized
                onError={() => setFailedAvatarSrc(avatarSrc)}
                className="w-full h-full object-cover"
              />
            ) : (
              <span aria-hidden className="text-xs font-semibold">{initialsForName(displayName)}</span>
            )}
          </button>

          {isUserMenuOpen && (
            <div role="menu" className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-popover p-1 shadow-lg z-50 text-foreground max-md:[&_button]:min-h-10">
              {/* Identificação da conta (nome + e-mail), sem saudação. */}
              <div className="px-2.5 py-2 mb-1 border-b border-border">
                <p className="text-[13px] font-medium text-foreground truncate" title={displayName}>{displayName}</p>
                {userEmail && (
                  <p className="text-xs text-muted-foreground truncate" title={userEmail}>
                    {userEmail}
                  </p>
                )}
              </div>

              {/* Opção 1: Minha conta */}
              <button
                onClick={() => {
                  setIsUserMenuOpen(false)
                  setIsAccountModalOpen(true)
                }}
                role="menuitem"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] rounded-md hover:bg-muted transition-colors text-left"
              >
                <UserCheck className="h-4 w-4 text-muted-foreground" />
                Minha conta
              </button>

              {/* Opção 2: Minha assinatura */}
              <button
                onClick={() => {
                  setIsUserMenuOpen(false)
                  router.push("/assinatura")
                }}
                role="menuitem"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] rounded-md hover:bg-muted transition-colors text-left"
              >
                <CreditCard className="h-4 w-4 text-muted-foreground" />
                Minha assinatura
              </button>

              {/* Editais cadastrados (o antigo "Pedir um edital" mostrava
                  sucesso sem enviar nada — removido até existir fluxo real) */}
              <button
                onClick={() => {
                  setIsUserMenuOpen(false)
                  router.push("/pedidos-editais")
                }}
                role="menuitem"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] rounded-md hover:bg-muted transition-colors text-left"
              >
                <Library className="h-4 w-4 text-muted-foreground" />
                Editais cadastrados
              </button>

              {/* UX-PWA-01: Instalar aplicativo (atalho na tela inicial; não é APK) */}
              <InstallAppMenuItem onCloseMenu={() => setIsUserMenuOpen(false)} onShowInstructions={setInstallHelp} />

              {/* Opção mobile: Tema (oculto do header em telas pequenas) */}
              <div className="border-t border-border my-1 md:hidden" />
              <button
                onClick={() => {
                  setIsUserMenuOpen(false)
                  toggleDarkMode()
                }}
                role="menuitem"
                className="md:hidden w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] rounded-md hover:bg-muted transition-colors text-left"
              >
                {mounted && resolvedTheme === "dark" ? (
                  <Sun className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <Moon className="h-4 w-4 text-muted-foreground" />
                )}
                Alternar tema
              </button>

              <div className="border-t my-1" />

              {/* Opção 5: Sair */}
              <button
                onClick={async () => {
                  setIsUserMenuOpen(false)
                  clearUserLocalData()
                  await clearOfflinePrivateDataForLogout()
                  await logoutAction()
                  window.location.replace("/login")
                }}
                role="menuitem"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-destructive rounded-md hover:bg-destructive/10 transition-colors text-left cursor-pointer"
              >
                <LogOut className="h-4 w-4 text-destructive" />
                Sair
              </button>
            </div>
          )}
        </div>
      </div>

      {/* UX-PWA-01: instruções para adicionar à tela inicial (sob demanda) */}
      {(installHelp !== null || installMounted) && (
        <InstallAppDialog
          variant={installHelp}
          onClose={() => {
            setInstallMounted(true)
            setInstallHelp(null)
          }}
          onCloseAutoFocus={returnFocusToMenuButton}
        />
      )}

      {/* Modal Central: Minha Conta (sob demanda) */}
      {(isAccountModalOpen || accountMounted) && (
        <AccountSettingsModal
          open={isAccountModalOpen}
          onOpenChange={(open) => {
            if (!open) setAccountMounted(true)
            setIsAccountModalOpen(open)
          }}
          _userName={userName}
          userEmail={userEmail}
          userId={userId}
          logoutAction={logoutAction}
          onCloseAutoFocus={returnFocusToMenuButton}
        />
      )}
       </div>
     </header>
  )
}
