/**
 * Item 13 da P2 — fonte única do status da assinatura.
 *
 * Auditoria de 21/12/2026 viu a tela dizer ao mesmo tempo "Plano Gratuito"
 * e "Assinatura ativa / Ciclo atual / Renova em 21/01/2027", com botões de
 * upgrade desabilitados sem explicação. A causa era cada trecho da tela
 * interpretar plano/status/data por conta própria (badge, detalhes, toast
 * de "gerenciar" e aviso), sem uma regra que impedisse combinações
 * contraditórias vindas do registro.
 *
 * Regra final (toda exibição deriva daqui, nunca dos campos crus):
 * - Assinatura paga só existe quando o registro tem plano não gratuito E
 *   status pago reconhecido (ativo/cancelado/expirado). Se plano ou status
 *   disser gratuito — ou vier vazio/desconhecido — o estado é gratuito:
 *   sem ciclo, sem renovação, sem próximo pagamento, valor R$ 0,00, e
 *   qualquer data de renovação solta no registro é ignorada. Não se finge
 *   assinatura paga para quem é gratuito, nem o contrário.
 * - Pago ativo mostra renovação somente se a data existir no registro
 *   (renovação/próximo pagamento); sem data, mostra "—", nunca uma data
 *   inventada ou calculada a partir de hoje/adesão.
 * - Cancelado não renova: mostra "acesso até" se houver data. Expirado
 *   mostra vencimento se houver data. Nenhum dos dois é "assinatura ativa".
 * - Não existe checkout nesta versão: upgrade/alteração fica desabilitado
 *   sempre, com o motivo em texto visível (upgradeDisabledReason).
 */

export type SubscriptionStatus = "gratuito" | "ativo" | "cancelado" | "expirado"

export interface SubscriptionRecordInput {
  plan?: string | null
  status?: string | null
  adhesionDate?: string | null
  /** Data de renovação/fim do ciclo, já formatada, se existir no registro. */
  renewalDate?: string | null
  nextPayment?: string | null
  amount?: string | null
  paymentMethod?: string | null
  /** Mentor IA ligado para esta conta? Ausente = desligado (fase 3E). */
  mentorAiAvailable?: boolean
}

export interface SubscriptionDetail {
  label: string
  value: string
}

export interface DerivedSubscriptionStatus {
  status: SubscriptionStatus
  isFree: boolean
  isPaid: boolean
  planLabel: string
  statusLabel: string
  badgeVariant: "success" | "warning" | "secondary" | "destructive"
  /** Linha de ciclo/renovação; null quando não há ciclo a mostrar. */
  cycleText: string | null
  details: SubscriptionDetail[]
  /** Aviso honesto abaixo do plano; null quando não há o que avisar. */
  notice: string | null
  upgradeLabel: string
  upgradeDisabledReason: string
  manageMessage: string
  /** Linha honesta do Mentor IA: nunca "incluído" com a IA desligada. */
  mentorAiText: string
}

const FREE_PLAN_NAMES = new Set([
  "gratuito",
  "gratis",
  "free",
  "plano gratuito",
  "plano gratis",
  "versao free",
])

function normalize(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
}

function clean(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeStatus(value: string | null | undefined): SubscriptionStatus | null {
  switch (normalize(value)) {
    case "gratuito":
    case "gratis":
    case "free":
      return "gratuito"
    case "ativo":
    case "ativa":
    case "active":
      return "ativo"
    case "cancelado":
    case "cancelada":
    case "cancelled":
    case "canceled":
      return "cancelado"
    case "expirado":
    case "expirada":
    case "expired":
      return "expirado"
    default:
      return null
  }
}

const UPGRADE_UNAVAILABLE_REASON =
  "Upgrade indisponível no momento: a assinatura paga ainda não está disponível nesta versão do aplicativo. Nenhum valor é cobrado da sua conta."

export function deriveSubscriptionStatus(
  record: SubscriptionRecordInput,
): DerivedSubscriptionStatus {
  const planName = clean(record.plan)
  const isFreePlan = planName === null || FREE_PLAN_NAMES.has(normalize(planName))
  const rawStatus = normalizeStatus(record.status)

  // Pago exige plano pago E status pago. Qualquer divergência cai para
  // gratuito, que é o estado real enquanto não há cobrança nesta versão.
  const status: SubscriptionStatus =
    !isFreePlan && rawStatus !== null && rawStatus !== "gratuito" ? rawStatus : "gratuito"

  const adhesionDate = clean(record.adhesionDate) ?? "—"
  // Fase 3E: enquanto o Mentor IA estiver desligado, a assinatura não o
  // vende como incluído em nenhum plano — sem período nem valor inventados.
  const mentorAiText = record.mentorAiAvailable
    ? "Mentor IA disponível para a sua conta nesta versão."
    : "Mentor IA em breve: indisponível nesta versão e não incluído no plano atual."

  if (status === "gratuito") {
    return {
      status,
      isFree: true,
      isPaid: false,
      planLabel: "Gratuito",
      statusLabel: "Plano gratuito",
      badgeVariant: "success",
      cycleText: null,
      details: [
        { label: "Adesão", value: adhesionDate },
        { label: "Vencimento", value: "Sem vencimento (gratuito)" },
        { label: "Próximo pagamento", value: "Isento" },
        { label: "Valor", value: "R$ 0,00" },
        { label: "Forma de pagamento", value: "Plano gratuito (versão Free)" },
      ],
      notice:
        "Você está no plano gratuito. A assinatura paga ainda não está disponível nesta versão do aplicativo. Nenhum valor é cobrado da sua conta.",
      upgradeLabel: "Fazer upgrade",
      upgradeDisabledReason: UPGRADE_UNAVAILABLE_REASON,
      manageMessage:
        "Você está utilizando a versão Free do Nomeia. Não há assinatura paga ativa para gerenciar.",
      mentorAiText,
    }
  }

  const periodEndDate = clean(record.renewalDate) ?? clean(record.nextPayment)
  const amount = clean(record.amount) ?? "—"
  const paymentMethod = clean(record.paymentMethod) ?? "—"
  // planName não é nulo aqui: status pago só ocorre com plano não gratuito.
  const planLabel = planName as string

  if (status === "ativo") {
    return {
      status,
      isFree: false,
      isPaid: true,
      planLabel,
      statusLabel: "Assinatura ativa",
      badgeVariant: "success",
      cycleText: periodEndDate ? `Ciclo atual · Renova em ${periodEndDate}` : null,
      details: [
        { label: "Adesão", value: adhesionDate },
        { label: "Renovação", value: periodEndDate ?? "—" },
        { label: "Próximo pagamento", value: clean(record.nextPayment) ?? periodEndDate ?? "—" },
        { label: "Valor", value: amount },
        { label: "Forma de pagamento", value: paymentMethod },
      ],
      notice: null,
      upgradeLabel: "Alterar plano",
      upgradeDisabledReason:
        "Alteração de plano indisponível no momento: ainda não há como trocar de plano nesta versão do aplicativo.",
      manageMessage:
        "O gerenciamento da assinatura ainda não está disponível nesta versão do aplicativo.",
      mentorAiText,
    }
  }

  if (status === "cancelado") {
    return {
      status,
      isFree: false,
      isPaid: true,
      planLabel,
      statusLabel: "Assinatura cancelada",
      badgeVariant: "warning",
      cycleText: periodEndDate ? `Sem renovação · Acesso até ${periodEndDate}` : "Sem renovação",
      details: [
        { label: "Adesão", value: adhesionDate },
        { label: "Acesso até", value: periodEndDate ?? "—" },
        { label: "Próximo pagamento", value: "Sem renovação" },
        { label: "Valor", value: amount },
        { label: "Forma de pagamento", value: paymentMethod },
      ],
      notice:
        "Sua assinatura foi cancelada e não será renovada. Nenhum novo valor será cobrado.",
      upgradeLabel: "Reativar assinatura",
      upgradeDisabledReason: UPGRADE_UNAVAILABLE_REASON,
      manageMessage:
        "Sua assinatura está cancelada. O gerenciamento da assinatura ainda não está disponível nesta versão do aplicativo.",
      mentorAiText,
    }
  }

  return {
    status,
    isFree: false,
    isPaid: true,
    planLabel,
    statusLabel: "Assinatura expirada",
    badgeVariant: "destructive",
    cycleText: periodEndDate ? `Ciclo encerrado · Venceu em ${periodEndDate}` : "Ciclo encerrado",
    details: [
      { label: "Adesão", value: adhesionDate },
      { label: "Vencimento", value: periodEndDate ?? "—" },
      { label: "Próximo pagamento", value: "Sem renovação" },
      { label: "Valor", value: amount },
      { label: "Forma de pagamento", value: paymentMethod },
    ],
    notice: "Sua assinatura expirou e não está ativa. Nenhum novo valor será cobrado.",
    upgradeLabel: "Reativar assinatura",
    upgradeDisabledReason: UPGRADE_UNAVAILABLE_REASON,
    manageMessage:
      "Sua assinatura está expirada. O gerenciamento da assinatura ainda não está disponível nesta versão do aplicativo.",
    mentorAiText,
  }
}
