import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { deriveSubscriptionStatus } from "../application/subscription/subscription-status"
import { formatRankingHoursLabel } from "../features/ranking/lib/ranking-display"
import { displayableAvatarUrl, isGenericAvatarUrl } from "./avatar-display"
import { formatDisplayName } from "./display-name"
import { formatDuration, formatDurationMinutes, formatGoalMinutes, formatPlanMinutes } from "./format-duration"
import { initialsForName } from "./initials"
import { formatCountPtBr, pluralize, pluralWord } from "./plural"

/**
 * Fase 3E — números honestos 2 (itens 7 e 9): Mentor IA indisponível sem
 * fingir, nome/foto consistentes, meta em h/min e formatos pt-BR.
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8")

describe("fase3e — formatos pt-BR e plurais", () => {
  it("fração concorda no plural com vírgula decimal: 0,3 dias", () => {
    assert.equal(pluralize(0.3, "dia", "dias"), "0,3 dias")
    assert.equal(pluralWord(0.3, "dia", "dias"), "dias")
    assert.equal(pluralize(1, "dia", "dias"), "1 dia")
    assert.equal(pluralize(1.5, "hora", "horas"), "1,5 horas")
  })

  it("separador de milhar nas contagens, sem mudar abaixo de mil", () => {
    assert.equal(formatCountPtBr(1699), "1.699")
    assert.equal(pluralize(1699, "questão", "questões"), "1.699 questões")
    assert.equal(pluralize(450, "sessão", "sessões"), "450 sessões")
    assert.equal(pluralize(0, "questão", "questões"), "0 questões")
  })

  it("horas acumuladas com milhar: 1699h47 vira 1.699h47", () => {
    assert.equal(formatDuration(1699 * 3600 + 47 * 60), "1.699h47m")
    assert.equal(formatDurationMinutes(1699 * 60 + 47), "1.699h47m")
    assert.equal(formatPlanMinutes(1699 * 60 + 47), "1.699h 47 min")
    assert.equal(formatRankingHoursLabel("1699h47min"), "1.699h47min")
    assert.equal(formatRankingHoursLabel("1699h47"), "1.699h47")
    assert.equal(formatRankingHoursLabel("29h"), "29h")
    assert.equal(formatRankingHoursLabel("1.699h47min"), "1.699h47min")
    assert.equal(formatRankingHoursLabel(null), "")
  })

  it("meta semanal em h/min, nunca em dias", () => {
    assert.equal(formatGoalMinutes(29 * 60), "29h")
    assert.equal(formatGoalMinutes(29 * 60 + 30), "29h30m")
    assert.equal(formatGoalMinutes(90), "1h30m")
    assert.doesNotMatch(formatGoalMinutes(7 * 24 * 60), /d/)
  })
})

describe("fase3e — nome e foto consistentes", () => {
  it("mesma padronização em qualquer tela", () => {
    assert.equal(formatDisplayName("renderson"), "Renderson")
    assert.equal(formatDisplayName("Contas"), "Contas")
    assert.equal(formatDisplayName("MARIA DA SILVA"), "Maria da Silva")
    assert.equal(formatDisplayName("Renderson (Você)"), "Renderson")
    assert.equal(formatDisplayName(""), "Estudante")
    assert.equal(formatDisplayName(null), "Estudante")
    assert.equal(initialsForName(formatDisplayName("renderson luan da silva")), "RS")
  })

  it("foto genérica/silhueta cai para iniciais; foto real passa", () => {
    assert.equal(isGenericAvatarUrl("https://x.test/default-avatar.png"), true)
    assert.equal(isGenericAvatarUrl("https://x.test/avatar-placeholder.webp"), true)
    assert.equal(isGenericAvatarUrl("https://www.gravatar.com/avatar/abc?d=mp"), true)
    assert.equal(displayableAvatarUrl("https://x.test/silhouette.png"), null)
    assert.equal(displayableAvatarUrl(""), null)
    assert.equal(displayableAvatarUrl(null), null)
    assert.equal(
      displayableAvatarUrl("https://x.test/fotos/renderson.jpg"),
      "https://x.test/fotos/renderson.jpg",
    )
  })

  it("header, conta, perfil e ranking usam a mesma fonte de nome/foto", () => {
    const header = read("../components/layout/header.tsx")
    const account = read("../features/profile/components/account-settings-modal.tsx")
    const profile = read("../app/(protected)/profile/page.tsx")
    const ranking = read("../features/ranking/components/ranking-view.tsx")
    const modal = read("../features/ranking/components/public-study-profile-modal.tsx")
    for (const source of [header, account, profile, modal]) {
      assert.match(source, /formatDisplayName/)
    }
    for (const source of [header, account, ranking, modal]) {
      assert.match(source, /displayableAvatarUrl/)
      assert.match(source, /initialsForName/)
    }
    // Silhueta genérica não é mais o fallback do header nem da conta
    assert.equal(header.includes("<User className=\"h-4 w-4\" />"), false)
    assert.equal(account.includes("<User className=\"h-8 w-8"), false)
  })
})

describe("fase3e — Mentor IA indisponível (item 7)", () => {
  it("chat mostra campo, sugestões e enviar desabilitados com motivo", () => {
    const chat = read("../features/mentor/components/mentor-chat-panel.tsx")
    assert.match(chat, /Mentor IA indisponível nesta versão/)
    assert.match(chat, /mentor-chat-indisponivel-motivo/)
    assert.match(chat, /CHAT_SUGGESTIONS\.map/)
    const unavailable = chat.slice(chat.indexOf("if (!state.available)"), chat.indexOf("const send"))
    assert.match(unavailable, /<textarea[\s\S]*?disabled/)
    assert.match(unavailable, /<Button size="sm" disabled/)
    assert.match(unavailable, /Enviar/)
  })

  it("assinatura não vende Mentor IA incluído com a IA desligada", () => {
    for (const record of [
      { plan: "Gratuito", status: "gratuito" },
      { plan: "Premium", status: "ativo", renewalDate: "21/01/2027" },
      { plan: "Premium", status: "cancelado" },
      { plan: "Premium", status: "expirado" },
    ]) {
      const derived = deriveSubscriptionStatus(record)
      assert.match(derived.mentorAiText, /em breve/)
      assert.match(derived.mentorAiText, /indisponível nesta versão/)
      assert.match(derived.mentorAiText, /não incluído/)
      assert.doesNotMatch(derived.mentorAiText, /R\$/)
    }
    const available = deriveSubscriptionStatus({
      plan: "Gratuito",
      status: "gratuito",
      mentorAiAvailable: true,
    })
    assert.match(available.mentorAiText, /disponível para a sua conta/)
  })

  it("tela de assinatura recebe o estado real da IA", () => {
    const page = read("../app/(protected)/assinatura/page.tsx")
    const view = read("../features/subscription/components/subscription-view.tsx")
    assert.match(page, /getMentorAIStateForSessionUser/)
    assert.match(page, /mentorAiAvailable=\{aiState\.available\}/)
    assert.match(view, /derived\.mentorAiText/)
  })
})

describe("fase3e — meta, lista e flutuantes (item 9)", () => {
  it("meta do ranking e do mentor em h/min pelo formatador compartilhado", () => {
    const ranking = read("../features/ranking/components/ranking-view.tsx")
    const overview = read("../features/mentor/components/mentor-overview.tsx")
    assert.match(ranking, /return formatGoalMinutes\(minutes\)/)
    assert.equal(ranking.includes("formatDuration(minutesToSeconds"), false)
    assert.match(overview, /formatGoalMinutes\(v\)/)
  })

  it("histórico de campeões lista também os itens além do pódio", () => {
    const ranking = read("../features/ranking/components/ranking-view.tsx")
    assert.match(ranking, /current\.list\.map/)
    assert.match(ranking, /list: ranking\.slice\(3, 7\)/)
  })

  it("flutuantes abaixo de modal/sidebar, com reserva inferior no main", () => {
    const fab = read("../components/layout/floating-action-button.tsx")
    const layout = read("../components/layout/protected-layout-client.tsx")
    // 30/12/2026: fileira baixa (notas + balão circular de 52px só com
    // ícone, sem texto, só no desktop; no celular quem registra é a barra
    // inferior).
    assert.match(fab, /z-30 flex items-center/)
    assert.equal(fab.includes("z-50 flex"), false)
    assert.match(fab, /hidden h-\[52px\] w-\[52px\][\s\S]*md:flex/)
    assert.match(layout, /pb-\[calc\(8\.5rem/)
  })
})

describe("navegabilidade 28/12/2026 — barra inferior, Ctrl+K e a11y do shell", () => {
  it("barra inferior só no celular, com Registrar abrindo o mesmo registro do flutuante", () => {
    const nav = read("../components/layout/mobile-bottom-nav.tsx")
    assert.match(nav, /md:hidden/)
    assert.match(nav, /open-study-session-modal/)
    for (const label of ["Início", "Revisões", "Registrar", "Simulados", "Menu"]) {
      assert.ok(nav.includes(label), label)
    }
  })

  it("Ctrl+K monta a paleta sob demanda; skip-link e drawer inerte fechado", () => {
    const layout = read("../components/layout/protected-layout-client.tsx")
    const sidebar = read("../components/layout/sidebar.tsx")
    assert.match(layout, /ctrlKey \|\| e\.metaKey/)
    assert.match(layout, /Ir para o conteúdo/)
    assert.match(layout, /dynamic\(\s*\(\) =>\s*import\("@\/components\/layout\/command-palette"\)/)
    assert.match(sidebar, /inert=\{drawerClosed\}/)
    assert.match(sidebar, /aria-hidden=\{drawerClosed/)
  })

  it("modais do shell são chunks sob demanda, não imports estáticos", () => {
    const fab = read("../components/layout/floating-action-button.tsx")
    const header = read("../components/layout/header.tsx")
    assert.equal(fab.includes('from "@/features/study-session/components/study-register-modal"'), false)
    assert.equal(header.includes('from "@/features/profile/components/account-settings-modal"'), false)
    assert.match(fab, /dynamic\(loadStudyRegisterModal, \{ ssr: false \}\)/)
    assert.match(header, /dynamic\(loadAccountSettingsModal, \{ ssr: false \}\)/)
  })
}) 
