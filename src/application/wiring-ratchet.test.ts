import assert from "node:assert/strict"
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"

// Fase 4 (qualidade, 25/12/2026) — ratchet de wiring textual.
//
// O projeto tem muitos testes *.wiring.test.ts que leem o código-fonte e
// travam texto/classe/ligação. Boa parte é justificada (sem harness de
// renderização, a garantia mora em componente/action que depende de
// Supabase), mas wiring novo virou reflexo: cada ajuste visual ganhava um
// teste textual que quebra no próximo ajuste sem proteger comportamento.
//
// Congelamento: os 87 arquivos abaixo são o teto histórico (88 até
// 26/12/2026, quando study-group-actions.wiring saiu: a action alvo não
// tinha nenhum importador no app). Wiring novo
// só entra em NOVOS_COM_MOTIVO, com motivo próprio explicando por que a
// garantia não dá para testar por comportamento (função pura, action com
// mock ou E2E). Sem motivo registrado, este teste falha. Ao converter ou
// remover um wiring histórico, apague a linha da allowlist na mesma
// mudança — entrada obsoleta também falha, para o teto só descer.
// Política completa: docs/qualidade-e-testes.md.

const TETO_HISTORICO = 87

const HISTORICOS: readonly string[] = [
  "src/application/study-plan/a0-single-active-plan-order.wiring.test.ts",
  "src/application/study-plan/a1-plan-scope-adherence.wiring.test.ts",
  "src/application/library/a2-frente5-biblioteca.wiring.test.ts",
  "src/application/email/a3-email-profile-security.wiring.test.ts",
  "src/features/statistics/lib/a4-frente3-vazios.wiring.test.ts",
  "src/application/achievements/achievements-timezone.wiring.test.ts",
  "src/application/study-plan/replan/adaptive-replan-fase2d.wiring.test.ts",
  "src/application/admin/admin-security-a1-1.wiring.test.ts",
  "src/application/profile/avatar-upload-validation.wiring.test.ts",
  "src/infrastructure/database/banco-vivo-altos.wiring.test.ts",
  "src/application/close-block-manually.wiring.test.ts",
  "src/application/study-cycle/conclude-cycle-round.wiring.test.ts",
  "src/application/concurrency-guarantees.wiring.test.ts",
  "src/application/concursos/concurso-catalog.wiring.test.ts",
  "src/features/dashboard/components/dashboard-add-study-button.wiring.test.ts",
  "src/application/dashboard/dashboard-data-issues.wiring.test.ts",
  "src/features/dashboard/components/dashboard-estetica-fase3-frente-a.wiring.test.ts",
  "src/features/dashboard/components/dashboard-frase-inteira.wiring.test.ts",
  "src/features/dashboard/components/dashboard-grade-largura-real.wiring.test.ts",
  "src/features/dashboard/components/dashboard-home-compacta.wiring.test.ts",
  "src/features/dashboard/components/dashboard-home-compacta2-frente-a.wiring.test.ts",
  "src/features/dashboard/components/dashboard-resize-vizinhos.wiring.test.ts",
  "src/features/dashboard/components/dashboard-widgets-data-issues-i9.wiring.test.ts",
  "src/features/dashboard/components/dashboard-widgets-data-issues.wiring.test.ts",
  "src/infrastructure/database/discipline-canonical-migration.wiring.test.ts",
  "src/application/disciplines/discipline-scoped-rename.wiring.test.ts",
  "src/application/admin/effective-user-mutation-audit.wiring.test.ts",
  "src/components/ui/estetica-a4-frente-toque.wiring.test.ts",
  "src/components/layout/estetica-fase1-frente-a.wiring.test.ts",
  "src/features/history/components/estetica-fase1-frente-b-mobile.wiring.test.ts",
  "src/application/estetica-fase2-fechamento.wiring.test.ts",
  "src/application/estetica-fase2-frente-a.wiring.test.ts",
  "src/application/estetica-fase2-frente-b.wiring.test.ts",
  "src/application/estetica-fase2-frente-c.wiring.test.ts",
  "src/features/history/components/estetica-fase3-frente-b-texto.wiring.test.ts",
  "src/features/statistics/lib/estetica-fase3-frente-c.wiring.test.ts",
  "src/features/simulados/components/estetica-fase3-frente-d.wiring.test.ts",
  "src/features/statistics/lib/estetica-fase3-frente-e.wiring.test.ts",
  "src/application/dashboard/exam-countdown-timezone.wiring.test.ts",
  "src/infrastructure/database/fase1-seguranca-banco.wiring.test.ts",
  "src/application/concursos/fase2b-concurso-ativo-atomico.wiring.test.ts",
  "src/application/study-plan/fase2b-plano-disciplina-ciclo.wiring.test.ts",
  "src/application/study-history/fase2b-sessao-idempotente.wiring.test.ts",
  "src/features/simulados/components/fase3b-simulados-view.wiring.test.ts",
  "src/features/study-session/components/finalize-session-reentrancy.wiring.test.ts",
  "src/application/study-plan/generate-study-plan-effective-user.wiring.test.ts",
  "src/infrastructure/database/get-global-ranking-privacy.wiring.test.ts",
  "src/application/study-analytics/get-recent-study-history-effective-user.wiring.test.ts",
  "src/features/auth/components/google-auth.wiring.test.ts",
  "src/application/auth/google-oauth-callback-error-classification.wiring.test.ts",
  "src/application/import-history/import-concurrency-conflict-handling.wiring.test.ts",
  "src/features/study-cycle/components/intelligent-cycle-widget-continue-cycle.wiring.test.ts",
  "src/features/study-cycle/components/intelligent-cycle-widget-dashboard-refresh.wiring.test.ts",
  "src/application/study-history/manual-entry-unlimited-per-day.wiring.test.ts",
  "src/application/study-plan/p1-2-planejamento-closure.wiring.test.ts",
  "src/application/study-plan/p1-5-consolidation.wiring.test.ts",
  "src/application/study-plan/p1-6-1-fixes.wiring.test.ts",
  "src/application/profile/p2-item14-account-settings.wiring.test.ts",
  "src/application/library/p2-item15-library-edit.wiring.test.ts",
  "src/components/layout/p3-item17-menu-replanejar.wiring.test.ts",
  "src/application/performance-audit.wiring.test.ts",
  "src/application/performance-fase-f.wiring.test.ts",
  "src/application/performance-fase-f1.wiring.test.ts",
  "src/application/study-plan/plan-lifecycle-revalidation.wiring.test.ts",
  "src/features/planejamento/components/planning-view-remove-guard.wiring.test.ts",
  "src/features/planejamento/components/planning-wizard-open-state.wiring.test.ts",
  "src/infrastructure/database/public-study-stats-privacy.wiring.test.ts",
  "src/application/study-analytics/ranking-metadata-cast.wiring.test.ts",
  "src/application/ranking/ranking-podium-avatar.wiring.test.ts",
  "src/application/ranking/ranking-sql-a1.wiring.test.ts",
  "src/application/study-analytics/ranking-timezone.wiring.test.ts",
  "src/application/review-engine/review-auto-generation.wiring.test.ts",
  "src/application/review-engine/review-finalize-idempotency.wiring.test.ts",
  "src/application/review-engine/review-finalize-statistics-cache.wiring.test.ts",
  "src/application/review-engine/review-study-history-d4.wiring.test.ts",
  "src/infrastructure/database/schema-rls-hardening.wiring.test.ts",
  "src/application/security-ownership.wiring.test.ts",
  "src/features/simulados/components/simulado-record-modal-weighted.wiring.test.ts",
  "src/features/simulados/components/simulados-view-weighted.wiring.test.ts",
  "src/application/statistics-cache-invalidation.wiring.test.ts",
  "src/infrastructure/database/study-groups-rls.wiring.test.ts",
  "src/components/study/study-header-control.wiring.test.ts",
  "src/application/study-history/study-history.cycle-sync.wiring.test.ts",
  "src/features/study-plan/components/study-plan-week.wiring.test.ts",
  "src/features/study-session/components/study-provider-context-split.wiring.test.ts",
  "src/features/study-session/components/study-register-modal-cycle-prefill.wiring.test.ts",
  "src/features/importacao/lib/xlsx-official-dependency.wiring.test.ts",
]

// Wiring criado depois do congelamento. Formato obrigatório:
//   { arquivo: "src/.../x.wiring.test.ts", motivo: "por que comportamento não cobre" }
const NOVOS_COM_MOTIVO: readonly { arquivo: string; motivo: string }[] = [
  {
    arquivo: "src/components/toast-rapido-nao-bloqueante.wiring.test.ts",
    motivo:
      "duração do Toaster central e pointer-events do toast no globals.css " +
      "são configuração/CSS global sem função pura nem harness de renderização " +
      "para testar por comportamento; regressão voltaria a segurar o clique " +
      "de pausar/resetar (28/12/2026)",
  },
  {
    arquivo: "src/components/layout/auditoria-visual-a-20261229.wiring.test.ts",
    motivo:
      "auditoria visual frente A (29/12/2026): dvh nas telas globais, toast " +
      "dentro da viewport, altura/toque dos formulários públicos e foco do " +
      "drawer/menu são classes, CSS global e JSX sem harness de renderização " +
      "para testar por comportamento; regressão voltaria a estourar a tela " +
      "no celular ou a duplicar o h1 do auth",
  },
  {
    arquivo: "src/features/statistics/lib/visual-frente-b-20261229.wiring.test.ts",
    motivo:
      "auditoria visual frente B (29/12/2026): densidade, toque mínimo, " +
      "números tabulares e truncamento de dashboard/Estatísticas/calendário/" +
      "ranking/conquistas são classes em JSX sem harness de renderização " +
      "para testar por comportamento; também trava decisões do dono " +
      "(calendário sem % na célula, meta do dia oculta sem ciclo/plano)",
  },
  {
    arquivo: "src/features/planejamento/components/visual-frente-c-20261229.wiring.test.ts",
    motivo:
      "auditoria visual frente C (29/12/2026): fonte anti-zoom dos inputs, " +
      "tetos de modal em dvh, toque mínimo e operabilidade por teclado/aria " +
      "de modais, planejamento, simulados e biblioteca são classes e " +
      "atributos em JSX sem harness de renderização para testar por " +
      "comportamento",
  },
  {
    arquivo: "src/components/layout/botao-registrar-balao-20261230.wiring.test.ts",
    motivo:
      "botão Registrar só ícone (30/12/2026): balão circular de 52px sem " +
      "texto visível, rótulo acessível e separação do bloco de notas são " +
      "classes e atributos em JSX sem harness de renderização para testar " +
      "por comportamento; regressão devolveria o texto ou o toque pequeno",
  },
  {
    arquivo:
      "src/components/layout/header-sem-hamburguer-mobile-20261230.wiring.test.ts",
    motivo:
      "header sem hambúrguer no celular (30/12/2026): ausência do botão " +
      "duplicado, Menu da barra inferior como único abridor do drawer " +
      "(aria-expanded/controls, foco) e tetos de largura do seletor de " +
      "matéria são JSX e classes sem harness de renderização para testar " +
      "por comportamento; regressão devolveria o ícone duplicado ou " +
      "encolheria o seletor",
  },
  {
    arquivo:
      "src/features/dashboard/components/data-prova-cadastrar-20261230.wiring.test.ts",
    motivo:
      "cartão Data da prova com ação (30/12/2026): botão de cadastrar no " +
      "estado vazio, editar com prova cadastrada e abertura do modal por " +
      "evento global são JSX e ligação entre componentes sem harness de " +
      "renderização para testar por comportamento; regressão devolveria " +
      "o cartão vazio sem saída",
  },
  {
    arquivo:
      "src/features/statistics/lib/desempenho-disciplina-compacto-20261230.wiring.test.ts",
    motivo:
      "desempenho por disciplina compacto (30/12/2026): grade apertada, " +
      "tendência curta numa linha, linhas baixas, métricas do celular " +
      "numa linha e badge curto são classes e JSX sem harness de " +
      "renderização para testar por comportamento (o rótulo curto em si " +
      "tem teste de comportamento); regressão devolveria a tabela larga " +
      "com a tendência quebrando em várias linhas",
  },
  {
    arquivo:
      "src/features/statistics/lib/eu-x-eu-compacto-20261230.wiring.test.ts",
    motivo:
      "Eu × Eu compacto (30/12/2026): grade responsiva sem largura " +
      "mínima nem rolagem horizontal, comparação curta com explicação " +
      "no title, colunas completas, linhas baixas e métricas do celular " +
      "em grade de 4 são classes e JSX sem harness de renderização para " +
      "testar por comportamento (o rótulo curto do delta tem teste de " +
      "comportamento); regressão devolveria a tabela cortada à direita " +
      "com a descrição quebrando em várias linhas",
  },
  {
    arquivo: "src/app/apk-sem-zoom-20261229.wiring.test.ts",
    motivo:
      "comportamento de APK (29/12/2026): viewport sem zoom " +
      "(maximumScale/userScalable), touch-action sem gesto de zoom no " +
      "globals.css e manifest standalone são configuração do Next, CSS " +
      "global e manifest sem função pura nem harness de renderização para " +
      "testar por comportamento; regressão devolveria o zoom no celular",
  },
]

function findWiring(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) findWiring(full, out)
    else if (name.endsWith(".wiring.test.ts")) out.push(full.split("\\").join("/"))
  }
  return out
}

describe("ratchet de wiring textual (fase 4)", () => {
  const found = findWiring("src").sort()
  const allowed = new Set([...HISTORICOS, ...NOVOS_COM_MOTIVO.map((n) => n.arquivo)])

  it("nenhum wiring novo sem motivo registrado na allowlist", () => {
    const unregistered = found.filter((f) => !allowed.has(f))
    assert.deepEqual(
      unregistered,
      [],
      "Wiring textual novo congelado. Prefira teste de comportamento; " +
        "se a garantia só der para travar no texto, registre o arquivo " +
        "em NOVOS_COM_MOTIVO (src/application/wiring-ratchet.test.ts) " +
        "com o motivo:\n" +
        unregistered.join("\n"),
    )
  })

  it("total de wiring não passa do teto histórico + novos justificados", () => {
    assert.ok(
      found.length <= TETO_HISTORICO + NOVOS_COM_MOTIVO.length,
      `wiring: ${found.length} arquivo(s), teto ${TETO_HISTORICO} + ${NOVOS_COM_MOTIVO.length} justificado(s)`,
    )
  })

  it("allowlist sem entrada obsoleta nem duplicada (o teto só desce)", () => {
    const stale = [...allowed].filter((f) => !found.includes(f)).sort()
    assert.deepEqual(
      stale,
      [],
      "Entrada(s) da allowlist sem arquivo correspondente — remova da " +
        "allowlist para baixar o teto:\n" +
        stale.join("\n"),
    )
    assert.equal(new Set(HISTORICOS).size, HISTORICOS.length, "histórico duplicado")
    assert.equal(HISTORICOS.length, TETO_HISTORICO, "atualize TETO_HISTORICO ao baixar o teto")
  })

  it("todo wiring novo tem motivo próprio e específico", () => {
    for (const novo of NOVOS_COM_MOTIVO) {
      assert.ok(
        novo.motivo.trim().length >= 30,
        `${novo.arquivo}: motivo curto demais — explique por que comportamento/E2E não cobre`,
      )
      assert.ok(
        !HISTORICOS.includes(novo.arquivo),
        `${novo.arquivo} já é histórico; não duplique em NOVOS_COM_MOTIVO`,
      )
    }
  })
})
