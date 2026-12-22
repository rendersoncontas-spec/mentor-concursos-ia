import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import {
  computeInitials,
  isPublicProfileEnabled,
  resolvePublicProfileIdentity,
  sanitizePublicStudyProfilePayload,
} from "./public-study-profile.utils"
import { UserFacingError, safeErrorMessage } from "../../lib/safe-error"

/**
 * Fase 1 do ranking seguro (22/12/2026) — comportamento + wiring.
 *
 * Causas travadas aqui:
 * - publicProfile legado não booleano ("sim"/"false"/0/objeto) quebrava
 *   o cast SQL e contava como público no TS (`!== false`);
 * - perfil privado de terceiro devolvia nome/foto reais (fallback e
 *   payload cru da RPC, sem validar foto/nome/iniciais);
 * - iniciais do servidor (primeira + segunda palavra) divergiam da
 *   tela (primeira + última);
 * - actions devolviam error.message cru ao cliente.
 */

const OWNER_ID = "11111111-1111-1111-1111-111111111111"
const OTHER_ID = "22222222-2222-2222-2222-222222222222"
const SUPABASE_URL = "https://projeto.supabase.co"
const OWN_AVATAR = `${SUPABASE_URL}/storage/v1/object/public/avatars/${OWNER_ID}/avatar.jpg`
const OTHER_AVATAR = `${SUPABASE_URL}/storage/v1/object/public/avatars/${OTHER_ID}/avatar.jpg`

describe("isPublicProfileEnabled: regra segura de publicProfile", () => {
  it("ausência da chave é público (padrão atual)", () => {
    assert.equal(isPublicProfileEnabled({}), true)
    assert.equal(isPublicProfileEnabled({ nameType: "apelido" }), true)
    assert.equal(isPublicProfileEnabled(null), true)
    assert.equal(isPublicProfileEnabled(undefined), true)
    assert.equal(isPublicProfileEnabled("legado"), true)
  })

  it("presente só é público se for o booleano true explícito", () => {
    assert.equal(isPublicProfileEnabled({ publicProfile: true }), true)
    assert.equal(isPublicProfileEnabled({ publicProfile: false }), false)
  })

  it("legado não booleano é privado (fail-closed), nunca quebra nem expõe", () => {
    for (const legado of ["sim", "false", "true", "yes", 0, 1, null, {}, [], ""]) {
      assert.equal(
        isPublicProfileEnabled({ publicProfile: legado }),
        false,
        `publicProfile=${JSON.stringify(legado)} deveria ser privado`,
      )
    }
  })
})

describe("iniciais da fonte única (primeira + última palavra)", () => {
  it("Maria da Silva = MS (não MD da segunda palavra)", () => {
    assert.equal(computeInitials("Maria da Silva"), "MS")
    assert.equal(computeInitials("Maria da Silva (Você)"), "MS")
  })

  it("nome único usa 2 letras e vazio/genérico vira ES", () => {
    assert.equal(computeInitials("Lays"), "LA")
    assert.equal(computeInitials(""), "ES")
    assert.equal(computeInitials("Estudante"), "ES")
  })
})

describe("resolvePublicProfileIdentity: privado genérico, foto validada", () => {
  it("privado de terceiro não devolve nome nem foto reais", () => {
    const identity = resolvePublicProfileIdentity({
      ownerId: OWNER_ID,
      rawName: "Maria da Silva",
      rawAvatarUrl: OWN_AVATAR,
      isPrivate: true,
      supabaseUrl: SUPABASE_URL,
    })
    assert.deepEqual(identity, { name: "Estudante", avatarUrl: null, initials: "ES" })
  })

  it("público/dono: nome padronizado, iniciais MS e foto do dono válida", () => {
    const identity = resolvePublicProfileIdentity({
      ownerId: OWNER_ID,
      rawName: "MARIA DA SILVA",
      rawAvatarUrl: OWN_AVATAR,
      isPrivate: false,
      supabaseUrl: SUPABASE_URL,
    })
    assert.deepEqual(identity, {
      name: "Maria da Silva",
      avatarUrl: OWN_AVATAR,
      initials: "MS",
    })
  })

  it("foto inválida ou de outro usuário vira null (iniciais)", () => {
    for (const invalida of [
      "https://evil.example.com/foto.png",
      "javascript:alert(1)",
      "http://projeto.supabase.co/storage/v1/object/public/avatars/x/avatar.jpg",
      OTHER_AVATAR,
      123,
      null,
    ]) {
      const identity = resolvePublicProfileIdentity({
        ownerId: OWNER_ID,
        rawName: "Maria da Silva",
        rawAvatarUrl: invalida,
        isPrivate: false,
        supabaseUrl: SUPABASE_URL,
      })
      assert.equal(identity.avatarUrl, null, `avatar ${String(invalida)} deveria ser null`)
      assert.equal(identity.initials, "MS")
    }
  })

  it("avatarType='iniciais' continua sem foto mesmo com URL válida", () => {
    const identity = resolvePublicProfileIdentity({
      ownerId: OWNER_ID,
      rawName: "Maria da Silva",
      rawAvatarUrl: OWN_AVATAR,
      avatarType: "iniciais",
      isPrivate: false,
      supabaseUrl: SUPABASE_URL,
    })
    assert.equal(identity.avatarUrl, null)
  })
})

describe("sanitizePublicStudyProfilePayload: payload da RPC nunca vai cru", () => {
  const rpcPrivatePayload = {
    id: OWNER_ID,
    name: "Maria da Silva",
    avatarUrl: OWN_AVATAR,
    initials: "MD",
    bgColor: "bg-rose-600",
    targetContest: "Concurseiro",
    isPrivate: true,
    isSelf: false,
    stats: { totalMinutes: 600 },
    topDisciplines: [{ disciplineName: "Português" }],
    recentActivities: [{ id: "a1" }],
  }

  it("privado de terceiro sai genérico, sem nome/foto/estatísticas", () => {
    const sanitized = sanitizePublicStudyProfilePayload(rpcPrivatePayload, {
      targetUserId: OWNER_ID,
      currentUserId: OTHER_ID,
      supabaseUrl: SUPABASE_URL,
    })
    assert.ok(sanitized)
    assert.equal(sanitized.name, "Estudante")
    assert.equal(sanitized.avatarUrl, null)
    assert.equal(sanitized.initials, "ES")
    assert.equal(sanitized.isPrivate, true)
    assert.equal(sanitized.isSelf, false)
    assert.equal(sanitized.stats, null)
    assert.deepEqual(sanitized.topDisciplines, [])
    assert.deepEqual(sanitized.recentActivities, [])
  })

  it("dono vê o próprio perfil mesmo com isPrivate=true no payload", () => {
    const sanitized = sanitizePublicStudyProfilePayload(rpcPrivatePayload, {
      targetUserId: OWNER_ID,
      currentUserId: OWNER_ID,
      supabaseUrl: SUPABASE_URL,
    })
    assert.ok(sanitized)
    assert.equal(sanitized.name, "Maria da Silva")
    assert.equal(sanitized.avatarUrl, OWN_AVATAR)
    // Iniciais recomputadas do nome exibido; "MD" da RPC é ignorado.
    assert.equal(sanitized.initials, "MS")
    assert.equal(sanitized.isPrivate, false)
    assert.equal(sanitized.isSelf, true)
    assert.equal(sanitized.stats?.totalMinutes, 600)
  })

  it("sem isPrivate=false explícito, terceiro é tratado como privado", () => {
    const semFlag: Record<string, unknown> = { ...rpcPrivatePayload }
    delete semFlag["isPrivate"]
    const sanitized = sanitizePublicStudyProfilePayload(semFlag, {
      targetUserId: OWNER_ID,
      currentUserId: OTHER_ID,
      supabaseUrl: SUPABASE_URL,
    })
    assert.equal(sanitized?.name, "Estudante")
    assert.equal(sanitized?.avatarUrl, null)
  })

  it("payload de outro usuário ou inválido é rejeitado (fallback assume)", () => {
    assert.equal(
      sanitizePublicStudyProfilePayload(rpcPrivatePayload, {
        targetUserId: OTHER_ID,
        currentUserId: OTHER_ID,
      }),
      null,
    )
    assert.equal(
      sanitizePublicStudyProfilePayload("lixo", {
        targetUserId: OWNER_ID,
        currentUserId: OTHER_ID,
      }),
      null,
    )
    assert.equal(
      sanitizePublicStudyProfilePayload(null, {
        targetUserId: OWNER_ID,
        currentUserId: OTHER_ID,
      }),
      null,
    )
  })

  it("público com foto inválida e números lixo sai sanitizado", () => {
    const sanitized = sanitizePublicStudyProfilePayload(
      {
        id: OWNER_ID,
        name: "maria da silva",
        avatarUrl: "https://evil.example.com/foto.png",
        initials: "XX",
        // Concatenado de propósito: a classe literal seria varrida pelo
        // Tailwind e quebraria o build tentando resolver a URL.
        bgColor: "bg-[url" + "(evil)]",
        isPrivate: false,
        stats: { totalMinutes: { hack: true }, accuracyPercentage: 999 },
        topDisciplines: "não-array",
        recentActivities: null,
      },
      { targetUserId: OWNER_ID, currentUserId: OTHER_ID, supabaseUrl: SUPABASE_URL },
    )
    assert.ok(sanitized)
    assert.equal(sanitized.name, "Maria da Silva")
    assert.equal(sanitized.avatarUrl, null)
    assert.equal(sanitized.initials, "MS")
    assert.equal(sanitized.stats?.totalMinutes, 0)
    assert.equal(sanitized.stats?.accuracyPercentage, null)
    assert.deepEqual(sanitized.topDisciplines, [])
    assert.deepEqual(sanitized.recentActivities, [])
  })
})

describe("erro genérico sem vazar mensagem crua", () => {
  it("erro de banco/provedor vira o fallback em português", () => {
    const raw = new Error(
      'duplicate key value violates unique constraint "profiles_email_key"',
    )
    const message = safeErrorMessage(
      raw,
      "Não foi possível carregar o ranking agora. Tente novamente em instantes.",
    )
    assert.equal(
      message,
      "Não foi possível carregar o ranking agora. Tente novamente em instantes.",
    )
    assert.doesNotMatch(message, /profiles_email_key|duplicate key/)
  })

  it("UserFacingError (validação do usuário) atravessa intacto", () => {
    assert.equal(
      safeErrorMessage(new UserFacingError("Usuário não autenticado."), "fallback"),
      "Usuário não autenticado.",
    )
  })
})

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

describe("wiring: migração da Fase 1 sem cast direto de publicProfile", () => {
  const sql = readSource(
    "supabase/migrations/20261222_fase1_ranking_public_profile_seguro.sql",
  ).replace(/--.*$/gm, "")

  it("nenhum cast (preferences->>'publicProfile')::boolean executável", () => {
    assert.doesNotMatch(sql, /publicProfile'\)::boolean/)
    assert.doesNotMatch(sql, /::boolean/)
  })

  it("as três definições usam a leitura segura (ausência ou true booleano)", () => {
    const safeReads = sql.match(/'publicProfile' = 'true'::jsonb/g) ?? []
    assert.equal(safeReads.length, 3)
    const absenceChecks = sql.match(/\? 'publicProfile'/g) ?? []
    assert.equal(absenceChecks.length, 3)
    assert.match(sql, /create or replace function public\.get_global_ranking/)
    assert.match(sql, /create or replace view public\.public_study_stats/)
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.get_public_study_profile/)
  })

  it("identidade auth.uid(), avatarType='iniciais' e permissões preservados", () => {
    assert.match(sql, /v_current_user_id := auth\.uid\(\);/)
    assert.match(sql, /avatarType' = 'iniciais' THEN NULL/)
    assert.match(sql, /revoke execute on function public\.get_global_ranking\(text, uuid, integer\) from anon;/)
    assert.match(sql, /grant execute on function public\.get_global_ranking\(text, uuid, integer\) to authenticated;/)
    assert.match(sql, /revoke execute on function public\.get_public_study_profile\(uuid, uuid\) from anon;/)
    assert.match(sql, /grant execute on function public\.get_public_study_profile\(uuid, uuid\) to authenticated;/)
    assert.match(sql, /revoke all on public\.public_study_stats from anon;/)
    assert.match(sql, /grant select on public\.public_study_stats to authenticated;/)
  })

  it("privado na RPC do perfil devolve identidade genérica", () => {
    assert.match(sql, /'name', 'Estudante',\s+'avatarUrl', NULL,\s+'initials', 'ES',/)
  })
})

describe("wiring: actions da partição usam regra segura e erro genérico", () => {
  const rankingActions = readSource(
    "src/application/study-analytics/study-analytics.actions.ts",
  )
  const profileAction = readSource(
    "src/application/ranking/public-study-profile.action.ts",
  )

  it("iniciais sempre recomputadas por initialsForName, ignorando a RPC", () => {
    assert.match(rankingActions, /import \{ initialsForName \} from "@\/lib\/initials"/)
    assert.match(rankingActions, /initials: initialsFor\(name\),/)
    assert.doesNotMatch(rankingActions, /row\['initials'\]/)
    assert.doesNotMatch(rankingActions, /rankingInitials/)
  })

  it("fallback direto filtra privado exceto o próprio usuário", () => {
    assert.match(rankingActions, /const visibleUserIds = userIdsArray\.filter/)
    assert.match(rankingActions, /if \(currentUserId && uid === currentUserId\) return true/)
    assert.match(rankingActions, /return isPublicProfileEnabled\(profile\.preferences\)/)
    assert.match(rankingActions, /visibleUserIds\.forEach/)
  })

  it("perfil público usa regra segura e sanitiza o payload da RPC", () => {
    assert.match(profileAction, /isPublicProfileEnabled\(preferences\)/)
    assert.doesNotMatch(profileAction, /\["publicProfile"\] !== false/)
    assert.match(profileAction, /sanitizePublicStudyProfilePayload\(rpcData/)
    assert.match(profileAction, /resolvePublicProfileIdentity\(\{/)
  })

  it("nenhuma action devolve mensagem crua ao cliente", () => {
    for (const source of [rankingActions, profileAction]) {
      assert.doesNotMatch(source, /error\.message/)
      assert.doesNotMatch(source, /err\.message/)
      assert.doesNotMatch(source, /\(error as \{ message/)
      assert.match(source, /safeErrorMessage\(/)
      assert.match(source, /logServerError\(/)
    }
  })
})
