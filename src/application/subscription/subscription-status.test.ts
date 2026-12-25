import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import { deriveSubscriptionStatus } from "./subscription-status"

/**
 * Item 13 da P2 — assinatura contraditória (auditoria 21/12/2026).
 * Antes: "Plano Gratuito" aparecia junto de "Assinatura ativa / Ciclo
 * atual / Renova em 21/01/2027" e upgrade desabilitado sem explicação.
 * A exibição agora deriva de uma fonte única (deriveSubscriptionStatus).
 */

function detailValue(
  derived: ReturnType<typeof deriveSubscriptionStatus>,
  label: string,
): string | undefined {
  return derived.details.find((d) => d.label === label)?.value
}

describe("subscription-status: plano gratuito não tem ciclo nem renovação", () => {
  it("gratuito coerente: sem ciclo, sem renovação, isento", () => {
    const derived = deriveSubscriptionStatus({
      plan: "Gratuito",
      status: "gratuito",
      adhesionDate: "10/08/2026",
      nextPayment: null,
      amount: "R$ 0,00",
      paymentMethod: null,
    })
    assert.equal(derived.status, "gratuito")
    assert.equal(derived.isFree, true)
    assert.equal(derived.planLabel, "Gratuito")
    assert.equal(derived.statusLabel, "Plano gratuito")
    assert.equal(derived.cycleText, null)
    assert.equal(detailValue(derived, "Vencimento"), "Sem vencimento (gratuito)")
    assert.equal(detailValue(derived, "Próximo pagamento"), "Isento")
    assert.equal(detailValue(derived, "Valor"), "R$ 0,00")
    assert.equal(detailValue(derived, "Renovação"), undefined)
    assert.ok(!JSON.stringify(derived.details).includes("Renova"))
  })

  it("regressão da auditoria: gratuito com status ativo e data solta continua gratuito", () => {
    const derived = deriveSubscriptionStatus({
      plan: "Plano Gratuito",
      status: "ativo",
      adhesionDate: "21/12/2026",
      renewalDate: "21/01/2027",
      nextPayment: "21/01/2027",
      amount: "R$ 29,90",
      paymentMethod: "Cartão",
    })
    assert.equal(derived.status, "gratuito")
    assert.equal(derived.statusLabel, "Plano gratuito")
    assert.equal(derived.cycleText, null)
    assert.ok(!JSON.stringify(derived).includes("21/01/2027"))
    assert.ok(!JSON.stringify(derived).includes("Assinatura ativa"))
    assert.equal(detailValue(derived, "Valor"), "R$ 0,00")
  })

  it("plano pago com status gratuito não finge assinatura paga", () => {
    const derived = deriveSubscriptionStatus({
      plan: "Premium",
      status: "gratuito",
      renewalDate: "21/01/2027",
    })
    assert.equal(derived.status, "gratuito")
    assert.equal(derived.planLabel, "Gratuito")
    assert.equal(derived.cycleText, null)
  })

  it("registro vazio/desconhecido cai para gratuito, sem inventar data", () => {
    for (const record of [{}, { plan: null, status: null }, { plan: "Premium", status: "???" }]) {
      const derived = deriveSubscriptionStatus(record)
      assert.equal(derived.status, "gratuito")
      assert.equal(derived.cycleText, null)
      assert.equal(detailValue(derived, "Adesão"), "—")
    }
  })
})

describe("subscription-status: pago ativo mostra renovação só com data real", () => {
  it("ativo com data: ciclo atual e renova na data do registro", () => {
    const derived = deriveSubscriptionStatus({
      plan: "Premium",
      status: "ativo",
      adhesionDate: "21/12/2026",
      renewalDate: "21/01/2027",
      nextPayment: "21/01/2027",
      amount: "R$ 29,90",
      paymentMethod: "Cartão",
    })
    assert.equal(derived.status, "ativo")
    assert.equal(derived.isPaid, true)
    assert.equal(derived.planLabel, "Premium")
    assert.equal(derived.statusLabel, "Assinatura ativa")
    assert.equal(derived.cycleText, "Ciclo atual · Renova em 21/01/2027")
    assert.equal(detailValue(derived, "Renovação"), "21/01/2027")
    assert.equal(detailValue(derived, "Valor"), "R$ 29,90")
    assert.equal(derived.notice, null)
  })

  it("ativo sem data: renovação é '—', nenhuma data inventada", () => {
    const derived = deriveSubscriptionStatus({ plan: "Premium", status: "ativo" })
    assert.equal(derived.status, "ativo")
    assert.equal(derived.cycleText, null)
    assert.equal(detailValue(derived, "Renovação"), "—")
    assert.equal(detailValue(derived, "Próximo pagamento"), "—")
    assert.equal(detailValue(derived, "Valor"), "—")
  })
})

describe("subscription-status: cancelado/expirado coerentes, sem 'ativa'", () => {
  it("cancelado com data: acesso até, sem renovação", () => {
    const derived = deriveSubscriptionStatus({
      plan: "Premium",
      status: "cancelado",
      renewalDate: "21/01/2027",
      amount: "R$ 29,90",
    })
    assert.equal(derived.statusLabel, "Assinatura cancelada")
    assert.equal(derived.cycleText, "Sem renovação · Acesso até 21/01/2027")
    assert.equal(detailValue(derived, "Próximo pagamento"), "Sem renovação")
    assert.ok(!JSON.stringify(derived).includes("Renova em"))
    assert.ok(!JSON.stringify(derived).includes("Assinatura ativa"))
  })

  it("expirado com data: ciclo encerrado e vencimento do registro", () => {
    const derived = deriveSubscriptionStatus({
      plan: "Premium",
      status: "expirado",
      nextPayment: "21/11/2026",
    })
    assert.equal(derived.statusLabel, "Assinatura expirada")
    assert.equal(derived.cycleText, "Ciclo encerrado · Venceu em 21/11/2026")
    assert.equal(detailValue(derived, "Vencimento"), "21/11/2026")
    assert.ok(!JSON.stringify(derived).includes("Assinatura ativa"))
  })

  it("cancelado/expirado sem data não inventam vencimento", () => {
    const cancelled = deriveSubscriptionStatus({ plan: "Premium", status: "cancelado" })
    assert.equal(detailValue(cancelled, "Acesso até"), "—")
    const expired = deriveSubscriptionStatus({ plan: "Premium", status: "expirado" })
    assert.equal(detailValue(expired, "Vencimento"), "—")
    assert.equal(expired.cycleText, "Ciclo encerrado")
  })
})

describe("subscription-status: upgrade desabilitado sempre explica o motivo", () => {
  it("todo estado tem rótulo e motivo, sem prometer checkout", () => {
    const records = [
      { plan: "Gratuito", status: "gratuito" },
      { plan: "Premium", status: "ativo" },
      { plan: "Premium", status: "cancelado" },
      { plan: "Premium", status: "expirado" },
    ]
    for (const record of records) {
      const derived = deriveSubscriptionStatus(record)
      assert.ok(derived.upgradeLabel.length > 0)
      assert.match(derived.upgradeDisabledReason, /indisponível no momento/)
      assert.ok(derived.manageMessage.length > 0)
    }
    const free = deriveSubscriptionStatus({ plan: "Gratuito", status: "gratuito" })
    assert.equal(free.upgradeLabel, "Fazer upgrade")
    assert.match(free.manageMessage, /versão Free/)
    const active = deriveSubscriptionStatus({ plan: "Premium", status: "ativo" })
    assert.ok(!active.manageMessage.includes("versão Free"))
  })
})

describe("subscription: tela e action derivam da fonte única (wiring)", () => {
  function readSource(relativePath: string): string {
    return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
  }

  it("view usa deriveSubscriptionStatus e não interpreta status por conta própria", () => {
    const view = readSource("src/features/subscription/components/subscription-view.tsx")
    // Fase 3E: campos explícitos + estado real do Mentor IA
    assert.ok(view.includes("deriveSubscriptionStatus({"))
    assert.ok(view.includes("mentorAiAvailable,"))
    assert.ok(view.includes("derived.mentorAiText"))
    assert.ok(!view.includes("Ativo · gratuito"))
    assert.ok(!view.includes('data.status === "gratuito"'))
    assert.ok(view.includes("derived.cycleText"))
    assert.ok(view.includes("derived.details"))
    assert.ok(view.includes("derived.manageMessage"))
  })

  it("botão de upgrade desabilitado tem motivo visível e acessível", () => {
    const view = readSource("src/features/subscription/components/subscription-view.tsx")
    assert.ok(view.includes("derived.upgradeLabel"))
    assert.ok(view.includes("derived.upgradeDisabledReason"))
    assert.ok(view.includes("aria-describedby"))
    assert.ok(view.includes("title={derived.upgradeDisabledReason}"))
    assert.match(view, /<Button[^>]*disabled/)
  })

  it("action normaliza plano/status pela mesma fonte única", () => {
    const action = readSource("src/application/subscription/subscription.action.ts")
    assert.ok(action.includes("deriveSubscriptionStatus"))
    assert.ok(action.includes("derived.planLabel"))
    assert.ok(action.includes("derived.status"))
  })
})
