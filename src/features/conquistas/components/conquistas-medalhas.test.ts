import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import { ACHIEVEMENTS_LIST, type AchievementRarity } from "@/domain/achievements/achievements.types"

/**
 * Medalhas realistas das Conquistas: mapa por raridade, card
 * desbloqueado/bloqueado e a lógica pura de novidade da celebração.
 * O módulo da tela importa a Server Action (que valida as variáveis públicas
 * do Supabase ao carregar): valores falsos + import dinâmico, como nos outros
 * testes de conquistas.
 */
process.env["NEXT_PUBLIC_SUPABASE_URL"] = "https://mock.supabase.co"
process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] = "mock-anon-key"

const RARITIES: AchievementRarity[] = ["comum", "rara", "epica", "lendaria"]

function viewSource(): string {
  return fs.readFileSync(
    path.join(process.cwd(), "src/features/conquistas/components/conquistas-view.tsx"),
    "utf-8",
  )
}

describe("Conquistas — medalha realista por raridade", () => {
  it("mapa cobre as 4 raridades e cada arquivo existe em public/conquistas", async () => {
    const { RARITY_MEDALS } = await import("./conquistas-view")
    assert.deepEqual(Object.keys(RARITY_MEDALS).sort(), [...RARITIES].sort())
    for (const rarity of RARITIES) {
      const src = RARITY_MEDALS[rarity]
      assert.match(src, /^\/conquistas\/medalha-.+\.webp$/, rarity)
      const file = path.join(process.cwd(), "public", src)
      assert.ok(fs.existsSync(file), `arquivo ausente: ${src}`)
      assert.ok(fs.statSync(file).size > 0, `arquivo vazio: ${src}`)
    }
    // Toda conquista da lista tem medalha para a sua raridade.
    for (const def of ACHIEVEMENTS_LIST) {
      assert.ok(RARITY_MEDALS[def.rarity], `${def.id}: sem medalha para ${def.rarity}`)
    }
  })

  it("alt em português por raridade", async () => {
    const { rarityMedalAlt } = await import("./conquistas-view")
    assert.equal(rarityMedalAlt("comum"), "Medalha comum")
    assert.equal(rarityMedalAlt("rara"), "Medalha rara")
    assert.equal(rarityMedalAlt("epica"), "Medalha épica")
    assert.equal(rarityMedalAlt("lendaria"), "Medalha lendária")
  })

  it("card: medalha em destaque com emblema central; bloqueada em cinza com cadeado", () => {
    const src = viewSource()
    // Medalha vem do mapa único, com dimensões fixas e lazy.
    assert.ok(src.includes("src={RARITY_MEDALS[def.rarity]}"))
    assert.ok(src.includes('loading="lazy"'))
    assert.ok(src.includes("width={332}") && src.includes("height={512}"))
    assert.ok(src.includes('size="card"') && src.includes("h-[92px]"), "medalha em destaque no card")
    // Emblema próprio no centro do disco, com metal da raridade e traço grosso.
    assert.ok(src.includes("getAchievementEmblem(def)"))
    assert.ok(src.includes("top-[66%]"), "emblema no centro do disco")
    assert.ok(src.includes("RARITY_EMBLEM_STYLES[def.rarity]"))
    assert.ok(src.includes("strokeWidth={2.5}"))
    assert.ok(src.includes("emblem.engraving"))
    // Bloqueada sem progresso: medalha + emblema em cinza, com cadeado.
    // Em andamento não leva cadeado (ver testes da Fase 2).
    assert.ok(src.includes('visualState === "bloqueada" && "opacity-50 grayscale"'))
    assert.ok(src.includes('<Lock aria-label="Bloqueada"'))
    // Modal celebra com a mesma medalha + emblema, em tamanho grande.
    assert.ok(src.includes('<AchievementMedal def={celebrating} unlocked size="modal" />'))
    // Barra de progresso continua no card.
    assert.ok(src.includes("getProgressBarColor(unlocked, progressPct)"))
  })

  it("toda conquista tem emblema próprio: mapa cobre as 70 e nenhum se repete", async () => {
    const { ACHIEVEMENT_EMBLEMS, getAchievementEmblem, RARITY_EMBLEM_STYLES } =
      await import("./conquistas-emblemas")
    assert.equal(ACHIEVEMENTS_LIST.length, 70)
    assert.deepEqual(
      Object.keys(ACHIEVEMENT_EMBLEMS).sort(),
      ACHIEVEMENTS_LIST.map((d) => d.id).sort(),
    )
    const seen = new Set<string>()
    for (const def of ACHIEVEMENTS_LIST) {
      const emblem = getAchievementEmblem(def)
      assert.ok(emblem.iconName, `${def.id}: sem símbolo`)
      assert.ok(emblem.engraving, `${def.id}: sem valor gravado`)
      const key = `${emblem.iconName}|${emblem.engraving}`
      assert.equal(seen.has(key), false, `${def.id}: emblema repetido (${key})`)
      seen.add(key)
    }
    assert.equal(seen.size, 70)
    // Metal do emblema para as 4 raridades.
    assert.deepEqual(Object.keys(RARITY_EMBLEM_STYLES).sort(), [...RARITIES].sort())
  })
})

describe("Conquistas — celebração só de desbloqueio novo", () => {
  it("primeira visita não celebra tudo: marca as atuais como vistas", async () => {
    const { planCelebration } = await import("./conquistas-view")
    const plan = planCelebration(null, ["FIRST_ACCOUNT", "FIRST_SESSION"])
    assert.equal(plan.firstVisit, true)
    assert.deepEqual(plan.celebrateIds, [])
    assert.deepEqual(plan.nextSeenIds, ["FIRST_ACCOUNT", "FIRST_SESSION"])
  })

  it("conquista nova celebra; já vista não celebra de novo", async () => {
    const { planCelebration } = await import("./conquistas-view")
    const plan = planCelebration(["FIRST_ACCOUNT"], ["FIRST_ACCOUNT", "STREAK_7_DAYS"])
    assert.equal(plan.firstVisit, false)
    assert.deepEqual(plan.celebrateIds, ["STREAK_7_DAYS"])
    assert.deepEqual(plan.nextSeenIds, ["FIRST_ACCOUNT", "STREAK_7_DAYS"])
    const again = planCelebration(plan.nextSeenIds, ["FIRST_ACCOUNT", "STREAK_7_DAYS"])
    assert.deepEqual(again.celebrateIds, [])
  })

  it("várias novas celebram juntas na fila, sem duplicar id", async () => {
    const { planCelebration } = await import("./conquistas-view")
    const plan = planCelebration([], ["A", "B", "A"])
    assert.deepEqual(plan.celebrateIds, ["A", "B"])
    assert.deepEqual(plan.nextSeenIds, ["A", "B"])
  })

  it("registro de vistas é separado por usuário", async () => {
    const { seenAchievementsStorageKey } = await import("./conquistas-view")
    assert.notEqual(seenAchievementsStorageKey("usuario-1"), seenAchievementsStorageKey("usuario-2"))
    assert.ok(seenAchievementsStorageKey("usuario-1").includes("usuario-1"))
  })

  it("modal usa o Dialog do projeto, sem som e respeitando movimento reduzido", () => {
    const src = viewSource()
    assert.ok(src.includes('from "@/components/ui/dialog"'))
    assert.ok(src.includes("Conquista desbloqueada!"))
    assert.ok(src.includes("motion-reduce:animate-none"))
    assert.equal(/new Audio|\.play\(\)/.test(src), false)
  })
})
