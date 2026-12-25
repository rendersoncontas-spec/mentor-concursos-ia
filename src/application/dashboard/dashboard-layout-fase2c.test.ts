import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import type { WidgetConfigItem } from "../../domain/dashboard/dashboard.types"
import {
  dashboardLayoutVersion,
  decideDashboardLayoutLoad,
  diffWidgetLayoutChanges,
  isMissingDashboardLayoutFunctionError,
  isMissingDashboardLayoutTableError,
  mergeDashboardLayoutPreferences,
  removeDashboardLayoutPreference,
  resizeWidgetLayout,
} from "../../domain/dashboard/dashboard-widget-layout"

/**
 * Fase 2C (item 5) — layout de widgets: erro de leitura não vira vazio
 * nem sobrescreve o layout real; dual-write sem apagar alteração
 * concorrente nem preferência de privacidade.
 */
const layout: WidgetConfigItem[] = [
  { widget_id: "questoes", position_order: 9, col_span: 1, visible: true },
  { widget_id: "ranking", position_order: 10, col_span: 2, visible: true },
]

describe("erro de leitura do layout (fase 2C item 5)", () => {
  it("erro na tabela é erro, nunca fallback para profiles/padrão", () => {
    assert.deepEqual(
      decideDashboardLayoutLoad({
        tableError: { code: "57014", message: "statement timeout" },
        tableRowCount: 0,
        profilesError: null,
        profilesLayoutCount: 16,
      }),
      { kind: "error", reason: "table-read" },
    )
  })

  it("erro em profiles (tabela vazia) é erro, nunca layout padrão", () => {
    assert.deepEqual(
      decideDashboardLayoutLoad({
        tableError: null,
        tableRowCount: 0,
        profilesError: { code: "57014", message: "statement timeout" },
        profilesLayoutCount: null,
      }),
      { kind: "error", reason: "profiles-read" },
    )
  })

  it("só tabela ausente/vazia desce para profiles; só sem layout desce para padrão", () => {
    assert.equal(
      isMissingDashboardLayoutTableError({ code: "PGRST205", message: "schema cache" }),
      true,
    )
    assert.deepEqual(
      decideDashboardLayoutLoad({
        tableError: { code: "42P01", message: "relation does not exist" },
        tableRowCount: 0,
        profilesError: null,
        profilesLayoutCount: 3,
      }),
      { kind: "profiles" },
    )
    assert.deepEqual(
      decideDashboardLayoutLoad({
        tableError: null,
        tableRowCount: 0,
        profilesError: null,
        profilesLayoutCount: null,
      }),
      { kind: "default" },
    )
    assert.deepEqual(
      decideDashboardLayoutLoad({
        tableError: null,
        tableRowCount: 2,
        profilesError: { code: "x" },
        profilesLayoutCount: null,
      }),
      { kind: "table" },
    )
  })

  it("RPC ausente é detectada para o fallback legado (e só ela)", () => {
    assert.equal(
      isMissingDashboardLayoutFunctionError({ code: "PGRST202", message: "schema cache" }),
      true,
    )
    assert.equal(
      isMissingDashboardLayoutFunctionError({ code: "40001", message: "dashboard_layout_conflict" }),
      false,
    )
  })
})

describe("versão e expected do layout (fase 2C item 5)", () => {
  it("versão muda com ordem, tamanho e visibilidade", () => {
    const base = dashboardLayoutVersion(layout)
    assert.equal(dashboardLayoutVersion([...layout].reverse()), base, "ordem do array não importa, position_order sim")
    assert.notEqual(dashboardLayoutVersion(resizeWidgetLayout(layout, "questoes", 3)), base)
    assert.notEqual(
      dashboardLayoutVersion(layout.map((item, i) => ({ ...item, position_order: 10 - i }))),
      base,
    )
    assert.notEqual(
      dashboardLayoutVersion(layout.map((item) => ({ ...item, visible: !item.visible }))),
      base,
    )
  })

  it("diff do modal carrega o valor esperado da tela para o servidor conferir", () => {
    const edited = resizeWidgetLayout(layout, "questoes", 3)
    assert.deepEqual(diffWidgetLayoutChanges(layout, edited), [
      { widget_id: "questoes", col_span: 3, expected_col_span: 1 },
    ])
  })
})

describe("merge de preferences sem apagar privacidade (fase 2C item 5)", () => {
  it("só dashboard_layout muda; outras chaves são preservadas", () => {
    const prefs = { ranking_public: false, theme: "dark", dashboard_layout: [{ widget_id: "velho" }] }
    const merged = mergeDashboardLayoutPreferences(prefs, [{ widget_id: "novo" }])
    assert.deepEqual(merged, {
      ranking_public: false,
      theme: "dark",
      dashboard_layout: [{ widget_id: "novo" }],
    })
    assert.deepEqual(removeDashboardLayoutPreference(prefs), {
      ranking_public: false,
      theme: "dark",
    })
  })

  it("preferences corrompidas não são apagadas para consertar", () => {
    assert.equal(mergeDashboardLayoutPreferences("lixo", []), null)
    assert.equal(mergeDashboardLayoutPreferences([1, 2], []), null)
    assert.equal(removeDashboardLayoutPreference("lixo"), null)
    assert.deepEqual(mergeDashboardLayoutPreferences(null, []), { dashboard_layout: [] })
  })
})

describe("wiring do layout (fase 2C item 5)", () => {
  const action = readFileSync("src/application/dashboard/dashboard-layout.action.ts", "utf8")
  const grid = readFileSync(
    "src/features/dashboard/components/dashboard-widgets-grid.tsx",
    "utf8",
  )
  const migration = readFileSync(
    "supabase/migrations/20261225_fase2c_edital_layout.sql",
    "utf8",
  )

  it("leitura com erro devolve vazio honesto e salvar recusa sem gravar", () => {
    assert.match(action, /loaded\.status === "error"/)
    assert.match(action, /success: false, data: \[\], error: LAYOUT_LOAD_ERROR/)
    const loadGuards = action.match(/current\.status === "error"/g) ?? []
    assert.equal(loadGuards.length, 2, "reorder + changes recusam com leitura falhada")
  })

  it("dual-write vai pela RPC atômica com CAS; conflito vira erro honesto", () => {
    assert.match(action, /save_dashboard_layout_atomic/)
    assert.match(action, /reset_dashboard_layout_atomic/)
    assert.match(action, /dashboard_layout_conflict/)
    assert.match(action, /LAYOUT_CONFLICT_ERROR/)
    assert.match(migration, /pg_advisory_xact_lock/)
    assert.match(migration, /dashboard_layout_conflict: table/)
    assert.match(migration, /dashboard_layout_conflict: profiles/)
    // Merge sobre a linha travada preservando as outras chaves.
    assert.match(migration, /coalesce\(v_prefs, '\{\}'::jsonb\)\s*\|\| jsonb_build_object\('dashboard_layout'/)
    assert.match(migration, /- 'dashboard_layout'/)
    // Reorder não reverte tamanho/visibilidade; changes não reverte ordem.
    assert.match(migration, /SET position_order = EXCLUDED\.position_order/)
    assert.match(migration, /SET col_span = EXCLUDED\.col_span,\s*\n\s*visible = EXCLUDED\.visible/)
  })

  it("grade manda a versão, bloqueia editar sem carga e avisa erro no reset", () => {
    assert.match(grid, /saveDashboardLayoutAction\(merged, layoutVersionRef\.current\)/)
    assert.match(grid, /layoutLoadFailed/)
    assert.match(grid, /toast\.error\(result\.error \|\| "Erro ao restaurar o layout\."\)/)
  })
})
