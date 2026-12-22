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
 * escopo são os concursos aos quais ela está vinculada (vínculo sem
 * concurso = conjunto do usuário, como na lista sem concurso ativo).
 */

import { canonicalDisciplineKey } from "./discipline-naming"

export interface ExistingUserDiscipline {
  disciplineId: string
  targetId: string | null
  /** Nome global do catálogo (`disciplines.name`). */
  globalName: string | null
  /** Nome pessoal (`user_disciplines.custom_name`), quando houver. */
  customName?: string | null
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
  disciplineId: string | null | undefined,
): boolean {
  if (disciplineId && row.disciplineId === disciplineId) return true
  const effective = effectiveDisciplineName(row)
  return effective !== "" && canonicalDisciplineKey(effective) === nameKey
}

/**
 * Criação: duplicada dentro do escopo do concurso ativo (ou do usuário
 * inteiro, sem concurso ativo). `disciplineId` é a linha global resolvida
 * pelo nome, quando já conhecida.
 */
export function findDuplicateForCreate(input: {
  name: string
  disciplineId?: string | null
  activeTargetId: string | null
  existing: ExistingUserDiscipline[]
}): ExistingUserDiscipline | null {
  const nameKey = canonicalDisciplineKey(input.name)
  if (nameKey === "") return null
  for (const row of input.existing) {
    if (input.activeTargetId && row.targetId !== input.activeTargetId) continue
    if (isDuplicateOf(row, nameKey, input.disciplineId)) return row
  }
  return null
}

/**
 * Edição/rename: o novo nome não pode colidir com OUTRA disciplina do
 * usuário nos concursos em que esta está vinculada. Renomear para o mesmo
 * nome (só mudando caixa/acentos) é permitido — é a própria disciplina.
 */
export function findDuplicateForRename(input: {
  newName: string
  disciplineId: string
  existing: ExistingUserDiscipline[]
}): ExistingUserDiscipline | null {
  const nameKey = canonicalDisciplineKey(input.newName)
  if (nameKey === "") return null
  const ownTargetIds = new Set<string | null>()
  for (const row of input.existing) {
    if (row.disciplineId === input.disciplineId) ownTargetIds.add(row.targetId)
  }
  // Sem vínculo conhecido ou vínculo sem concurso: conjunto do usuário.
  const wholeUserScope = ownTargetIds.size === 0 || ownTargetIds.has(null)
  for (const row of input.existing) {
    if (row.disciplineId === input.disciplineId) continue
    if (!wholeUserScope && !ownTargetIds.has(row.targetId)) continue
    if (isDuplicateOf(row, nameKey, null)) return row
  }
  return null
}

export const DUPLICATE_DISCIPLINE_ERROR =
  "Esta disciplina já está cadastrada. Edite a existente ou escolha outro nome."
