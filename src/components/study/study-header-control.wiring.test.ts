import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

/**
 * Wiring do item 5 da P1 (botão "Iniciar estudo" do topo).
 *
 * Sem @testing-library/react no projeto, a verificação é estrutural sobre o
 * texto-fonte: o botão precisa consultar plano+ciclo, mostrar motivo com
 * ação clicável quando bloqueado, indicar carregamento sem parecer
 * desabilitado e nunca usar o atributo `disabled` (que esconderia o
 * tooltip e o motivo — a queixa original da auditoria).
 */
function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf-8")
}

describe("study-header-control: botão do topo ligado ao plano/ciclo", () => {
  const control = readSource("src/components/study/study-header-control.tsx")
  const hook = readSource("src/features/study-cycle/hooks/use-active-cycle-target.ts")
  const planAction = readSource(
    "src/application/study-plan/get-header-plan-overview.action.ts",
  )

  it("alvo padrão é a etapa do planejamento e, sem plano, a do ciclo", () => {
    assert.match(
      control,
      /selectedId \?\? planTarget\?\.disciplineId \?\? cycleTarget\?\.disciplineId/,
    )
  })

  it("clique reconsulta plano/ciclo antes de decidir e bloqueado tem ação clicável", () => {
    assert.ok(control.includes("const fresh = await refreshTargets()"))
    assert.ok(control.includes("actionLabel"))
    assert.ok(control.includes("router.push(decision.actionHref)"))
  })

  it("botão nunca fica disabled sem explicação; carregamento mostra spinner", () => {
    assert.ok(!/(?<!aria-)disabled=\{/.test(control.split("handleOpenCentral")[0] ?? ""))
    assert.ok(control.includes("Loader2"))
    assert.ok(control.includes("Carregando etapa atual..."))
    assert.ok(control.includes("HEADER_NO_STEP_REASON"))
    assert.ok(control.includes("HEADER_LOAD_ERROR_REASON"))
  })

  it("escolha manual é consumida ao iniciar, voltando para a etapa atual", () => {
    assert.ok(control.includes("setSelectedId(null)"))
  })

  it("hook consulta plano e ciclo, reconsulta ao navegar e preserva alvo em erro", () => {
    assert.ok(hook.includes("getHeaderPlanOverviewAction()"))
    assert.ok(hook.includes("getActiveCycleAction()"))
    assert.ok(hook.includes("usePathname()"))
    assert.ok(hook.includes("previous.planTarget"))
    assert.ok(hook.includes("previous.cycleTarget"))
  })

  it("plano do topo respeita o escopo do concurso ativo (data-scope via getCycleOverviewData)", () => {
    assert.ok(planAction.includes("getCycleOverviewData(supabase, userId)"))
    assert.ok(planAction.includes("getEffectiveUserId(supabase)"))
  })
})
