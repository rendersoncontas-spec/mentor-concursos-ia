"use client"

import { useEffect, useId, useRef, useState } from "react"

import Image from "next/image"
import { useRouter } from "next/navigation"

import {
  Bell,
  Check,
  Loader2,
  LogOut,
  Mail,
  Send,
  Settings,
  Shield,
  Tag,
  Trash2,
  Trophy,
  User,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { sendTestEmailAction } from "@/application/email/email.action"
import { getProfileAction, updateProfileAction, uploadAvatarAction } from "@/application/profile/profile.action"
import { BRAZIL_UFS, isBrazilUf } from "@/domain/profile/brazil-uf"
import { TIMER_SOUND_PREFERENCE_EVENT, normalizeTimerSoundOption } from "@/features/study-session/hooks/use-focus-sound"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { createClient } from "@/infrastructure/supabase/client"
import {
  clearLegacyAvatarStorage,
  clearUserLocalData,
  readPublicProfilePreference,
} from "@/utils/user-data"
import { clearOfflinePrivateDataForLogout } from "@/infrastructure/offline"
import { handleTabListKeyDown } from "@/lib/a11y/tab-keyboard"
import { initialsForName } from "@/lib/initials"
import { displayableAvatarUrl } from "@/lib/avatar-display"
import { formatDisplayName } from "@/lib/display-name"

interface AccountSettingsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  _userName?: string | undefined
  userEmail?: string | undefined
  userId?: string | undefined
  logoutAction: () => Promise<void>
  /** G2.20: para onde o foco volta ao fechar (padrão do Radix quando ausente). */
  onCloseAutoFocus?: ((event: Event) => void) | undefined
}

type Preferences = Record<string, unknown>

function prefsValue<T>(prefs: Preferences | null, key: string, fallback: T): T {
  const value = prefs?.[key]
  return value === undefined || value === null ? fallback : (value as T)
}

function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new window.Image()
      img.onload = () => {
        const maxSize = 256
        let { width, height } = img
        if (width > maxSize || height > maxSize) {
          const ratio = Math.min(maxSize / width, maxSize / height)
          width = Math.round(width * ratio)
          height = Math.round(height * ratio)
        }
        const canvas = document.createElement("canvas")
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext("2d")
        if (!ctx) {
          reject(new Error("Canvas não suportado neste navegador."))
          return
        }
        ctx.drawImage(img, 0, 0, width, height)
        resolve(canvas.toDataURL("image/jpeg", 0.82))
      }
      img.onerror = () => reject(new Error("Arquivo de imagem inválido."))
      img.src = reader.result as string
    }
    reader.onerror = () => reject(new Error("Falha ao ler o arquivo."))
    reader.readAsDataURL(file)
  })
}

export function AccountSettingsModal({
  open,
  onOpenChange,
  _userName,
  userEmail = "",
  logoutAction,
  onCloseAutoFocus,
}: AccountSettingsModalProps) {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<
    "DADOS" | "PREFERENCIAS" | "RANKING" | "CATEGORIAS" | "NOTIFICACOES" | "SEGURANCA"
  >("DADOS")
  // G2.23: seções da conta como abas (lista vertical) ligadas ao painel.
  const sectionsId = useId()
  const sectionTabId = (key: string) => `${sectionsId}-aba-${key}`
  const sectionPanelId = `${sectionsId}-painel`

  const [avatarImg, setAvatarImg] = useState<string | null>(null)
  const [avatarDirty, setAvatarDirty] = useState(false)
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isLoadingProfile, setIsLoadingProfile] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  // Form States - Dados Pessoais
  const [nome, setNome] = useState("")
  const [sobrenome, setSobrenome] = useState("")
  const [apelido, setApelido] = useState("")
  const [aniversario, setAniversario] = useState("")
  const [genero, setGenero] = useState("Não Informado")
  const [cidade, setCidade] = useState("")
  const [uf, setUf] = useState("")
  const [email, setEmail] = useState(userEmail)

  // Form States - Preferencias
  const [primeiroDia, setPrimeiroDia] = useState("Domingo")
  const [somTimer, setSomTimer] = useState("Melodia 1")
  const [fusoHorario, setFusoHorario] = useState("(UTC-03:00) Brasília")
  const [ruimThreshold, setRuimThreshold] = useState<number>(65)
  const [regularThreshold, setRegularThreshold] = useState<number>(75)

  // Form States - Ranking
  const [perfilPublico, setPerfilPublico] = useState(true)
  const [tipoFoto, setTipoFoto] = useState<"foto" | "iniciais">("foto")
  const [tipoNome, setTipoNome] = useState<"nome" | "apelido">("nome")
  const [failedAvatarSrc, setFailedAvatarSrc] = useState<string | null>(null)
  // Fase 3E: prévia com o mesmo nome padronizado/foto das outras telas;
  // foto genérica/silhueta ou quebrada cai para as iniciais.
  const displayName = formatDisplayName([nome, sobrenome].filter(Boolean).join(" "))
  const rawAvatarSrc = displayableAvatarUrl(avatarImg)
  const avatarSrc = rawAvatarSrc && failedAvatarSrc !== rawAvatarSrc ? rawAvatarSrc : null

  // Form States - Categorias
  const [customCategories, setCustomCategories] = useState<string[]>([])
  const [newCategoryInput, setNewCategoryInput] = useState("")
  const [showAddCat, setShowAddCat] = useState(false)

  // Form States - Notificacoes
  const [notifConstancia, setNotifConstancia] = useState(true)
  const [notifRevisao, setNotifRevisao] = useState(true)
  const [notifFeedback, setNotifFeedback] = useState(true)
  const [notifResumoSemanal, setNotifResumoSemanal] = useState(true)
  const [notifImportacoes, setNotifImportacoes] = useState(true)
  const [notifRanking, setNotifRanking] = useState(false)
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false)

  // Form States - Seguranca
  const [senhaAtual, setSenhaAtual] = useState("")
  const [novaSenha, setNovaSenha] = useState("")
  const [confirmarSenha, setConfirmarSenha] = useState("")
  const [isChangingPassword, setIsChangingPassword] = useState(false)

  // Carregar profile do banco ao abrir o modal
  useEffect(() => {
    if (!open) return
    let cancelled = false
    // Fase 1 ranking seguro (frente C): apaga o cache legado de avatar e
    // parte do zero — a foto exibida é só a que o servidor devolver agora
    // (nula com avatarType='iniciais'); cache nunca vira "foto atual".
    clearLegacyAvatarStorage()
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAvatarImg(null)
    setAvatarDirty(false)
    setIsLoadingProfile(true)
    getProfileAction()
      .then((res) => {
        if (cancelled) return
        if (res.success && res.data) {
          const profile = res.data
          const fullName = profile.name ?? profile.full_name ?? ""
          const nameParts = fullName.trim().split(/\s+/)
          const firstName = nameParts[0] || ""
          const lastName = nameParts.slice(1).join(" ") || ""
          setNome(firstName)
          setSobrenome(lastName)
          setApelido(profile.nickname ?? "")
          setAniversario(profile.birthday ?? "")
          setGenero(profile.gender ?? "Não Informado")
          setCidade(profile.city ?? "")
          setUf(profile.uf ?? "")
          setEmail(profile.email ?? userEmail)
          setAvatarImg(profile.avatar_url ?? null)
          setAvatarDirty(false)
          const prefs = profile.preferences
          const initialFirstDay = (() => {
            if (profile.week_start_day === 1) return "Segunda-feira"
            if (profile.week_start_day === 0) return "Domingo"
            return prefsValue<string>(prefs, "firstDayOfWeek", "Domingo")
          })()
          setPrimeiroDia(initialFirstDay)
          setSomTimer(normalizeTimerSoundOption(prefsValue<string>(prefs, "timerSound", "Melodia 1")))
          setFusoHorario(prefsValue<string>(prefs, "timezone", "(UTC-03:00) Brasília"))

          const perfThresholds = prefsValue<{ ruimMax?: number; regularMax?: number }>(
            prefs,
            "performanceThresholds",
            { ruimMax: 65, regularMax: 75 }
          )
          setRuimThreshold(perfThresholds?.ruimMax ?? 65)
          setRegularThreshold(perfThresholds?.regularMax ?? 75)

          // Leitura segura (frente C): "false"/"sim"/0 legados são privados
          // no radio, nunca público por truthiness de cast.
          setPerfilPublico(readPublicProfilePreference(prefs))
          setTipoFoto(prefs?.["avatarType"] === "iniciais" ? "iniciais" : "foto")
          setTipoNome(prefsValue<"nome" | "apelido">(prefs, "nameType", "nome"))
          setNotifConstancia(prefsValue<boolean>(prefs, "notifyConstancia", true))
          setNotifRevisao(prefsValue<boolean>(prefs, "notifyRevisao", true))
          setNotifFeedback(prefsValue<boolean>(prefs, "notifyFeedback", true))
          setNotifResumoSemanal(prefsValue<boolean>(prefs, "notifyResumoSemanal", true))
          setNotifImportacoes(prefsValue<boolean>(prefs, "notifyImportacoes", true))
          setNotifRanking(prefsValue<boolean>(prefs, "notifyRanking", false))
          setCustomCategories(prefsValue<string[]>(prefs, "customCategories", []))
        } else if (res.error) {
          toast.error(res.error)
        }
        setIsLoadingProfile(false)
      })
      .catch(() => {
        if (!cancelled) setIsLoadingProfile(false)
      })
    return () => {
      cancelled = true
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleChangePassword = async () => {
    if (!senhaAtual) {
      toast.error("Informe sua senha atual.")
      return
    }
    if (!novaSenha) {
      toast.error("Informe a nova senha.")
      return
    }
    if (novaSenha.length < 6) {
      toast.error("A nova senha deve ter pelo menos 6 caracteres.")
      return
    }
    if (novaSenha !== confirmarSenha) {
      toast.error("As senhas não conferem.")
      return
    }
    setIsChangingPassword(true)
    try {
      const supabase = createClient()
      const currentEmail = email || userEmail || ""
      if (currentEmail) {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: currentEmail,
          password: senhaAtual,
        })
        if (signInError) {
          toast.error("Senha atual incorreta. Verifique e tente novamente.")
          setIsChangingPassword(false)
          return
        }
      }

      const { error } = await supabase.auth.updateUser({ password: novaSenha })
      if (error) {
        toast.error("Erro ao alterar senha: " + error.message)
        return
      }
      toast.success("Senha alterada com sucesso!")
      setSenhaAtual("")
      setNovaSenha("")
      setConfirmarSenha("")
    } catch {
      toast.error("Erro inesperado ao alterar a senha.")
    } finally {
      setIsChangingPassword(false)
    }
  }

  const handleAvatarSelected = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith("image/")) {
      toast.error("Formato de imagem inválido. Use JPG, PNG ou WebP.")
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("A imagem deve ter no máximo 5 MB.")
      return
    }
    setIsUploadingAvatar(true)
    try {
      const dataUrl = await compressImage(file)
      setAvatarImg(dataUrl)
      setAvatarDirty(true)
    } catch {
      toast.error("Não foi possível processar a imagem. Tente outra.")
    } finally {
      setIsUploadingAvatar(false)
    }
  }

  const handleRemoveAvatar = () => {
    setAvatarImg(null)
    setAvatarDirty(true)
  }

  const handleSave = async () => {
    if (isLoadingProfile || isUploadingAvatar) {
      toast.error("Aguarde o carregamento terminar antes de salvar.")
      return
    }
    // G1.16: trava de reentrância — duplo clique salvava perfil + avatar 2x.
    if (isSaving) return
    setIsSaving(true)
    try {
      const fullName = [nome.trim(), sobrenome.trim()].filter(Boolean).join(" ")
      const preferences: Preferences = {
        firstDayOfWeek: primeiroDia,
        timerSound: somTimer,
        timezone: fusoHorario,
        // Booleano de verdade ao salvar (nunca reenvia legado "false"/"sim").
        publicProfile: perfilPublico === true,
        avatarType: tipoFoto,
        nameType: tipoNome,
        notifyConstancia: notifConstancia,
        notifyRevisao: notifRevisao,
        notifyFeedback: notifFeedback,
        notifyResumoSemanal: notifResumoSemanal,
        notifyImportacoes: notifImportacoes,
        notifyRanking: notifRanking,
        customCategories,
        performanceThresholds: {
          ruimMax: ruimThreshold,
          regularMax: regularThreshold,
        },
      }

      const update: Parameters<typeof updateProfileAction>[0] = {
        name: fullName || null,
        full_name: fullName || null,
        nickname: apelido.trim() || null,
        birthday: aniversario || null,
        gender: genero,
        city: cidade.trim() || null,
        uf: uf || null,
        week_start_day: primeiroDia === "Segunda-feira" ? 1 : 0,
        preferences,
      }

      let uploadedAvatarUrl: string | null = null
      if (avatarDirty) {
        if (avatarImg) {
          const uploadRes = await uploadAvatarAction(avatarImg)
          // P2 item 14: falha do upload (ex.: validação de imagem) não pode
          // ser ignorada salvando a imagem crua nem exibindo sucesso —
          // aborta mantendo o modal aberto para corrigir.
          if (!uploadRes.success) {
            toast.error(uploadRes.error || "Erro ao enviar a foto de perfil.")
            return
          }
          uploadedAvatarUrl = uploadRes.url || avatarImg
          update.avatar_url = uploadedAvatarUrl
        } else {
          update.avatar_url = null
        }
      }
      if (email.trim()) update.email = email.trim()

      const res = await updateProfileAction(update)

      if (!res.success) {
        toast.error(res.error || "Erro ao salvar perfil.")
        return
      }

      // Fase 1 ranking seguro (frente C): nada de cache de avatar — apaga o
      // legado e avisa o header com a URL já validada pelo servidor no
      // payload (null ao remover a foto ou usar iniciais, mesmo sem
      // avatarDirty, para a foto antiga não continuar no header).
      clearLegacyAvatarStorage()
      setAvatarDirty(false)
      const nextAvatarUrl = (() => {
        if (tipoFoto === "iniciais") return null
        if (avatarDirty) return uploadedAvatarUrl
        return avatarImg
      })()
      window.dispatchEvent(
        new CustomEvent("avatarUpdated", {
          detail: {
            avatarUrl: nextAvatarUrl,
          },
        }),
      )

      if (res.emailPending) {
        toast.success("Alterações salvas. Confirme o novo e-mail pelo link enviado.")
      } else {
        toast.success("Alterações salvas com sucesso!")
      }
      // G2.1 FASE 3 — propaga a preferência de som ao player (StudyProvider
      // aplica via selectSound; "Sino"/legados resultam em no-op).
      try {
        window.dispatchEvent(new CustomEvent(TIMER_SOUND_PREFERENCE_EVENT, { detail: somTimer }))
      } catch { /* ambiente sem window: sem player para avisar */ }
      router.refresh()
      onOpenChange(false)
    } catch {
      toast.error("Erro inesperado ao salvar.")
    } finally {
      setIsSaving(false)
    }
  }

  const handleAddCategory = () => {
    if (!newCategoryInput.trim()) return
    const trimmed = newCategoryInput.trim()
    if (customCategories.includes(trimmed)) {
      toast.info("Esta categoria já existe.")
      return
    }
    setCustomCategories([...customCategories, trimmed])
    setNewCategoryInput("")
    setShowAddCat(false)
    // P2 item 14: ainda é só estado local — só persiste ao clicar em Salvar.
    toast.info("Categoria adicionada à lista. Clique em Salvar para confirmar.")
  }

  const handleRemoveCategory = (catToRemove: string) => {
    setCustomCategories(customCategories.filter((c) => c !== catToRemove))
    toast.info(`Categoria "${catToRemove}" removida da lista. Clique em Salvar para confirmar.`)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* P2 item 14: altura máxima em dvh (acompanha a barra do navegador
          no celular). Antes não havia teto: em abas altas (Preferências,
          Notificações etc.) o modal crescia além da tela e o rodapé
          Salvar/Cancelar ficava fora da área visível, sem rolagem útil. */}
      <DialogContent className="sm:max-w-3xl max-h-[calc(100dvh-2rem)] p-0 overflow-hidden flex flex-col rounded-xl border shadow-xl" onCloseAutoFocus={onCloseAutoFocus}>
        <div className="flex flex-col sm:flex-row flex-1 min-h-0 sm:min-h-[min(520px,calc(100dvh-2rem))] bg-card text-foreground">
          {/* Painel Esquerdo (Sidebar de Configurações) — rolável e com teto
              no celular para não empurrar conteúdo/rodapé para fora. */}
          <div className="w-full sm:w-64 shrink-0 sm:shrink max-h-[42dvh] sm:max-h-none overflow-y-auto bg-muted/40 p-4 sm:p-5 border-b sm:border-b-0 sm:border-r flex flex-col justify-between space-y-4 sm:space-y-6">
            <div className="space-y-6">
              {/* Header Minha Conta — G2.23: é o título do modal (antes o
                  diálogo não tinha nome acessível; o Radix exige um). */}
              <DialogTitle className="text-xl font-semibold tracking-tight text-foreground">Minha Conta</DialogTitle>

              {/* Avatar + Carregar Foto */}
              <div className="flex items-center gap-3">
                <div className="relative w-14 h-14 rounded-full border border-primary bg-white dark:bg-slate-900 text-primary flex items-center justify-center shrink-0 shadow-xs overflow-hidden">
                  {avatarSrc ? (
                    <Image
                      src={avatarSrc}
                      alt={`Foto de ${displayName}`}
                      fill
                      sizes="56px"
                      className="object-cover"
                      unoptimized
                      onError={() => setFailedAvatarSrc(avatarSrc)}
                    />
                  ) : (
                    <span aria-hidden className="text-base font-semibold">{initialsForName(displayName)}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <span className="type-label block">
                    FOTO DE PERFIL
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    ref={fileInputRef}
                    onChange={(e) => {
                      handleAvatarSelected(e.target.files?.[0])
                      e.target.value = ""
                    }}
                  />
                  <div className="flex items-center gap-1 mt-1">
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isUploadingAvatar}
                      className="px-3 py-1 max-md:min-h-10 bg-slate-700 hover:bg-slate-800 text-white font-semibold text-xs rounded-md transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {isUploadingAvatar ? "Processando..." : "Carregar Foto"}
                    </button>
                    {avatarImg && (
                      <button
                        onClick={handleRemoveAvatar}
                        className="p-1 max-md:flex max-md:h-10 max-md:w-10 max-md:items-center max-md:justify-center rounded-md text-muted-foreground hover:text-rose-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title="Remover foto"
                        aria-label="Remover foto"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 6 abas das seções — G2.23: eram botões soltos dentro de <nav>,
                  sem estado selecionado nem relação com o conteúdo. Padrão APG
                  VERTICAL com ativação automática (as seções são formulários
                  locais, trocar é imediato): ↑ ↓ Home End. */}
              <div
                role="tablist"
                aria-label="Seções da conta"
                aria-orientation="vertical"
                className="space-y-1 pt-2"
                onKeyDown={(event) => handleTabListKeyDown(event, { activation: "automatic", orientation: "vertical" })}
              >
                <button
                  type="button"
                  role="tab"
                  id={sectionTabId("DADOS")}
                  aria-selected={activeTab === "DADOS"}
                  aria-controls={sectionPanelId}
                  tabIndex={activeTab === "DADOS" ? 0 : -1}
                  onClick={() => setActiveTab("DADOS")}
                  className={`font-semibold w-full flex items-center gap-2.5 px-3 py-2 max-md:min-h-10 rounded-lg text-xs transition-all text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                    activeTab === "DADOS"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <User aria-hidden className="h-4 w-4" />
                  <span>Dados Pessoais</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  id={sectionTabId("PREFERENCIAS")}
                  aria-selected={activeTab === "PREFERENCIAS"}
                  aria-controls={sectionPanelId}
                  tabIndex={activeTab === "PREFERENCIAS" ? 0 : -1}
                  onClick={() => setActiveTab("PREFERENCIAS")}
                  className={`font-semibold w-full flex items-center gap-2.5 px-3 py-2 max-md:min-h-10 rounded-lg text-xs transition-all text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                    activeTab === "PREFERENCIAS"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <Settings aria-hidden className="h-4 w-4" />
                  <span>Preferências</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  id={sectionTabId("RANKING")}
                  aria-selected={activeTab === "RANKING"}
                  aria-controls={sectionPanelId}
                  tabIndex={activeTab === "RANKING" ? 0 : -1}
                  onClick={() => setActiveTab("RANKING")}
                  className={`font-semibold w-full flex items-center gap-2.5 px-3 py-2 max-md:min-h-10 rounded-lg text-xs transition-all text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                    activeTab === "RANKING"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <Trophy aria-hidden className="h-4 w-4" />
                  <span>Ranking</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  id={sectionTabId("CATEGORIAS")}
                  aria-selected={activeTab === "CATEGORIAS"}
                  aria-controls={sectionPanelId}
                  tabIndex={activeTab === "CATEGORIAS" ? 0 : -1}
                  onClick={() => setActiveTab("CATEGORIAS")}
                  className={`font-semibold w-full flex items-center gap-2.5 px-3 py-2 max-md:min-h-10 rounded-lg text-xs transition-all text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                    activeTab === "CATEGORIAS"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <Tag aria-hidden className="h-4 w-4" />
                  <span>Categorias</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  id={sectionTabId("NOTIFICACOES")}
                  aria-selected={activeTab === "NOTIFICACOES"}
                  aria-controls={sectionPanelId}
                  tabIndex={activeTab === "NOTIFICACOES" ? 0 : -1}
                  onClick={() => setActiveTab("NOTIFICACOES")}
                  className={`font-semibold w-full flex items-center gap-2.5 px-3 py-2 max-md:min-h-10 rounded-lg text-xs transition-all text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                    activeTab === "NOTIFICACOES"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <Bell aria-hidden className="h-4 w-4" />
                  <span>Notificações</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  id={sectionTabId("SEGURANCA")}
                  aria-selected={activeTab === "SEGURANCA"}
                  aria-controls={sectionPanelId}
                  tabIndex={activeTab === "SEGURANCA" ? 0 : -1}
                  onClick={() => setActiveTab("SEGURANCA")}
                  className={`font-semibold w-full flex items-center gap-2.5 px-3 py-2 max-md:min-h-10 rounded-lg text-xs transition-all text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ${
                    activeTab === "SEGURANCA"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <Shield aria-hidden className="h-4 w-4" />
                  <span>Segurança</span>
                </button>
              </div>
            </div>

            {/* Botão Sair no Rodapé da Sidebar */}
            <button
              onClick={async () => {
                clearUserLocalData()
                await clearOfflinePrivateDataForLogout()
                await logoutAction()
                window.location.replace("/login")
              }}
              className="w-full flex items-center gap-2 px-3 py-2 max-md:min-h-10 rounded-lg text-xs font-semibold text-muted-foreground hover:text-rose-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LogOut className="h-4 w-4" />
              <span>Sair</span>
            </button>
          </div>

          {/* Painel Direito: só o conteúdo da aba rola (min-h-0 + overflow);
              o rodapé abaixo fica fora da rolagem e sempre visível, em
              todas as abas (Dados/Preferências/Ranking/Categorias/
              Notificações/Segurança compartilham este mesmo rodapé). */}
          <div className="flex-1 min-h-0 min-w-0 flex flex-col">
            <div role="tabpanel" id={sectionPanelId} aria-labelledby={sectionTabId(activeTab)} className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
            {isLoadingProfile ? (
              <div className="flex flex-1 items-center justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            ) : (
              <>
                {/* CONTEÚDO TAB 1: Dados Pessoais */}
                {activeTab === "DADOS" && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="type-label" htmlFor="conta-nome">
                          NOME
                        </label>
                        <Input id="conta-nome" value={nome} onChange={(e) => setNome(e.target.value)} />
                      </div>

                      <div className="space-y-1">
                        <label className="type-label" htmlFor="conta-sobrenome">
                          SOBRENOME
                        </label>
                        <Input id="conta-sobrenome" value={sobrenome} onChange={(e) => setSobrenome(e.target.value)} />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="type-label" htmlFor="conta-apelido">
                          APELIDO
                        </label>
                        <Input id="conta-apelido" value={apelido} onChange={(e) => setApelido(e.target.value)} />
                      </div>

                      <div className="space-y-1">
                        <label className="type-label" htmlFor="conta-aniversario">
                          ANIVERSÁRIO
                        </label>
                        <Input id="conta-aniversario"
                          type="date"
                          value={aniversario}
                          onChange={(e) => setAniversario(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
                      <div className="space-y-1 col-span-2 sm:col-span-1">
                        <label className="type-label" htmlFor="conta-genero">
                          GÊNERO
                        </label>
                        <select id="conta-genero"
                          value={genero}
                          onChange={(e) => setGenero(e.target.value)}
                          className="w-full h-9 rounded-md border border-input bg-background px-3 text-base sm:text-xs max-md:min-h-10"
                        >
                          <option value="Não Informado">Não Informado</option>
                          <option value="Masculino">Masculino</option>
                          <option value="Feminino">Feminino</option>
                        </select>
                      </div>

                      <div className="space-y-1 col-span-1">
                        <label className="type-label" htmlFor="conta-cidade">
                          CIDADE
                        </label>
                        <Input id="conta-cidade"
                          value={cidade}
                          onChange={(e) => setCidade(e.target.value)}
                          placeholder="Ex: Vitória"
                        />
                      </div>

                      <div className="space-y-1 col-span-1">
                        <label className="type-label" htmlFor="conta-uf">
                          UF
                        </label>
                        <select id="conta-uf"
                          value={uf}
                          onChange={(e) => setUf(e.target.value)}
                          className="w-full h-9 rounded-md border border-input bg-background px-3 text-base sm:text-xs max-md:min-h-10"
                        >
                          <option value="">—</option>
                          {/* P2 item 14: as 27 UFs em ordem alfabética (antes
                              só ES/SP/RJ/MG/PR). Valor salvo continua sendo
                              a sigla, então o já gravado é preservado. */}
                          {BRAZIL_UFS.map((brazilUf) => (
                            <option key={brazilUf.code} value={brazilUf.code}>
                              {brazilUf.code} — {brazilUf.name}
                            </option>
                          ))}
                          {/* Valor legado fora da lista continua visível em
                              vez de sumir do select ao abrir o modal. */}
                          {uf && !isBrazilUf(uf) ? <option value={uf}>{uf}</option> : null}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="type-label" htmlFor="conta-e-mail">
                        E-MAIL
                      </label>
                      <Input id="conta-e-mail"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        Ao alterar, você receberá um link de confirmação no novo e-mail.
                      </p>
                    </div>
                  </div>
                )}

                {/* CONTEÚDO TAB 2: Preferências */}
                {activeTab === "PREFERENCIAS" && (
                  <div className="space-y-5">
                    {/* Classificação de Desempenho (Ativada e Configurável) */}
                    <div className="space-y-2.5 bg-muted/20 p-3.5 rounded-xl border">
                      <div className="flex items-center justify-between">
                        <label className="type-label block">
                          CLASSIFICAÇÃO DE DESEMPENHO
                        </label>
                        <span className="text-[11px] text-muted-foreground font-semibold">
                          Faixas de Acerto (%)
                        </span>
                      </div>

                      {/* Espectro Visual Dinâmico */}
                      <div className="flex h-6 rounded-md overflow-hidden font-semibold text-[11px] text-white text-center shadow-xs transition-all">
                        <div
                          style={{ width: `${ruimThreshold}%` }}
                          className="bg-rose-700 flex items-center justify-center transition-all min-w-[36px]"
                          title={`Ruim: 0% a ${ruimThreshold}%`}
                        >
                          Ruim
                        </div>
                        <div
                          style={{ width: `${Math.max(0, regularThreshold - ruimThreshold)}%` }}
                          className="bg-amber-400 text-amber-950 flex items-center justify-center transition-all min-w-[48px]"
                          title={`Regular: ${ruimThreshold}% a ${regularThreshold}%`}
                        >
                          Regular
                        </div>
                        <div
                          style={{ width: `${Math.max(0, 100 - regularThreshold)}%` }}
                          className="bg-emerald-700 flex items-center justify-center transition-all min-w-[36px]"
                          title={`Bom: ${regularThreshold}% a 100%`}
                        >
                          Bom
                        </div>
                      </div>

                      {/* Controles de Porcentagem */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-rose-700 dark:text-rose-400" htmlFor="conta-limite-ruim-ate">
                            Limite Ruim (até %)
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input id="conta-limite-ruim-ate"
                              type="number"
                              min={10}
                              max={regularThreshold - 1}
                              value={ruimThreshold}
                              onChange={(e) => {
                                const v = Math.max(5, Math.min(regularThreshold - 1, Number(e.target.value) || 0))
                                setRuimThreshold(v)
                              }}
                              className="w-full h-8 px-2.5 rounded-lg border text-base sm:text-xs tabular-nums font-semibold bg-background text-foreground max-md:min-h-10"
                            />
                            <span className="text-xs font-semibold text-muted-foreground">%</span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-amber-700 dark:text-amber-400" htmlFor="conta-limite-regular-ate">
                            Limite Regular (até %)
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input id="conta-limite-regular-ate"
                              type="number"
                              min={ruimThreshold + 1}
                              max={99}
                              value={regularThreshold}
                              onChange={(e) => {
                                const v = Math.max(ruimThreshold + 1, Math.min(99, Number(e.target.value) || 0))
                                setRegularThreshold(v)
                              }}
                              className="w-full h-8 px-2.5 rounded-lg border text-base sm:text-xs tabular-nums font-semibold bg-background text-foreground max-md:min-h-10"
                            />
                            <span className="text-xs font-semibold text-muted-foreground">%</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* G1.17: bloco "PERÍODO DAS REVISÕES" removido — eram
                        chips/‘+’ sem handler, estado ou backend (UI morta
                        que parecia filtro funcional). Não existe modelo de
                        filtro por período nas reviews; reintroduzir somente
                        com contrato de produto. */}

                    {/* Primeiro dia da semana & Som do Timer */}
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="type-label" htmlFor="conta-primeiro-dia-da-semana">
                          PRIMEIRO DIA DA SEMANA
                        </label>
                        <select id="conta-primeiro-dia-da-semana"
                          value={primeiroDia}
                          onChange={(e) => setPrimeiroDia(e.target.value)}
                          className="w-full h-9 rounded-md border border-input bg-background px-3 text-base sm:text-xs max-md:min-h-10"
                        >
                          <option value="Domingo">Domingo</option>
                          <option value="Segunda-feira">Segunda-feira</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="type-label" htmlFor="conta-som-do-timer">
                          SOM DO TIMER
                        </label>
                        <div className="flex items-center gap-2">
                          <select id="conta-som-do-timer"
                            value={somTimer}
                            onChange={(e) => setSomTimer(normalizeTimerSoundOption(e.target.value))}
                            className="w-full h-9 rounded-md border border-input bg-background px-3 text-base sm:text-xs max-md:min-h-10"
                          >
                            <option value="Melodia 1">Melodia 1</option>
                            <option value="Silencioso">Silencioso</option>
                          </select>
                          {/* G2.2: "Sino" removido — sem ID correspondente no
                              sistema (só loops ambientes). Legado normaliza
                              para "Melodia 1" na leitura. */}
                        </div>
                      </div>
                    </div>

                    {/* Fuso Horário */}
                    <div className="space-y-1">
                      <label className="type-label" htmlFor="conta-fuso-horario">
                        FUSO HORÁRIO
                      </label>
                      <select id="conta-fuso-horario"
                        value={fusoHorario}
                        onChange={(e) => setFusoHorario(e.target.value)}
                        className="w-full h-9 rounded-md border border-input bg-background px-3 text-base sm:text-xs max-md:min-h-10"
                      >
                        <option value="(UTC-03:00) Brasília">(UTC-03:00) Brasília</option>
                        <option value="(UTC-04:00) Manaus">(UTC-04:00) Manaus</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* CONTEÚDO TAB 3: Ranking */}
                {activeTab === "RANKING" && (
                  <div className="space-y-6">
                    <div className="space-y-3">
                      <label className="type-label block">
                        PRIVACIDADE DO PERFIL DE DESEMPENHO
                      </label>
                      <p className="text-xs text-muted-foreground">
                        Permitir que outros usuários vejam seu perfil de desempenho ao clicar no seu
                        nome no Ranking.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <label
                          className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition-all ${
                            perfilPublico
                              ? "bg-primary/10 border-primary"
                              : "bg-muted/10 border-border hover:bg-muted/20"
                          }`}
                        >
                          <input
                            type="radio"
                            name="perfilPublicoRadio"
                            checked={perfilPublico}
                            onChange={() => setPerfilPublico(true)}
                            className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                          />
                          <div>
                            <span className="text-xs font-semibold text-foreground block">
                              Público (Recomendado)
                            </span>
                            <span className="text-xs text-muted-foreground leading-tight block mt-0.5">
                              Exibe tempo estudado, constância, acertos e disciplinas para a
                              comunidade.
                            </span>
                          </div>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition-all ${
                            !perfilPublico
                              ? "bg-primary/10 border-primary"
                              : "bg-muted/10 border-border hover:bg-muted/20"
                          }`}
                        >
                          <input
                            type="radio"
                            name="perfilPublicoRadio"
                            checked={!perfilPublico}
                            onChange={() => setPerfilPublico(false)}
                            className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                          />
                          <div>
                            <span className="text-xs font-semibold text-foreground block">Privado</span>
                            <span className="text-xs text-muted-foreground leading-tight block mt-0.5">
                              Outros usuários verão apenas seu nome e posição, mantendo suas
                              métricas ocultas.
                            </span>
                          </div>
                        </label>
                      </div>
                    </div>

                    {/* Minha Foto */}
                    <div className="space-y-3">
                      <label className="type-label block">
                        MINHA FOTO
                      </label>
                      <div className="space-y-2 text-xs font-semibold">
                        <label className="flex items-center gap-3 cursor-pointer max-md:min-h-10">
                          <input
                            type="radio"
                            name="foto"
                            checked={tipoFoto === "foto"}
                            onChange={() => setTipoFoto("foto")}
                            className="h-5 w-5 shrink-0 accent-primary"
                          />
                          <div className="relative w-7 h-7 rounded-full border border-primary text-primary flex items-center justify-center overflow-hidden">
                            {avatarSrc ? (
                              <Image src={avatarSrc} alt="" fill sizes="28px" className="object-cover" unoptimized onError={() => setFailedAvatarSrc(avatarSrc)} />
                            ) : (
                              <span aria-hidden className="text-[11px] font-semibold">{initialsForName(displayName)}</span>
                            )}
                          </div>
                          <span>Usar minha foto de perfil</span>
                        </label>

                        <label className="flex items-center gap-3 cursor-pointer max-md:min-h-10">
                          <input
                            type="radio"
                            name="foto"
                            checked={tipoFoto === "iniciais"}
                            onChange={() => setTipoFoto("iniciais")}
                            className="h-5 w-5 shrink-0 accent-primary"
                          />
                          <div className="w-7 h-7 rounded-full bg-primary text-primary-foreground font-semibold text-xs flex items-center justify-center">
                            {initialsForName(displayName)}
                          </div>
                          <span>Usar minhas iniciais</span>
                        </label>
                      </div>
                    </div>

                    {/* Meu Nome */}
                    <div className="space-y-3">
                      <label className="type-label block">
                        MEU NOME
                      </label>
                      <div className="space-y-2 text-xs font-semibold">
                        <label className="flex items-center gap-3 cursor-pointer max-md:min-h-10">
                          <input
                            type="radio"
                            name="nome"
                            checked={tipoNome === "nome"}
                            onChange={() => setTipoNome("nome")}
                            className="h-5 w-5 shrink-0 accent-primary"
                          />
                          <span>Usar meu nome de perfil</span>
                        </label>

                        <label className="flex items-center gap-3 cursor-pointer max-md:min-h-10">
                          <input
                            type="radio"
                            name="nome"
                            checked={tipoNome === "apelido"}
                            onChange={() => setTipoNome("apelido")}
                            className="h-5 w-5 shrink-0 accent-primary"
                          />
                          <span>Usar meu apelido</span>
                        </label>
                      </div>
                      {tipoNome === "apelido" && (
                        <Input
                          value={apelido}
                          onChange={(e) => setApelido(e.target.value)}
                          className="mt-1"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* CONTEÚDO TAB 4: Categorias */}
                {activeTab === "CATEGORIAS" && (
                  <div className="space-y-6">
                    <div className="space-y-3">
                      <label className="type-label block">
                        CATEGORIAS FIXAS
                      </label>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge className="bg-purple-600 text-white font-semibold text-xs px-3 py-1">
                          TEORIA
                        </Badge>
                        <Badge className="bg-rose-500 text-white font-semibold text-xs px-3 py-1">
                          REVISÃO
                        </Badge>
                        <Badge className="bg-emerald-500 text-white font-semibold text-xs px-3 py-1">
                          QUESTÕES
                        </Badge>
                        <Badge className="bg-sky-500 text-white font-semibold text-xs px-3 py-1">
                          SIMULADOS
                        </Badge>
                      </div>
                    </div>

                    <div className="space-y-3 pt-2">
                      <label className="type-label block">
                        CATEGORIAS PERSONALIZADAS
                      </label>

                      <div className="flex items-center gap-2 flex-wrap">
                        {customCategories.map((cat, idx) => (
                          <Badge
                            key={idx}
                            variant="outline"
                            className="text-xs font-semibold gap-1.5 pl-2.5 pr-1.5 py-1 flex items-center"
                          >
                            <span>{cat}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveCategory(cat)}
                              className="text-muted-foreground hover:text-rose-500 rounded-full p-0.5 max-md:flex max-md:h-10 max-md:w-10 max-md:items-center max-md:justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              title={`Remover ${cat}`}
                              aria-label={`Remover ${cat}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ))}

                        {showAddCat ? (
                          <div className="flex items-center gap-1">
                            <Input
                              value={newCategoryInput}
                              onChange={(e) => setNewCategoryInput(e.target.value)}
                              placeholder="Nova categoria"
                              className="h-8 text-base sm:text-xs w-36"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault()
                                  handleAddCategory()
                                }
                              }}
                            />
                            <Button
                              size="sm"
                              onClick={handleAddCategory}
                              className="bg-primary text-primary-foreground h-8 text-xs"
                              aria-label="Adicionar categoria"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setShowAddCat(true)}
                            className="px-3 py-1 max-md:min-h-10 max-md:min-w-10 border rounded-md text-xs font-semibold hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label="Adicionar categoria"
                          >
                            +
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* CONTEÚDO TAB 5: Notificações */}
                {activeTab === "NOTIFICACOES" && (
                  <div className="space-y-4">
                    <span className="type-label block">
                      PREFERÊNCIAS DE E-MAIL E NOTIFICAÇÕES
                    </span>

                    {/* Preferências de notificação: seis opções idênticas em estrutura —
                        uma única superfície com divisórias no lugar de seis cards
                        repetidos com borda própria (grade de cards iguais). */}
                    <div className="rounded-xl border bg-card divide-y divide-border">
                      <label className="p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer hover:bg-muted/30 transition-colors">
                        <input
                          type="checkbox"
                          checked={notifResumoSemanal}
                          onChange={(e) => setNotifResumoSemanal(e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded accent-primary focus:ring-primary"
                        />
                        <div>
                          <span className="block font-semibold text-xs text-foreground">Resumo Semanal</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Relatório semanal consolidado com horas estudadas, questões respondidas e
                            taxa de acerto.
                          </p>
                        </div>
                      </label>

                      <label className="p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer hover:bg-muted/30 transition-colors">
                        <input
                          type="checkbox"
                          checked={notifConstancia}
                          onChange={(e) => setNotifConstancia(e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded accent-primary focus:ring-primary"
                        />
                        <div>
                          <span className="block font-semibold text-xs text-foreground">
                            Lembretes de Estudo & Constância
                          </span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Lembretes para manter o ritmo dos seus estudos e proteger sua sequência de
                            dias consecutivos.
                          </p>
                        </div>
                      </label>

                      <label className="p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer hover:bg-muted/30 transition-colors">
                        <input
                          type="checkbox"
                          checked={notifRevisao}
                          onChange={(e) => setNotifRevisao(e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded accent-primary focus:ring-primary"
                        />
                        <div>
                          <span className="block font-semibold text-xs text-foreground">Alertas de Revisão</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Avisos quando houver flashcards e matérias agendadas pelo algoritmo de
                            repetição espaçada.
                          </p>
                        </div>
                      </label>

                      <label className="p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer hover:bg-muted/30 transition-colors">
                        <input
                          type="checkbox"
                          checked={notifImportacoes}
                          onChange={(e) => setNotifImportacoes(e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded accent-primary focus:ring-primary"
                        />
                        <div>
                          <span className="block font-semibold text-xs text-foreground">
                            Importações de Histórico
                          </span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            E-mail de confirmação e resumo de processamento ao importar dados
                            externos.
                          </p>
                        </div>
                      </label>

                      <label className="p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer hover:bg-muted/30 transition-colors">
                        <input
                          type="checkbox"
                          checked={notifRanking}
                          onChange={(e) => setNotifRanking(e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded accent-primary focus:ring-primary"
                        />
                        <div>
                          <span className="block font-semibold text-xs text-foreground">Ranking & Conquistas</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Notificações sobre evolução de posição no ranking geral e novos troféus
                            conquistados.
                          </p>
                        </div>
                      </label>

                      <label className="p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer hover:bg-muted/30 transition-colors">
                        <input
                          type="checkbox"
                          checked={notifFeedback}
                          onChange={(e) => setNotifFeedback(e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded accent-primary focus:ring-primary"
                        />
                        <div>
                          <span className="block font-semibold text-xs text-foreground">Feedback e observações</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Mensagens com observações sobre a sua evolução.
                          </p>
                        </div>
                      </label>
                    </div>

                    {/* Card de Teste do Serviço de E-mail */}
                    <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                      <div className="flex items-center gap-2">
                        <Mail className="h-4 w-4 text-primary" />
                        <h4 className="font-semibold text-xs text-foreground">
                          Teste do Serviço Resend
                        </h4>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Enviaremos um e-mail de teste para:{" "}
                        <strong className="text-foreground font-semibold">
                          {email || userEmail || "sua conta"}
                        </strong>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSendingTestEmail}
                        onClick={async () => {
                          setIsSendingTestEmail(true)
                          try {
                            const res = await sendTestEmailAction()
                            if (res.success) {
                              toast.success(res.message || "E-mail de teste enviado!")
                            } else {
                              toast.error(res.error || "Erro ao enviar e-mail de teste.")
                            }
                          } catch {
                            toast.error("Erro inesperado ao disparar teste.")
                          } finally {
                            setIsSendingTestEmail(false)
                          }
                        }}
                        className="border-primary text-primary hover:bg-primary/10 font-semibold text-xs gap-2"
                      >
                        {isSendingTestEmail ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        {isSendingTestEmail ? "Enviando..." : "Enviar E-mail de Teste"}
                      </Button>
                    </div>
                  </div>
                )}

                {/* CONTEÚDO TAB 6: Segurança */}
                {activeTab === "SEGURANCA" && (
                  <div className="space-y-4">
                    <span className="type-label block">
                      ALTERAR SENHA
                    </span>

                    <div className="space-y-3 max-w-sm">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-muted-foreground" htmlFor="conta-senha-atual">
                          Senha Atual
                        </label>
                        <Input id="conta-senha-atual"
                          type="password"
                          value={senhaAtual}
                          onChange={(e) => setSenhaAtual(e.target.value)}
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-muted-foreground" htmlFor="conta-nova-senha">
                          Nova Senha
                        </label>
                        <Input id="conta-nova-senha"
                          type="password"
                          value={novaSenha}
                          onChange={(e) => setNovaSenha(e.target.value)}
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-muted-foreground" htmlFor="conta-confirmar-nova-senha">
                          Confirmar Nova Senha
                        </label>
                        <Input id="conta-confirmar-nova-senha"
                          type="password"
                          value={confirmarSenha}
                          onChange={(e) => setConfirmarSenha(e.target.value)}
                        />
                      </div>

                      <Button
                        onClick={handleChangePassword}
                        disabled={isChangingPassword}
                        className="w-full mt-2"
                      >
                        {isChangingPassword ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Alterando...
                          </>
                        ) : (
                          "Alterar Senha"
                        )}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
            </div>

            {/* Botões do Rodapé: Cancelar & Salvar — fixo (shrink-0), fora da
                área rolável, visível no desktop e no celular. */}
            <div className="shrink-0 flex items-center justify-end gap-3 px-4 sm:px-6 py-3 sm:py-4 border-t bg-card">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="border-primary text-primary hover:bg-primary/10 font-semibold text-xs px-6 h-9"
              >
                Cancelar
              </Button>

              <Button
                onClick={handleSave}
                disabled={isSaving || isLoadingProfile || isUploadingAvatar}
                className="gap-1.5"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Salvando...
                  </>
                ) : (
                  "Salvar"
                )}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
