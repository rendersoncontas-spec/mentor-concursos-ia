"use client"

import { useEffect, useState } from "react"

import Image from "next/image"

import {
  BookOpen,
  Clock,
  Flame,
  HelpCircle,
  History,
  Lock,
  Target,
  Timer,
  TrendingUp,
  Zap,
} from "lucide-react"

import {
  type PublicStudyProfile,
  getPublicStudyProfileAction,
} from "@/application/ranking/public-study-profile.action"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import {
  PROFILE_LOAD_ERROR_MESSAGE,
  formatRankingHoursLabel,
} from "@/features/ranking/lib/ranking-display"
import { displayableAvatarUrl } from "@/lib/avatar-display"
import { formatDisplayName } from "@/lib/display-name"
import { initialsForName } from "@/lib/initials"
import { formatCountPtBr, pluralize, pluralWord } from "@/lib/plural"

interface PublicStudyProfileModalProps {
  userId: string | null
  initialName?: string | undefined
  initialBgColor?: string | undefined
  initialRank?: number | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Percentual em pt-BR (vírgula decimal), sem mudar o valor. */
function formatPercent(value: number): string {
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
}

function formatMinutes(minutes: number): string {
  if (minutes <= 0) return "0min"
  if (minutes < 60) return `${minutes}min`
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  const grouped = h.toLocaleString("pt-BR", { maximumFractionDigits: 0 })
  return m === 0 ? `${grouped}h` : `${grouped}h ${m}min`
}

function getRankBadgeClass(rank: number): string {
  if (rank === 1) return "bg-amber-500 text-white"
  if (rank === 2) return "bg-slate-400 text-white"
  return "bg-amber-700 text-white"
}

function getAccuracyBadgeClass(accuracy: number): string {
  if (accuracy >= 80) {
    return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
  }
  if (accuracy >= 60) {
    return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20"
  }
  return "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20"
}

export function PublicStudyProfileModal({
  userId,
  initialName,
  initialBgColor,
  initialRank,
  open,
  onOpenChange,
}: PublicStudyProfileModalProps) {
  const [profile, setProfile] = useState<PublicStudyProfile | null>(null)
  const [fetchedForId, setFetchedForId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [failedAvatarSrc, setFailedAvatarSrc] = useState<string | null>(null)

  const isLoading = Boolean(open && userId && fetchedForId !== userId)

  useEffect(() => {
    if (!open || !userId) {
      return
    }

    let isMounted = true

    getPublicStudyProfileAction(userId)
      .then((res) => {
        if (!isMounted) return
        setFetchedForId(userId)
        if (res.success && res.data) {
          setProfile(res.data)
          setError(null)
        } else {
          setProfile(null)
          // Erro cru do servidor nunca vai para a tela.
          setError(PROFILE_LOAD_ERROR_MESSAGE)
        }
      })
      .catch(() => {
        if (!isMounted) return
        setFetchedForId(userId)
        setProfile(null)
        setError(PROFILE_LOAD_ERROR_MESSAGE)
      })

    return () => {
      isMounted = false
    }
  }, [open, userId])

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      setProfile(null)
      setFetchedForId(null)
      setError(null)
    }
    onOpenChange(isOpen)
  }

  // Perfil de outro aluno (troca de seleção) nunca vaza para este modal:
  // só vale o que a ação devolveu para o userId atual.
  const currentProfile = fetchedForId === userId ? profile : null
  const isPrivate = currentProfile?.isPrivate ?? false
  // Perfil privado: cabeçalho genérico, sem nome/foto/iniciais reais
  // vindos de prop antiga. Foto, quando aparece, é só a que a ação
  // devolveu (já validada) — nunca uma foto passada por prop, que
  // poderia ser antiga ou de outro tipo de avatar.
  // Fase 3E: mesmo nome padronizado do ranking/header/perfil.
  let displayName = formatDisplayName(initialName)
  let initials = initialsForName(displayName)
  let bgColor = initialBgColor || "bg-blue-600"
  if (currentProfile) {
    displayName = formatDisplayName(currentProfile.name)
    initials = currentProfile.name
      ? initialsForName(displayName)
      : currentProfile.initials || "ES"
    bgColor = currentProfile.bgColor || "bg-blue-600"
  }
  if (isPrivate) {
    displayName = "Estudante"
    initials = "ES"
    bgColor = "bg-slate-500"
  }
  // Fase 3E: foto genérica/silhueta ou quebrada cai para as iniciais.
  const rawAvatarUrl = !isPrivate && currentProfile ? displayableAvatarUrl(currentProfile.avatarUrl) : null
  const avatarUrl = rawAvatarUrl && failedAvatarSrc !== rawAvatarUrl ? rawAvatarUrl : null

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg md:max-w-2xl p-0 gap-0 overflow-hidden rounded-lg border-border bg-card shadow-2xl max-h-[92vh] flex flex-col">
        {/* Header Visual */}
        <DialogHeader className="p-4 border-b bg-muted/30 shrink-0 relative">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex items-center gap-3 min-w-0">
              {/* Avatar ou Inicial */}
              <div className="relative shrink-0">
                {avatarUrl ? (
                  <div className="relative h-12 w-12 sm:h-14 sm:w-14 rounded-full border-2 border-primary/20 bg-background shadow-xs overflow-hidden">
                    <Image
                      src={avatarUrl}
                      alt={displayName}
                      fill
                      sizes="56px"
                      className="object-cover"
                      unoptimized
                      onError={() => setFailedAvatarSrc(avatarUrl)}
                    />
                  </div>
                ) : (
                  <div
                    className={`h-12 w-12 sm:h-14 sm:w-14 rounded-full ${bgColor} text-white flex items-center justify-center font-semibold text-sm sm:text-base shadow-xs`}
                  >
                    {initials}
                  </div>
                )}

                {!isPrivate && initialRank && initialRank <= 3 && (
                  <span
                    className={`absolute -bottom-1 -right-1 min-w-5 h-5 px-0.5 rounded-full flex items-center justify-center text-[11px] font-semibold border-2 border-card ${getRankBadgeClass(
                      initialRank,
                    )}`}
                  >
                    {initialRank}º
                  </span>
                )}
              </div>

              {/* Nome e Cargo */}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <DialogTitle className="text-base sm:text-lg font-semibold text-foreground truncate" title={displayName}>
                    {displayName}
                  </DialogTitle>
                  {!isPrivate && currentProfile?.isSelf && (
                    <Badge className="bg-primary text-primary-foreground text-[11px] font-semibold px-1.5 py-0">
                      VOCÊ
                    </Badge>
                  )}
                  {!isPrivate && initialRank && initialRank > 3 && (
                    <Badge
                      variant="outline"
                      className="text-[11px] font-semibold px-1.5 py-0 text-muted-foreground"
                    >
                      #{initialRank} no Ranking
                    </Badge>
                  )}
                </div>
                <DialogDescription className="text-xs text-muted-foreground truncate mt-0.5">
                  {/* Fase H: antes `targetContest` — constante "Concurseiro", não o
                      concurso do aluno. */}
                  Perfil de estudo
                </DialogDescription>
              </div>
            </div>
          </div>
        </DialogHeader>

        {/* Corpo do Modal */}
        <div className="p-4 overflow-y-auto space-y-4 text-xs sm:text-sm">
          {isLoading && (
            <div className="space-y-4" aria-busy="true" role="status">
              <span className="sr-only">Carregando perfil de estudos…</span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-2.5">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-20 rounded-lg" />
                ))}
              </div>
              <Skeleton className="h-16 rounded-lg" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-40 rounded-md" />
                <Skeleton className="h-12 rounded-lg" />
                <Skeleton className="h-12 rounded-lg" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-4 w-36 rounded-md" />
                <Skeleton className="h-10 rounded-lg" />
                <Skeleton className="h-10 rounded-lg" />
              </div>
            </div>
          )}

          {!isLoading && error && (
            <div className="py-8 text-center space-y-3">
              <div className="w-10 h-10 rounded-full bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
                <HelpCircle className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">{error}</p>
            </div>
          )}

          {/* PERFIL PRIVADO */}
          {!isLoading && !error && isPrivate && (
            <div className="py-10 text-center space-y-3 px-4">
              <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center mx-auto text-muted-foreground/70">
                <Lock className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-foreground">Perfil Privado</h4>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto leading-relaxed">
                  Este usuário mantém seu desempenho de estudos privado.
                </p>
              </div>
            </div>
          )}

          {/* PERFIL PÚBLICO OU PRÓPRIO USUÁRIO */}
          {!isLoading && !error && !isPrivate && currentProfile && (
            <div className="space-y-4">
              {/* 1. Cards de Métricas Principais */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
                {/* Tempo Estudado */}
                <div className="rounded-lg border bg-muted/15 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Clock className="h-3.5 w-3.5 text-primary" />
                    <span className="text-[11px] font-semibold">
                      Tempo Total
                    </span>
                  </div>
                  <p className="text-base sm:text-lg font-semibold text-foreground tabular-nums">
                    {formatRankingHoursLabel(currentProfile.stats?.formattedHours) || "0min"}
                  </p>
                  <span className="text-[11px] text-muted-foreground block">registrado</span>
                </div>

                {/* Constância / Sequência */}
                <div className="rounded-lg border bg-muted/15 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    <span className="text-[11px] font-semibold">
                      Constância
                    </span>
                  </div>
                  <p className="text-base sm:text-lg font-semibold text-foreground tabular-nums flex items-baseline gap-1">
                    {currentProfile.stats?.currentStreak ?? 0}
                    <span className="text-xs font-normal text-muted-foreground">
                      {pluralWord(currentProfile.stats?.currentStreak ?? 0, "dia", "dias")}
                    </span>
                  </p>
                  <span
                    className="text-[11px] text-muted-foreground block truncate"
                    title={`Recorde: ${pluralize(currentProfile.stats?.longestStreak ?? 0, "dia", "dias")}`}
                  >
                    Recorde: {pluralize(currentProfile.stats?.longestStreak ?? 0, "dia", "dias")}
                  </span>
                </div>

                {/* Questões & Acerto */}
                <div className="rounded-lg border bg-muted/15 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Target className="h-3.5 w-3.5 text-emerald-500" />
                    <span className="text-[11px] font-semibold">Questões</span>
                  </div>
                  <p className="text-base sm:text-lg font-semibold text-foreground tabular-nums">
                    {formatCountPtBr(currentProfile.stats?.totalQuestions ?? 0)}
                  </p>
                  <span className="text-[11px] text-muted-foreground block">
                    {currentProfile.stats?.accuracyPercentage !== null &&
                    currentProfile.stats?.accuracyPercentage !== undefined
                      ? `${formatPercent(currentProfile.stats.accuracyPercentage)} de acerto`
                      : "—"}
                  </span>
                </div>

                {/* Foco Médio */}
                <div className="rounded-lg border bg-muted/15 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Zap className="h-3.5 w-3.5 text-purple-500" />
                    <span className="text-[11px] font-semibold">
                      Foco Médio
                    </span>
                  </div>
                  <p className="text-base sm:text-lg font-semibold text-foreground tabular-nums">
                    {currentProfile.stats?.averageFocusPercentage !== null &&
                    currentProfile.stats?.averageFocusPercentage !== undefined
                      ? formatPercent(currentProfile.stats.averageFocusPercentage)
                      : "—"}
                  </p>
                  <span className="text-[11px] text-muted-foreground block">nível de foco</span>
                </div>
              </div>

              {/* 2. Evolução Semanal */}
              {currentProfile.stats && (
                <div className="rounded-lg border bg-muted/10 p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                      <TrendingUp className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground">Ritmo de Estudos</p>
                      <p className="text-xs text-muted-foreground">
                        Esta semana:{" "}
                        <strong className="text-foreground">
                          {formatMinutes(currentProfile.stats.thisWeekMinutes)}
                        </strong>
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="type-label block">
                      Semana Anterior
                    </span>
                    <span className="text-xs font-semibold text-foreground tabular-nums">
                      {formatMinutes(currentProfile.stats.lastWeekMinutes)}
                    </span>
                  </div>
                </div>
              )}

              {/* 3. Top Disciplinas */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-[13px] font-semibold text-foreground flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-primary" /> Principais Disciplinas
                  </h4>
                  <span className="text-[11px] text-muted-foreground">
                    Top {currentProfile.topDisciplines.length}
                  </span>
                </div>

                {currentProfile.topDisciplines.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic py-2">
                    Nenhuma disciplina com histórico registrado.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {currentProfile.topDisciplines.map((d) => (
                      <div
                        key={d.disciplineId}
                        className="p-2.5 rounded-lg border bg-muted/10 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-foreground truncate" title={d.disciplineName}>
                            {d.disciplineName}
                          </p>
                          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-muted-foreground">
                            <span className="flex items-center gap-1"><Timer className="h-3 w-3" /> {d.formattedDuration}</span>
                            {d.totalQuestions > 0 && <span>• {pluralize(d.totalQuestions, "questão", "questões")}</span>}
                          </div>
                        </div>
                        {d.accuracyPercentage !== null ? (
                          <Badge
                            variant="outline"
                            className={`font-semibold text-[11px] shrink-0 ${getAccuracyBadgeClass(
                              d.accuracyPercentage,
                            )}`}
                          >
                            {formatPercent(d.accuracyPercentage)} de acerto
                          </Badge>
                        ) : (
                          <span className="text-[11px] text-muted-foreground font-semibold shrink-0">
                            —
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. Últimos Estudos (Máximo 5 registros) */}
              <div className="space-y-2 pt-1">
                <h4 className="text-[13px] font-semibold text-foreground flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5 text-primary" /> Sessões Recentes
                </h4>

                {currentProfile.recentActivities.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic py-2">
                    Nenhuma sessão recente registrada.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {currentProfile.recentActivities.map((act) => (
                      <div
                        key={act.id}
                        className="px-3 py-2 rounded-lg border bg-muted/5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0">
                            {act.relativeDateLabel}
                          </span>
                          <span className="font-semibold text-foreground truncate" title={act.disciplineName}>
                            {act.disciplineName}
                          </span>
                        </div>
                        <span className="text-muted-foreground font-semibold tabular-nums shrink-0">
                          {act.formattedDuration}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
