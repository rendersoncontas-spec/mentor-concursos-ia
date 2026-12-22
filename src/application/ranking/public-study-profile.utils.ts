import { getDayInSaoPaulo, daysAgoKeyInSaoPaulo } from "@/lib/sao-paulo"
import { initialsForName } from "@/lib/initials"
import { formatRankingDisplayName } from "@/features/ranking/lib/ranking-display"
import { validateAvatarUrl } from "@/application/profile/profile-validation"

/**
 * Cast seguro de campo numérico vindo de metadata JSON (A0 item 4):
 * questions_answered/questions_correct podem estar gravados como
 * "abc", null, objeto, NaN ou negativo. Número finito >= 0 e string
 * numérica simples passam pelo valor; qualquer outra coisa vira 0
 * (ignorado), sem propagar NaN para totais, ordenação ou exibição.
 * Mesma semântica de safeRankingNumber do ranking-engine.
 */
export function safeMetadataNumber(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : 0
  }
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) return 0
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  }
  return 0
}

export function formatMinutesToHours(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0min"
  if (minutes < 60) return `${minutes}min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h}h` : `${h}h ${m}min`
}

/**
 * Iniciais do servidor pela fonte única (src/lib/initials.ts, frente B):
 * primeira + última palavra ("Maria da Silva" -> "MS"), nome único com
 * 2 letras, vazio -> "ES". Antes o servidor usava primeira + segunda
 * palavra e divergia da tela. O sufixo "(Você)" é rótulo do ranking,
 * não parte do nome, e sai antes de calcular.
 */
export function computeInitials(name: string): string {
  const clean = (name ?? "").replace(/\s*\(você\)\s*$/i, "").trim()
  return initialsForName(clean)
}

/**
 * Fase 1 (ranking seguro) — leitura segura de `publicProfile`.
 *
 * Causa: legado gravou valores não booleanos ("sim", "false", 0,
 * objeto). O cast SQL `(preferences->>'publicProfile')::boolean`
 * quebrava com "sim" e o TS (`!== false`) contava "false" (string)
 * como público — privacidade decidida por acidente de tipo.
 *
 * Regra única (espelhada na migração
 * 20261222_fase1_ranking_public_profile_seguro.sql):
 * - chave ausente (ou preferences ausente/não-objeto) = público,
 *   que é o padrão atual de quem nunca mexeu na configuração;
 * - chave presente só é público se for o booleano `true` explícito;
 * - qualquer outro valor presente ("sim", "false", 0, null, objeto)
 *   = privado (fail-closed: na dúvida, não expõe).
 */
export function isPublicProfileEnabled(preferences: unknown): boolean {
  if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
    return true
  }
  if (!Object.prototype.hasOwnProperty.call(preferences, "publicProfile")) {
    return true
  }
  return (preferences as Record<string, unknown>)["publicProfile"] === true
}

/**
 * Foto pública só passa pela validação da A3 (validateAvatarUrl) com o
 * id do DONO da foto — nunca o do espectador. URL inválida/legada fora
 * da regra vira null (iniciais), sem afrouxar nada.
 */
export function safePublicAvatarUrl(
  ownerId: string,
  value: unknown,
  supabaseUrl?: string | null | undefined,
): string | null {
  if (!ownerId || typeof value !== "string" || !value) return null
  const result = validateAvatarUrl(value, { userId: ownerId, supabaseUrl })
  return result.ok && result.value ? result.value : null
}

export interface PublicProfileIdentity {
  name: string
  avatarUrl: string | null
  initials: string
}

/**
 * Identidade exibível do perfil público, fonte única do fallback e do
 * sanitize do payload da RPC:
 * - privado de terceiro: nome genérico "Estudante", avatar null,
 *   iniciais "ES" — nome/foto reais nunca saem do servidor;
 * - público ou o próprio dono: nome padronizado por
 *   formatRankingDisplayName (features/ranking/lib/ranking-display.ts,
 *   a mesma regra da tela), foto validada com o id do dono (respeitando
 *   avatarType='iniciais') e iniciais recomputadas por initialsForName
 *   do nome exibido, ignorando iniciais vindas da RPC.
 */
export function resolvePublicProfileIdentity(input: {
  ownerId: string
  rawName: unknown
  rawAvatarUrl: unknown
  avatarType?: unknown
  isPrivate: boolean
  supabaseUrl?: string | null | undefined
}): PublicProfileIdentity {
  if (input.isPrivate) {
    return { name: "Estudante", avatarUrl: null, initials: "ES" }
  }
  const name = formatRankingDisplayName(
    typeof input.rawName === "string" ? input.rawName : null,
  )
  const avatarUrl =
    input.avatarType === "iniciais"
      ? null
      : safePublicAvatarUrl(input.ownerId, input.rawAvatarUrl, input.supabaseUrl)
  return { name, avatarUrl, initials: initialsForName(name) }
}

export function computeBgColor(id: string): string {
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i)
    hash |= 0
  }
  const idx = Math.abs(hash) % 6
  const colors = [
    "bg-blue-600",
    "bg-emerald-600",
    "bg-purple-600",
    "bg-amber-600",
    "bg-rose-600",
    "bg-indigo-600",
  ]
  return colors[idx] || "bg-blue-600"
}

// Fase 5 da auditoria (timezone): getRelativeDateLabel e computeStreaksFromDates
// abaixo comparavam dia/mês/ano com accessors de Date no fuso LOCAL DO
// RUNTIME (UTC em produção), não no fuso de negócio (America/Sao_Paulo) —
// o mesmo desvio de ~3h na virada do dia já corrigido em
// study-analytics/evolution.ts, heatmap.ts, dashboard.service.ts,
// aggregations.ts (streak) e utils/study-streak.ts (achievements). Como
// este é o perfil PÚBLICO de estudo (visível a outros usuários no ranking),
// o rótulo "Hoje"/"Ontem" e o streak exibidos podiam ficar incorretos por
// até ~3h por dia. Corrigido para usar os mesmos helpers de fuso de São
// Paulo já usados no resto do projeto. Os parâmetros `todayKey` são
// opcionais (chave "YYYY-MM-DD" já resolvida em SP) e permitem testar de
// forma determinística sem depender do relógio real do sistema.
export function getRelativeDateLabel(
  dateString: string,
  todayKey: string = daysAgoKeyInSaoPaulo(0),
): string {
  try {
    const dayKey = getDayInSaoPaulo(dateString)
    if (!dayKey) return "Recente"

    if (dayKey === todayKey) return "Hoje"

    const yesterdayKey = daysAgoKeyInSaoPaulo(1, todayKey)
    if (dayKey === yesterdayKey) return "Ontem"

    const [, m, d] = dayKey.split("-")
    return `${d}/${m}`
  } catch {
    return "Recente"
  }
}

export function computeStreaksFromDates(
  dateStrings: string[],
  todayKey: string = daysAgoKeyInSaoPaulo(0),
): {
  currentStreak: number
  longestStreak: number
} {
  if (dateStrings.length === 0) return { currentStreak: 0, longestStreak: 0 }

  // Extrai dias únicos (chave "YYYY-MM-DD" no fuso de São Paulo) em ordem
  // decrescente (mais recente primeiro). A1: dia futuro não conta — antes
  // uma sessão de amanhã virava o dia mais recente, a sequência atual não
  // reconhecia hoje/ontem e caía para 0 (ranking 0 × Dashboard 2), além
  // de inflar o recorde. Mesma definição das outras telas: sequência de
  // dias estudados consecutivos terminando hoje ou ontem (SP).
  const uniqueDays = Array.from(
    new Set(
      dateStrings
        .map((ds) => getDayInSaoPaulo(ds))
        .filter((key) => key.length > 0 && key <= todayKey),
    ),
  )
    .sort()
    .reverse()

  if (uniqueDays.length === 0) return { currentStreak: 0, longestStreak: 0 }

  const todayStr = todayKey
  const yesterdayStr = daysAgoKeyInSaoPaulo(1, todayStr)

  // Calcula Sequência Atual
  let currentStreak = 0
  const firstDay = uniqueDays[0]
  if (firstDay === todayStr || firstDay === yesterdayStr) {
    let expectedKey = firstDay
    for (const dayStr of uniqueDays) {
      if (dayStr === expectedKey) {
        currentStreak++
        expectedKey = daysAgoKeyInSaoPaulo(1, expectedKey)
      } else if (dayStr < expectedKey) {
        // Já passamos do dia esperado sem encontrar correspondência: lacuna.
        break
      }
    }
  }

  // Calcula Maior Sequência (a direção da varredura não importa para o
  // comprimento máximo de uma sequência de dias consecutivos).
  let longestStreak = 0
  let tempStreak = 0
  let prevKey: string | null = null

  for (const dayStr of uniqueDays) {
    if (!prevKey) {
      tempStreak = 1
    } else {
      const expectedPrev = daysAgoKeyInSaoPaulo(1, prevKey)
      if (dayStr === expectedPrev) {
        tempStreak++
      } else {
        tempStreak = 1
      }
    }
    prevKey = dayStr
    if (tempStreak > longestStreak) {
      longestStreak = tempStreak
    }
  }

  return {
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
  }
}

// ── Sanitize do payload da RPC get_public_study_profile ──────────────────
// A RPC devolve JSONB sem validação de foto/nome/iniciais e, nas versões
// anteriores à migração da Fase 1, o perfil privado de terceiro ainda
// trazia nome e foto reais. O servidor nunca repassa esse payload cru:
// identidade passa por resolvePublicProfileIdentity, isSelf é calculado
// aqui (não confiado ao payload) e privado sem confirmação explícita de
// público é tratado como privado (fail-closed). Os tipos abaixo espelham
// PublicStudyProfile de public-study-profile.action.ts (estruturalmente
// compatíveis; a action é "use server" e não pode exportar função pura).

export interface SanitizedPublicStudyProfileStats {
  totalMinutes: number
  formattedHours: string
  currentStreak: number
  longestStreak: number
  totalQuestions: number
  correctQuestions: number
  wrongQuestions: number
  accuracyPercentage: number | null
  averageFocusPercentage: number | null
  thisWeekMinutes: number
  lastWeekMinutes: number
}

export interface SanitizedPublicStudyDiscipline {
  disciplineId: string
  disciplineName: string
  studiedMinutes: number
  formattedDuration: string
  totalQuestions: number
  correctQuestions: number
  accuracyPercentage: number | null
}

export interface SanitizedPublicStudyRecentActivity {
  id: string
  disciplineName: string
  studiedMinutes: number
  formattedDuration: string
  relativeDateLabel: string
  dateIso: string
}

export interface SanitizedPublicStudyProfile {
  id: string
  name: string
  avatarUrl: string | null
  initials: string
  bgColor: string
  targetContest: string | null
  isPrivate: boolean
  isSelf: boolean
  stats: SanitizedPublicStudyProfileStats | null
  topDisciplines: SanitizedPublicStudyDiscipline[]
  recentActivities: SanitizedPublicStudyRecentActivity[]
}

const ALLOWED_BG_COLORS = new Set([
  "bg-blue-600",
  "bg-emerald-600",
  "bg-purple-600",
  "bg-amber-600",
  "bg-rose-600",
  "bg-indigo-600",
])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function safePercentOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? Math.round(value)
    : null
}

function safeShortString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : fallback
}

function sanitizeStats(value: unknown): SanitizedPublicStudyProfileStats | null {
  if (!isPlainRecord(value)) return null
  const totalMinutes = Math.round(safeMetadataNumber(value["totalMinutes"]))
  const totalQuestions = Math.round(safeMetadataNumber(value["totalQuestions"]))
  const correctQuestions = Math.min(
    Math.round(safeMetadataNumber(value["correctQuestions"])),
    totalQuestions,
  )
  return {
    totalMinutes,
    formattedHours: safeShortString(value["formattedHours"], formatMinutesToHours(totalMinutes)),
    currentStreak: Math.round(safeMetadataNumber(value["currentStreak"])),
    longestStreak: Math.round(safeMetadataNumber(value["longestStreak"])),
    totalQuestions,
    correctQuestions,
    wrongQuestions: Math.max(0, totalQuestions - correctQuestions),
    accuracyPercentage: safePercentOrNull(value["accuracyPercentage"]),
    averageFocusPercentage: safePercentOrNull(value["averageFocusPercentage"]),
    thisWeekMinutes: Math.round(safeMetadataNumber(value["thisWeekMinutes"])),
    lastWeekMinutes: Math.round(safeMetadataNumber(value["lastWeekMinutes"])),
  }
}

function sanitizeDisciplines(value: unknown): SanitizedPublicStudyDiscipline[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(isPlainRecord)
    .slice(0, 5)
    .map((row) => {
      const studiedMinutes = Math.round(safeMetadataNumber(row["studiedMinutes"]))
      const totalQuestions = Math.round(safeMetadataNumber(row["totalQuestions"]))
      return {
        disciplineId: safeShortString(row["disciplineId"], "geral"),
        disciplineName: safeShortString(row["disciplineName"], "Estudos Gerais"),
        studiedMinutes,
        formattedDuration: safeShortString(
          row["formattedDuration"],
          formatMinutesToHours(studiedMinutes),
        ),
        totalQuestions,
        correctQuestions: Math.min(
          Math.round(safeMetadataNumber(row["correctQuestions"])),
          totalQuestions,
        ),
        accuracyPercentage: safePercentOrNull(row["accuracyPercentage"]),
      }
    })
}

function sanitizeRecentActivities(value: unknown): SanitizedPublicStudyRecentActivity[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(isPlainRecord)
    .slice(0, 5)
    .map((row) => {
      const studiedMinutes = Math.round(safeMetadataNumber(row["studiedMinutes"]))
      return {
        id: safeShortString(row["id"], ""),
        disciplineName: safeShortString(row["disciplineName"], "Estudos Gerais"),
        studiedMinutes,
        formattedDuration: safeShortString(
          row["formattedDuration"],
          formatMinutesToHours(studiedMinutes),
        ),
        relativeDateLabel: safeShortString(row["relativeDateLabel"], "Recente"),
        dateIso: safeShortString(row["dateIso"], ""),
      }
    })
}

/**
 * Valida e sanitiza o payload da RPC antes de ele chegar ao cliente.
 * Devolve null quando o payload não é do usuário pedido (a action cai
 * para o fallback estruturado). Privado de terceiro sai genérico, sem
 * nome/foto/estatísticas; o dono sempre vê o próprio perfil.
 */
export function sanitizePublicStudyProfilePayload(
  payload: unknown,
  input: {
    targetUserId: string
    currentUserId: string | null
    supabaseUrl?: string | null | undefined
  },
): SanitizedPublicStudyProfile | null {
  if (!isPlainRecord(payload)) return null
  if (payload["id"] !== input.targetUserId) return null

  const isSelf = input.currentUserId !== null && input.currentUserId === input.targetUserId
  // Fail-closed: só é público com isPrivate === false explícito da RPC
  // (a RPC da A1/Fase 1 sempre devolve o booleano). O dono nunca é
  // tratado como privado para si mesmo.
  const isPrivate = !isSelf && payload["isPrivate"] !== false

  const identity = resolvePublicProfileIdentity({
    ownerId: input.targetUserId,
    rawName: payload["name"],
    rawAvatarUrl: payload["avatarUrl"],
    isPrivate,
    supabaseUrl: input.supabaseUrl,
  })

  const rawBgColor = payload["bgColor"]
  return {
    id: input.targetUserId,
    name: identity.name,
    avatarUrl: identity.avatarUrl,
    initials: identity.initials,
    bgColor:
      typeof rawBgColor === "string" && ALLOWED_BG_COLORS.has(rawBgColor)
        ? rawBgColor
        : computeBgColor(input.targetUserId),
    targetContest: isPrivate
      ? "Concurseiro"
      : safeShortString(payload["targetContest"], "Concurseiro"),
    isPrivate,
    isSelf,
    stats: isPrivate ? null : sanitizeStats(payload["stats"]),
    topDisciplines: isPrivate ? [] : sanitizeDisciplines(payload["topDisciplines"]),
    recentActivities: isPrivate ? [] : sanitizeRecentActivities(payload["recentActivities"]),
  }
}
