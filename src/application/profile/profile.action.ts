"use server"

import { revalidatePath } from "next/cache"
import { isBrazilUf, normalizeBrazilUfInput } from "@/domain/profile/brazil-uf"
import { createClient } from "@/infrastructure/supabase/server"
import { extensionForAvatarMime, validateAvatarUpload } from "./avatar-validation"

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

export async function getProfileAction(): Promise<{ success: boolean; data?: ProfileData; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .maybeSingle()

    if (error) {
      console.error("Erro ao buscar profile:", error)
      return { success: false, error: "Erro ao carregar perfil." }
    }

    return {
      success: true,
      data: {
        id: user.id,
        name: data?.["name"] ?? null,
        full_name: data?.["full_name"] ?? null,
        email: user.email ?? null,
        avatar_url: data?.["avatar_url"] ?? null,
        nickname: data?.["nickname"] ?? null,
        birthday: data?.["birthday"] ?? null,
        gender: data?.["gender"] ?? null,
        city: data?.["city"] ?? null,
        uf: data?.["uf"] ?? null,
        preferences: (data?.["preferences"] as Record<string, unknown>) ?? null,
        weekly_study_hours: data?.["weekly_study_hours"] ?? null,
        weekly_questions_goal: data?.["weekly_questions_goal"] ?? null,
        weekly_revisions_goal: data?.["weekly_revisions_goal"] ?? null,
        weekly_study_days_goal: data?.["weekly_study_days_goal"] ?? null,
        week_start_day: data?.["week_start_day"] ?? null,
        work_regime: data?.["work_regime"] ?? null,
        experience_level: data?.["experience_level"] ?? null,
        onboarding_completed: data?.["onboarding_completed"] ?? null,
        created_at: data?.["created_at"] ?? null,
      }
    }
  } catch (err: unknown) {
    console.error("Erro em getProfileAction:", err)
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

    if (!dataUrl) {
      return { success: true }
    }

    // Se já for uma URL pública HTTP, retorna ela diretamente
    if (dataUrl.startsWith("http://") || dataUrl.startsWith("https://")) {
      return { success: true, url: dataUrl }
    }

    // Se for data: URL, tenta fazer upload para o bucket avatars do Supabase Storage
    if (dataUrl.startsWith("data:")) {
      const parts = dataUrl.split(",")
      if (parts.length === 2) {
        const meta = parts[0] ?? ""
        const base64Data = parts[1] ?? ""
        const mimeMatch = meta.match(/data:(.*?);/)
        const declaredMime = mimeMatch?.[1] || ""

        const buffer = Buffer.from(base64Data, "base64")

        // Fase G2.6.1 (segurança): nunca confia isoladamente no MIME declarado
        // pelo cliente — exige allowlist (JPEG/PNG/WebP) E que os magic bytes
        // do conteúdo real correspondam a esse tipo. Mantém o bucket/path
        // existentes (avatars/${user.id}/avatar.<ext>); só a validação do
        // tipo de arquivo é nova.
        const validation = validateAvatarUpload(declaredMime, buffer)
        if (!validation.ok || !validation.mime) {
          return { success: false, error: validation.error ?? "Tipo de imagem não permitido." }
        }
        const mime = validation.mime
        const ext = extensionForAvatarMime(mime)
        const filePath = `${user.id}/avatar.${ext}`

        const { error: uploadError } = await supabase.storage
          .from("avatars")
          .upload(filePath, buffer, {
            contentType: mime,
            upsert: true,
          })

        if (!uploadError) {
          const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(filePath)
          if (urlData?.publicUrl) {
            const cacheBustedUrl = `${urlData.publicUrl}?t=${Date.now()}`
            return { success: true, url: cacheBustedUrl }
          }
        } else {
          console.warn("Storage avatars upload fallback para profiles:", uploadError)
        }
      }

      // Fallback: salva a string comprimida na tabela profiles (seguro e não vai para cookies)
      return { success: true, url: dataUrl }
    }

    return { success: true, url: dataUrl }
  } catch (err: unknown) {
    console.error("Erro em uploadAvatarAction:", err)
    return { success: true, url: dataUrl }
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

    const updateData: Record<string, unknown> = {}
    const allowedKeys: (keyof UpdateProfileInput)[] = [
      "name",
      "full_name",
      "avatar_url",
      "nickname",
      "birthday",
      "gender",
      "city",
      "uf",
      "preferences",
      "week_start_day",
    ]

    for (const key of allowedKeys) {
      if (input[key] !== undefined) {
        updateData[key] = input[key] === null ? null : input[key]
      }
    }

    // P2 item 14: UF validada no servidor contra as 27 UFs (antes qualquer
    // string era gravada). ""/null limpa o campo; sigla válida é
    // normalizada ("mg" -> "MG"). Validado ANTES de qualquer efeito
    // colateral (troca de e-mail) para não salvar pela metade.
    if (input["uf"] !== undefined) {
      const normalizedUf = normalizeBrazilUfInput(input["uf"])
      if (normalizedUf === "") {
        updateData["uf"] = null
      } else if (isBrazilUf(normalizedUf)) {
        updateData["uf"] = normalizedUf
      } else {
        return { success: false, error: "UF inválida. Selecione um estado válido." }
      }
    }

    // Sincroniza week_start_day se firstDayOfWeek estiver nas preferências
    if (input.preferences && input.preferences["firstDayOfWeek"] !== undefined) {
      updateData["week_start_day"] =
        input.preferences["firstDayOfWeek"] === "Segunda-feira" ? 1 : 0
    }

    let emailPending = false
    if (input["email"] !== undefined) {
      const newEmail = input["email"]?.trim() || null
      if (newEmail && newEmail !== user.email) {
        const { error: emailError } = await supabase.auth.updateUser({ email: newEmail })
        if (emailError) {
          console.error("Erro ao alterar e-mail:", emailError)
          return { success: false, error: "Não foi possível alterar o e-mail. Verifique se ele já não está em uso." }
        }
        updateData["email"] = newEmail
        emailPending = true
      }
    }

    if (updateData["preferences"] && typeof updateData["preferences"] === "object") {
      const { data: currentProfile } = await supabase
        .from("profiles")
        .select("preferences")
        .eq("id", user.id)
        .maybeSingle()
      const existingPrefs = (currentProfile?.preferences as Record<string, unknown>) || {}
      updateData["preferences"] = {
        ...existingPrefs,
        ...(updateData["preferences"] as Record<string, unknown>),
      }
    }

    if (Object.keys(updateData).length > 0) {
      // P2 item 14: confere as linhas afetadas. Antes, se a linha do perfil
      // ainda não existisse, o UPDATE sem match retornava sucesso e nada
      // persistia (preferências/notificações sumiam no reload). Sem linha,
      // cria o perfil do próprio usuário; falha em qualquer caminho é erro
      // de verdade para a UI, nunca "salvo" falso.
      const { data: updatedRows, error } = await supabase
        .from("profiles")
        .update(updateData)
        .eq("id", user.id)
        .select("id")

      if (error) {
        console.error("Erro ao atualizar profile:", error)
        return { success: false, error: "Falha ao salvar perfil." }
      }

      if (!updatedRows || updatedRows.length === 0) {
        const { error: insertError } = await supabase
          .from("profiles")
          .insert({ id: user.id, ...updateData })

        if (insertError) {
          console.error("Erro ao criar profile ao salvar:", insertError)
          return { success: false, error: "Falha ao salvar perfil." }
        }
      }

      // Sincroniza full_name nos metadados do auth para consistência entre sessões
      // NÃO sincroniza avatar_url aqui — se for base64, infla o JWT e causa HTTP 431
      const metaToUpdate: Record<string, unknown> = {}
      if (updateData["full_name"] !== undefined) metaToUpdate["full_name"] = updateData["full_name"]
      if (Object.keys(metaToUpdate).length > 0) {
        await supabase.auth.updateUser({ data: metaToUpdate }).catch((err) => {
          console.warn("Aviso ao atualizar metadados de autenticação:", err)
        })
      }
    }

    revalidatePath("/", "layout")
    return { success: true, emailPending }
  } catch (err: unknown) {
    console.error("Erro em updateProfileAction:", err)
    return { success: false, error: "Erro interno ao salvar perfil." }
  }
}
