"use server"

import { revalidatePath } from "next/cache"

import {
  EMAIL_CHANGE_RATE_LIMIT,
  sharedEmailRateLimiter,
} from "@/infrastructure/email/email-rate-limit"
import { env } from "@/config/env"
import { createClient } from "@/infrastructure/supabase/server"

import { extensionForAvatarMime, parseAvatarDataUrl, validateAvatarUpload } from "./avatar-validation"
import { sanitizeProfileUpdate, validateAvatarUrl } from "./profile-validation"

export interface ProfileData {
  id: string
  name: string | null
  full_name: string | null
  email: string | null
  avatar_url: string | null
  nickname: string | null
  birthday: string | null
  gender: string | null
  city: string | null
  uf: string | null
  preferences: Record<string, unknown> | null
  weekly_study_hours: number | null
  weekly_questions_goal: number | null
  weekly_revisions_goal: number | null
  weekly_study_days_goal: number | null
  week_start_day: number | null
  work_regime: string | null
  experience_level: string | null
  onboarding_completed: boolean | null
  created_at: string | null
}

/** Log sem PII/segredo: só o código do erro, nunca o objeto inteiro. */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "string" || typeof code === "number" ? String(code) : "sem-codigo"
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

const PROFILE_COLUMNS =
  "name, full_name, avatar_url, nickname, birthday, gender, city, uf, preferences, " +
  "weekly_study_hours, weekly_questions_goal, weekly_revisions_goal, weekly_study_days_goal, " +
  "week_start_day, work_regime, experience_level, onboarding_completed, created_at"

export async function getProfileAction(): Promise<{ success: boolean; data?: ProfileData; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const { data, error } = await supabase
      .from("profiles")
      .select(PROFILE_COLUMNS)
      .eq("id", user.id)
      .maybeSingle()

    if (error) {
      console.error(`[Profile] falha ao buscar perfil (codigo: ${errorCode(error)})`)
      return { success: false, error: "Erro ao carregar perfil." }
    }

    const row = (data ?? {}) as Record<string, unknown>
    const preferences = row["preferences"]
    return {
      success: true,
      data: {
        id: user.id,
        name: stringOrNull(row["name"]),
        full_name: stringOrNull(row["full_name"]),
        // E-mail vigente é sempre o do provedor de autenticação (confirmado),
        // nunca uma cópia em profiles que possa estar pendente/desatualizada.
        email: user.email ?? null,
        avatar_url: stringOrNull(row["avatar_url"]),
        nickname: stringOrNull(row["nickname"]),
        birthday: stringOrNull(row["birthday"]),
        gender: stringOrNull(row["gender"]),
        city: stringOrNull(row["city"]),
        uf: stringOrNull(row["uf"]),
        preferences:
          typeof preferences === "object" && preferences !== null && !Array.isArray(preferences)
            ? (preferences as Record<string, unknown>)
            : null,
        weekly_study_hours: numberOrNull(row["weekly_study_hours"]),
        weekly_questions_goal: numberOrNull(row["weekly_questions_goal"]),
        weekly_revisions_goal: numberOrNull(row["weekly_revisions_goal"]),
        weekly_study_days_goal: numberOrNull(row["weekly_study_days_goal"]),
        week_start_day: numberOrNull(row["week_start_day"]),
        work_regime: stringOrNull(row["work_regime"]),
        experience_level: stringOrNull(row["experience_level"]),
        onboarding_completed:
          typeof row["onboarding_completed"] === "boolean" ? row["onboarding_completed"] : null,
        created_at: stringOrNull(row["created_at"]),
      },
    }
  } catch {
    console.error("[Profile] erro interno ao carregar perfil")
    return { success: false, error: "Erro interno ao carregar perfil." }
  }
}

export interface UpdateProfileInput {
  name?: string | null
  full_name?: string | null
  avatar_url?: string | null
  nickname?: string | null
  birthday?: string | null
  gender?: string | null
  city?: string | null
  uf?: string | null
  preferences?: Record<string, unknown> | null
  week_start_day?: number | null
  email?: string | null
}

export async function uploadAvatarAction(
  dataUrl: string
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    if (typeof dataUrl !== "string" || dataUrl.length === 0) {
      return { success: false, error: "Nenhuma imagem de perfil foi enviada." }
    }

    // URL já existente só é aceita se for de origem conhecida (bucket
    // avatars do próprio usuário ou avatar do Google). URL arbitrária
    // http/https NÃO é mais devolvida como sucesso (A3).
    if (!dataUrl.startsWith("data:")) {
      const existing = validateAvatarUrl(dataUrl, {
        userId: user.id,
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      })
      if (!existing.ok) {
        return { success: false, error: existing.error }
      }
      if (!existing.value) {
        return { success: false, error: "Foto de perfil inválida." }
      }
      return { success: true, url: existing.value }
    }

    // Data URL: parse estrito (teto de tamanho antes de decodificar,
    // base64 canônico) + validação de magic bytes/tamanho/dimensões.
    // Qualquer falha é erro — nunca devolve a string crua como "sucesso".
    const parsed = parseAvatarDataUrl(dataUrl)
    if (!parsed.ok || !parsed.mime || !parsed.buffer) {
      return { success: false, error: parsed.error ?? "Foto de perfil inválida." }
    }
    const validation = validateAvatarUpload(parsed.mime, parsed.buffer)
    if (!validation.ok || !validation.mime) {
      return { success: false, error: validation.error ?? "Tipo de imagem não permitido." }
    }
    const mime = validation.mime
    const ext = extensionForAvatarMime(mime)
    const filePath = `${user.id}/avatar.${ext}`

    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(filePath, parsed.buffer, {
        contentType: mime,
        upsert: true,
      })

    if (!uploadError) {
      const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(filePath)
      if (urlData?.publicUrl) {
        return { success: true, url: `${urlData.publicUrl}?t=${Date.now()}` }
      }
    } else {
      console.warn(`[Profile] upload de avatar falhou (codigo: ${errorCode(uploadError)})`)
    }

    // Fallback (bucket indisponível): a data URL já validada acima
    // (tipo real, <=512 KB, <=1024x1024) pode ir para profiles.
    return { success: true, url: dataUrl }
  } catch {
    console.error("[Profile] erro interno no upload de avatar")
    return { success: false, error: "Erro ao enviar a foto de perfil." }
  }
}

export async function updateProfileAction(
  input: UpdateProfileInput
): Promise<{ success: boolean; error?: string; emailPending?: boolean }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    // A3: valida/sanitiza o payload inteiro (allowlist, tipos, tetos,
    // avatar, UF nas 27, formato de e-mail) ANTES de qualquer efeito
    // colateral. Campo fora da allowlist é descartado; o e-mail novo
    // sai separado e nunca entra no UPDATE de profiles.
    const sanitized = sanitizeProfileUpdate(input, {
      userId: user.id,
      currentEmail: user.email,
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    })
    if (!sanitized.ok) {
      return { success: false, error: sanitized.error }
    }
    const { updateData, emailChange } = sanitized.value

    // Troca de e-mail dispara e-mail de confirmação no provedor: limita
    // tentativas por usuário para não virar spam para terceiros.
    if (emailChange) {
      const allowed = sharedEmailRateLimiter.tryConsume(
        `email-change:${user.id}`,
        EMAIL_CHANGE_RATE_LIMIT,
      )
      if (!allowed) {
        return {
          success: false,
          error: "Muitas tentativas de troca de e-mail. Aguarde alguns minutos e tente de novo.",
        }
      }
    }

    if (updateData["preferences"] && typeof updateData["preferences"] === "object") {
      const { data: currentProfile } = await supabase
        .from("profiles")
        .select("preferences")
        .eq("id", user.id)
        .maybeSingle()
      const rawExistingPrefs = currentProfile?.preferences as unknown
      const existingPrefs =
        typeof rawExistingPrefs === "object" && rawExistingPrefs !== null && !Array.isArray(rawExistingPrefs)
          ? (rawExistingPrefs as Record<string, unknown>)
          : {}
      updateData["preferences"] = {
        ...existingPrefs,
        ...(updateData["preferences"] as Record<string, unknown>),
      }
    }

    if (Object.keys(updateData).length > 0) {
      // P2 item 14: confere as linhas afetadas. Sem linha do perfil, cria
      // o perfil do próprio usuário; falha é erro de verdade para a UI.
      const { data: updatedRows, error } = await supabase
        .from("profiles")
        .update(updateData)
        .eq("id", user.id)
        .select("id")

      if (error) {
        console.error(`[Profile] falha ao atualizar perfil (codigo: ${errorCode(error)})`)
        return { success: false, error: "Falha ao salvar perfil." }
      }

      if (!updatedRows || updatedRows.length === 0) {
        const { error: insertError } = await supabase
          .from("profiles")
          .insert({ id: user.id, ...updateData })

        if (insertError) {
          console.error(`[Profile] falha ao criar perfil (codigo: ${errorCode(insertError)})`)
          return { success: false, error: "Falha ao salvar perfil." }
        }
      }

      // Sincroniza full_name nos metadados do auth. NÃO sincroniza
      // avatar_url (base64 inflaria o JWT) nem e-mail (só via confirmação).
      if (updateData["full_name"] !== undefined) {
        await supabase.auth
          .updateUser({ data: { full_name: updateData["full_name"] } })
          .catch(() => {
            console.warn("[Profile] aviso ao atualizar metadados de autenticação")
          })
      }
    }

    // Troca de e-mail por último: só o provedor grava, e só depois que o
    // usuário confirmar pelo link. profiles.email NÃO é tocado aqui — o
    // endereço novo não vira "vigente" em nenhuma leitura antes disso.
    let emailPending = false
    if (emailChange) {
      const { error: emailError } = await supabase.auth.updateUser({ email: emailChange })
      if (emailError) {
        console.error(`[Profile] falha ao pedir troca de e-mail (codigo: ${errorCode(emailError)})`)
        return {
          success: false,
          error:
            "Perfil salvo, mas não foi possível pedir a troca de e-mail. Verifique se ele já não está em uso.",
        }
      }
      emailPending = true
    }

    revalidatePath("/", "layout")
    return { success: true, emailPending }
  } catch {
    console.error("[Profile] erro interno ao salvar perfil")
    return { success: false, error: "Erro interno ao salvar perfil." }
  }
}
