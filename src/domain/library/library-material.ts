/**
 * P2 item 15 — validação compartilhada do material da Biblioteca.
 *
 * Cadastro e edição usam EXATAMENTE a mesma regra (antes só o cadastro
 * existia, com a validação embutida na Server Action). A decisão que vale
 * é a do servidor: a UI pode checar antes por UX, mas create/update
 * passam por aqui.
 */

import { classifyLibraryUrl, normalizeLibraryUrlInput } from "./library-url"

export const LIBRARY_MATERIAL_TYPES = ["PDF", "Resumo", "Link", "Vídeo"] as const

export type LibraryMaterialType = (typeof LIBRARY_MATERIAL_TYPES)[number]

export interface LibraryMaterialInput {
  title: string
  disciplineName?: string | undefined
  type: LibraryMaterialType
  url?: string | undefined
}

export interface ValidatedLibraryMaterial {
  title: string
  /** null = sem disciplina (a listagem exibe "Geral"). */
  disciplineName: string | null
  type: LibraryMaterialType
  /** "" = sem link (estado válido). */
  url: string
}

export type LibraryMaterialValidation =
  | { ok: true; value: ValidatedLibraryMaterial }
  | { ok: false; error: string }

export function isLibraryMaterialType(value: unknown): value is LibraryMaterialType {
  return (
    typeof value === "string" &&
    (LIBRARY_MATERIAL_TYPES as readonly string[]).includes(value)
  )
}

export function validateLibraryMaterialInput(
  input: LibraryMaterialInput,
): LibraryMaterialValidation {
  const title = typeof input.title === "string" ? input.title.trim() : ""
  if (!title) {
    return { ok: false, error: "Informe o título do material." }
  }

  if (!isLibraryMaterialType(input.type)) {
    return { ok: false, error: "Tipo de material inválido." }
  }

  // G1.1 (G-28): somente http(s). "" = sem link (permitido).
  const urlKind = classifyLibraryUrl(input.url)
  if (urlKind === "invalid") {
    return { ok: false, error: "URL inválida. Use um link http:// ou https://." }
  }

  return {
    ok: true,
    value: {
      title,
      disciplineName:
        typeof input.disciplineName === "string" && input.disciplineName.trim()
          ? input.disciplineName.trim()
          : null,
      type: input.type,
      url: urlKind === "empty" ? "" : normalizeLibraryUrlInput(input.url),
    },
  }
}
