"use server"

import {
  type LibraryMaterialInput,
  type LibraryMaterialType,
  validateLibraryMaterialInput,
} from "@/domain/library/library-material"
import { createClient } from "@/infrastructure/supabase/server"

export interface LibraryMaterialItem {
  id: string
  title: string
  disciplineName: string
  type: LibraryMaterialType
  url: string
  dateAdded: string
}

export async function listLibraryMaterialsAction(): Promise<{
  success: boolean
  data?: LibraryMaterialItem[]
  error?: string
}> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const { data, error } = await supabase
      .from("library_materials")
      .select("id, title, discipline_name, type, url, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })

    if (error) {
      console.error("Erro ao listar materiais da biblioteca:", error)
      return { success: false, error: "Erro ao carregar biblioteca." }
    }

    const items: LibraryMaterialItem[] = (data ?? []).map(mapLibraryMaterialRow)

    return { success: true, data: items }
  } catch (err: unknown) {
    console.error("Erro em listLibraryMaterialsAction:", err)
    return { success: false, error: "Erro interno ao carregar biblioteca." }
  }
}

export async function createLibraryMaterialAction(
  input: LibraryMaterialInput,
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    // P2 item 15: mesma validação do cadastro e da edição, no servidor
    // (título obrigatório, tipo na allowlist, URL só http(s) — G1.1/G-28).
    const validation = validateLibraryMaterialInput(input)
    if (!validation.ok) {
      return { success: false, error: validation.error }
    }
    const material = validation.value

    // A2 frente 5: insert confirmado pela linha devolvida — sem linha,
    // nada foi gravado e a UI não pode comemorar sucesso.
    const { data: inserted, error } = await supabase
      .from("library_materials")
      .insert({
        user_id: user.id,
        title: material.title,
        discipline_name: material.disciplineName,
        type: material.type,
        url: material.url,
      })
      .select("id")

    if (error || !inserted || inserted.length === 0) {
      console.error("Erro ao adicionar material na biblioteca:", error)
      return { success: false, error: "Falha ao adicionar material." }
    }

    return { success: true }
  } catch (err: unknown) {
    console.error("Erro em createLibraryMaterialAction:", err)
    return { success: false, error: "Erro interno ao adicionar material." }
  }
}

/**
 * P2 item 15 — edição de material existente (antes só dava para adicionar
 * e remover). Mesma validação do cadastro; ownership por `user_id` no
 * próprio UPDATE e conferência das linhas afetadas: id inexistente ou de
 * outro usuário NÃO retorna sucesso (a UI só confirma após esta resposta
 * e atualiza a lista com o item devolvido, sem reload manual).
 */
export async function updateLibraryMaterialAction(
  id: string,
  input: LibraryMaterialInput,
): Promise<{
  success: boolean
  data?: LibraryMaterialItem
  error?: string
  warning?: string
  alreadyDeleted?: boolean
}> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const materialId = typeof id === "string" ? id.trim() : ""
    if (!materialId) {
      return { success: false, error: "Material não encontrado." }
    }

    const validation = validateLibraryMaterialInput(input)
    if (!validation.ok) {
      return { success: false, error: validation.error }
    }
    const material = validation.value

    const { data, error } = await supabase
      .from("library_materials")
      .update({
        title: material.title,
        discipline_name: material.disciplineName,
        type: material.type,
        url: material.url,
      })
      .eq("id", materialId)
      .eq("user_id", user.id)
      .select("id, title, discipline_name, type, url, created_at")

    if (error) {
      console.error("Erro ao editar material da biblioteca:", error)
      return { success: false, error: "Falha ao salvar alterações do material." }
    }

    const updatedRow = data?.[0]
    if (!updatedRow) {
      // A2 frente 5: já excluído (outra aba) não é erro repetível — a UI
      // fecha o modal, tira a linha obsoleta e avisa, sem prender o usuário
      // salvando de novo um material que não existe mais.
      return {
        success: false,
        alreadyDeleted: true,
        warning: "Esse material já não estava mais na biblioteca.",
        error: "Material não encontrado.",
      }
    }

    return { success: true, data: mapLibraryMaterialRow(updatedRow) }
  } catch (err: unknown) {
    console.error("Erro em updateLibraryMaterialAction:", err)
    return { success: false, error: "Erro interno ao editar material." }
  }
}

export async function deleteLibraryMaterialAction(
  id: string,
): Promise<{ success: boolean; error?: string; warning?: string; alreadyDeleted?: boolean }> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      return { success: false, error: "Usuário não autenticado." }
    }

    const materialId = typeof id === "string" ? id.trim() : ""
    if (!materialId) {
      return { success: false, error: "Material não encontrado." }
    }

    // P2 item 15: confere as linhas removidas — id inexistente/de outro
    // usuário não é sucesso (antes o delete sem match retornava success).
    const { data, error } = await supabase
      .from("library_materials")
      .delete()
      .eq("id", materialId)
      .eq("user_id", user.id)
      .select("id")

    if (error) {
      console.error("Erro ao excluir material da biblioteca:", error)
      return { success: false, error: "Falha ao excluir material." }
    }

    if (!data || data.length === 0) {
      // A2 frente 5: já excluído (outra aba/clique repetido) é aviso
      // honesto, não erro que faça repetir nem sucesso de exclusão nova:
      // `alreadyDeleted` + `warning` mandam a UI tirar a linha obsoleta e
      // avisar com toast.info, sem comemorar uma exclusão que não houve.
      return {
        success: true,
        alreadyDeleted: true,
        warning: "Esse material já não estava mais na biblioteca.",
      }
    }

    return { success: true }
  } catch (err: unknown) {
    console.error("Erro em deleteLibraryMaterialAction:", err)
    return { success: false, error: "Erro interno ao excluir material." }
  }
}

function mapLibraryMaterialRow(row: Record<string, unknown>): LibraryMaterialItem {
  return {
    id: row["id"] as string,
    title: row["title"] as string,
    disciplineName: (row["discipline_name"] as string | null) ?? "Geral",
    type: normalizeType(row["type"] as string),
    url: (row["url"] as string | null) ?? "",
    dateAdded: formatDate(row["created_at"] as string),
  }
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString("pt-BR")
}

function normalizeType(type: string): LibraryMaterialItem["type"] {
  if (type === "PDF" || type === "Resumo" || type === "Link" || type === "Vídeo") return type
  return "PDF"
}
