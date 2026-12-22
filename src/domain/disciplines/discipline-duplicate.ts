/**
 * P2-10 — regra única de disciplina duplicada do usuário (pura, sem banco).
 *
 * Auditoria 21/12/2026: cadastrar o mesmo nome mostrava sucesso e o
 * contador subia para 2, mas após recarregar restava 1 (o upsert com
 * ignoreDuplicates "salvava" sem criar nada). A regra agora é bloquear a
 * duplicada com erro claro, no servidor, antes de qualquer escrita — e a
 * interface só mostra sucesso depois da confirmação do servidor.
 *
 * O que conta como duplicada (dentro do escopo):
 * - o MESMO `discipline_id` já vinculado (mesmo que o nome exibido tenha
 *   sido personalizado via `custom_name`); ou
 * - nome exibido efetivo igual pela chave canônica existente
 *   (`canonicalDisciplineKey`: caixa, acentos, espaços e hífens ignorados —
 *   " Direito-Penal " ≡ "direito penal"). O nome efetivo é o `custom_name`
 *   pessoal quando presente, senão o nome global — é o nome que o aluno vê
 *   no cartão, então é ele que não pode repetir.
 *
 * Escopo (o mesmo da lista de disciplinas, P0/data-scope):
 * - com concurso ativo, só as disciplinas DELE contam (legado sem concurso
 *   fica fora da lista e não bloqueia);
 * - sem concurso ativo, a lista é o conjunto do usuário: todas contam.
 *
 * Na edição/rename, a própria disciplina é excluída da comparação e o
 * escopo é o concurso do vínculo renomeado (A2: rename é escopado ao
 * `target_id`; sem escopo informado, vale a regra antiga dos concursos
 * aos quais ela está vinculada).
 *
 * A2 — alias e canônica não coexistem duplicadas no mesmo concurso: além
 * do nome efetivo, contam o nome global, os nomes conhecidos da mesma
 * identidade (alias/canônica, `aliasNames`) e a própria identidade
 * (`canonical_discipline_id`): criar a canônica quando o alias já está
 * no concurso (ou o contrário) é duplicada, mesmo com nomes diferentes.
 */

import { canonicalDisciplineKey } from "./discipline-naming"

export interface ExistingUserDiscipline {
  /** Id do vínculo (`user_disciplines.id`), quando conhecido. */
  linkId?: string
  disciplineId: string
  targetId: string | null
  /** Nome global do catálogo (`disciplines.name`). */
  globalName: string | null
  /** Nome pessoal (`user_disciplines.custom_name`), quando houver. */
  customName?: string | null
  /** `disciplines.canonical_discipline_id`: preenchido = esta linha é alias. */
  canonicalDisciplineId?: string | null
  /** Nomes globais conhecidos da mesma identidade (canônica + aliases). */
  aliasNames?: readonly string[]
}

/** Raiz da identidade: alias aponta para a canônica; o resto é si mesmo. */
export function disciplineRootId(row: {
  disciplineId: string
  canonicalDisciplineId?: string | null
}): string {
  const canonical = (row.canonicalDisciplineId ?? "").trim()
  return canonical !== "" && canonical !== row.disciplineId ? canonical : row.disciplineId
}

/** Nome que o aluno vê: preferência pessoal vence o catálogo. */
export function effectiveDisciplineName(row: ExistingUserDiscipline): string {
  const custom = (row.customName ?? "").trim()
  if (custom !== "") return custom
  return (row.globalName ?? "").trim()
}

function isDuplicateOf(
  row: ExistingUserDiscipline,
  nameKey: string,
  candidate: { disciplineId?: string | null; canonicalDisciplineId?: string | null } | null,
): boolean {
  if (candidate?.disciplineId) {
    // Mesma linha OU mesma identidade (alias × canônica) = duplicada.
    if (row.disciplineId === candidate.disciplineId) return true
    if (
      disciplineRootId(row) ===
      disciplineRootId({
        disciplineId: candidate.disciplineId,
        ...(candidate.canonicalDisciplineId !== undefined
          ? { canonicalDisciplineId: candidate.canonicalDisciplineId }
          : {}),
      })
    ) {
      return true
    }
  }
  // Nome efetivo, nome global e nomes conhecidos da identidade: nenhum
  // deles pode repetir no mesmo concurso (caixa/acentos/espaços/hífens
  // ignorados pela chave canônica da P2).
  const names = [effectiveDisciplineName(row), row.globalName ?? "", ...(row.aliasNames ?? [])]
  return names.some((name) => name.trim() !== "" && canonicalDisciplineKey(name) === nameKey)
}

/**
 * Criação: duplicada dentro do escopo do concurso ativo (ou do usuário
 * inteiro, sem concurso ativo). `disciplineId` é a linha global resolvida
 * pelo nome, quando já conhecida.
 */
export function findDuplicateForCreate(input: {
  name: string
  disciplineId?: string | null
  /** Canônica da linha resolvida, quando ela é alias conhecido. */
  canonicalDisciplineId?: string | null
  activeTargetId: string | null
  existing: ExistingUserDiscipline[]
}): ExistingUserDiscipline | null {
  const nameKey = canonicalDisciplineKey(input.name)
  if (nameKey === "") return null
  for (const row of input.existing) {
    if (input.activeTargetId && row.targetId !== input.activeTargetId) continue
    if (
      isDuplicateOf(row, nameKey, {
        ...(input.disciplineId !== undefined ? { disciplineId: input.disciplineId } : {}),
        ...(input.canonicalDisciplineId !== undefined
          ? { canonicalDisciplineId: input.canonicalDisciplineId }
          : {}),
      })
    ) {
      return row
    }
  }
  return null
}

/**
 * Edição/rename: o novo nome não pode colidir com OUTRA disciplina do
 * usuário no concurso do vínculo renomeado (`targetId`, A2 — inclusive
 * `null` = vínculo legado sem concurso). Sem `targetId` informado, vale
 * a regra antiga (concursos em que esta está vinculada). Renomear para o
 * mesmo nome (só mudando caixa/acentos) é permitido — é a própria.
 * Colisão com nome global/alias conhecido de outra identidade também
 * bloqueia: alias e canônica não coexistem duplicadas no mesmo concurso.
 */
export function findDuplicateForRename(input: {
  newName: string
  disciplineId: string
  targetId?: string | null
  existing: ExistingUserDiscipline[]
}): ExistingUserDiscipline | null {
  const nameKey = canonicalDisciplineKey(input.newName)
  if (nameKey === "") return null
  const scoped = input.targetId !== undefined
  const ownTargetIds = new Set<string | null>()
  for (const row of input.existing) {
    if (row.disciplineId === input.disciplineId) ownTargetIds.add(row.targetId)
  }
  // Sem vínculo conhecido ou vínculo sem concurso: conjunto do usuário.
  const wholeUserScope = ownTargetIds.size === 0 || ownTargetIds.has(null)
  for (const row of input.existing) {
    if (row.disciplineId === input.disciplineId) continue
    if (scoped) {
      if (row.targetId !== input.targetId) continue
    } else if (!wholeUserScope && !ownTargetIds.has(row.targetId)) {
      continue
    }
    if (isDuplicateOf(row, nameKey, null)) return row
  }
  return null
}

export const DUPLICATE_DISCIPLINE_ERROR =
  "Esta disciplina já está cadastrada. Edite a existente ou escolha outro nome."
