import { clearServerActionCache } from "@/lib/server-action-cache"

const PERSONAL_PREFIXES = ["mentor_user_avatar_", "mentor_user_reminders_", "mentor_edital_checked_topics_"]

/**
 * P1.4 — lista canônica das chaves pessoais de Planejamento (auditoria item 4).
 * Todas: preferência/configuração de UM usuário; nenhuma determina identidade
 * (identidade vem do servidor/auth). Limpeza obrigatória no logout para que o
 * próximo usuário do mesmo navegador nunca herde configuração alheia.
 * Inclui a chave legada `mentor_shift_anchor_date` (ainda lida como fallback
 * em study-plan-shared.ts) e `mentor_custom_shift_days` (overrides por data).
 */
export const PERSONAL_PLANNING_STORAGE_KEYS = [
  "mentor_user_work_scale",
  "mentor_user_first_shift_day",
  "mentor_user_shift_anchor_date",
  "mentor_shift_anchor_date",
  "mentor_user_study_days",
  "mentor_user_weekly_hours",
  "mentor_user_session_min_minutes",
  "mentor_user_session_max_minutes",
  "mentor_user_session_style",
  "mentor_user_custom_scale",
  "mentor_user_first_day_of_week",
  "mentor_custom_shift_days",
]

const PERSONAL_KEYS = [
  "mentor_user_avatar",
  // Fase 1 ranking seguro (frente C): chave legada genérica de avatar —
  // sem ela aqui, a foto de A sobrevivia ao logout no aparelho compartilhado.
  "avatar_url",
  "mentor_user_reminders",
  "mentor_sticky_note",
  "mentor_edital_requests",
  // G1.1 (G-29): chave legada NÃO escopada do checklist do edital — o prefixo
  // acima só cobre `..._targetId`; sem esta entrada exata, o progresso de A
  // sobrevivia ao logout e podia vazar para B.
  "mentor_edital_checked_topics",
  "mentor_active_study_session",
  "mentor:study_session_state",
  "mentor-study-floating-timer-position-v2",
  "mentor-floating-timer-enabled",
  "mentor_replan_info_cache",
  "mentor_closed_block_keys",
  "mentor_dashboard_layout",
  "mentor_quick_notes_list_cache",
  "mentor_quick_notes_active_id",
  ...PERSONAL_PLANNING_STORAGE_KEYS,
]

/**
 * Fase 1 ranking seguro (frente C) — chaves legadas de avatar no
 * localStorage. A foto exibida vem só do servidor na sessão atual; o cache
 * antigo (genérico ou escopado por usuário) nunca é lido para exibição e é
 * apagado ao carregar header/modal e no logout, para a foto de uma conta
 * anterior não ressuscitar em aparelho compartilhado nem após trocar para
 * avatarType='iniciais' (o servidor já esvazia avatar_url nesse caso).
 */
export const LEGACY_AVATAR_STORAGE_KEYS = ["mentor_user_avatar", "avatar_url"]

export function clearLegacyAvatarStorage() {
  if (typeof window === "undefined") return
  try {
    for (const key of Object.keys(localStorage)) {
      if (LEGACY_AVATAR_STORAGE_KEYS.includes(key) || key.startsWith("mentor_user_avatar_")) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    /* localStorage indisponível (modo privado/cota cheia): nada a limpar */
  }
}

/**
 * Fase 1 ranking seguro (frente C) — leitura segura de
 * preferences.publicProfile, igual à do servidor: ausência é público
 * (padrão atual); presente, só é público se for o booleano true. Valores
 * legados como "false", "sim" ou 0 são privados — nunca truthy por cast.
 */
export function readPublicProfilePreference(
  preferences: Record<string, unknown> | null | undefined,
): boolean {
  const value = preferences?.["publicProfile"]
  return value === undefined ? true : value === true
}

export function clearUserLocalData() {
  if (typeof window === "undefined") return
  const keys = Object.keys(localStorage)
  keys.forEach((key) => {
    const matchesPrefix = PERSONAL_PREFIXES.some((prefix) => key.startsWith(prefix))
    if (matchesPrefix || PERSONAL_KEYS.includes(key)) {
      localStorage.removeItem(key)
    }
  })
  // G1.1 (G-30): troca de identidade invalida o cache de Server Actions —
  // sem isso, o próximo usuário do mesmo contexto JS herdaria dados do
  // anterior até o TTL expirar.
  clearServerActionCache()
}