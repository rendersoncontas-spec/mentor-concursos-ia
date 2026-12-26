import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Pódio do ranking (22/12/2026): a RPC devolvia avatar_url sempre
 * NULL e o nome vinha cru de profiles.name. Este teste trava as
 * garantias no texto da migração e no servidor:
 * - RPC devolve avatar real respeitando avatarType='iniciais';
 * - nome pela regra do perfil público (apelido/nome/full_name);
 * - foto exibida passa por validateAvatarUrl com o id do dono;
 * - sem a migração, o fallback degrada para iniciais sem quebrar.
 *
 * Fase 4 (qualidade, 25/12/2026): a parte SQL continua textual de
 * propósito — migração não é executável no teste unitário (sem banco),
 * e é ela que decide avatar/nome no servidor. A validação da URL do
 * avatar em si já é comportamento em avatar-validation.test.ts; aqui
 * sobra só a ligação de que o ranking passa por ela.
 */
const sql = fs
  .readFileSync(
    path.join(
      process.cwd(),
      "supabase/migrations/20261222_ranking_podium_avatar.sql",
    ),
    "utf-8",
  )
  .replace(/--.*$/gm, "")

const actions = fs.readFileSync(
  path.join(
    process.cwd(),
    "src/application/study-analytics/study-analytics.actions.ts",
  ),
  "utf-8",
)

describe("pódio do ranking: avatar real, nome padronizado, validação A3", () => {
  it("RPC não devolve mais avatar_url hardcoded nulo", () => {
    assert.doesNotMatch(sql, /NULL::text AS avatar_url/)
    assert.match(sql, /WHEN p\.preferences->>'avatarType' = 'iniciais' THEN NULL/)
    assert.match(sql, /ELSE p\.avatar_url/)
  })

  it("nome segue apelido escolhido ou name/full_name, com trim", () => {
    assert.match(sql, /p\.preferences->>'nameType' = 'apelido' THEN p\.nickname/)
    assert.match(sql, /ELSE COALESCE\(p\.name, p\.full_name\)/)
    assert.match(actions, /formatRankingDisplayName/)
  })

  it("foto passa pela validação da A3 com o id do dono", () => {
    assert.match(actions, /validateAvatarUrl\(value, \{\s*userId: ownerId/)
    assert.match(actions, /safeRankingAvatar\(firstString\(row\['id'\]/)
  })

  it("fallback sem a migração repete o select sem avatar_url", () => {
    assert.match(actions, /pages_count, avatar_url/)
    assert.match(actions, /if \(statsResult\.error\)/)
  })
})
