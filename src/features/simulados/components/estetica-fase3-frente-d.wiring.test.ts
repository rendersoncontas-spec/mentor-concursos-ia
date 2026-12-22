import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

/**
 * Fase 3 da estética — Frente D (conquistas, simulados, subscription,
 * profile, study-session, study-plan, importacao, topic-catalog,
 * onboarding, auth, mentor-ai): plurais com contagem 1, decimais pt-BR,
 * piso de fonte (11px metadado / 12px conteúdo), title em truncate e
 * redução de vazios grandes. Padrão wiring: lê a fonte e trava o texto.
 */

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8")
}

const conquistas = readSource("src/features/conquistas/components/conquistas-view.tsx")
const simulados = readSource("src/features/simulados/components/simulados-view.tsx")
const recordModal = readSource("src/features/simulados/components/simulado-record-modal.tsx")
const performance = readSource("src/features/simulados/components/study-performance-section.tsx")
const postSave = readSource("src/features/study-session/lib/post-save-confirmation.ts")
const importModal = readSource("src/features/importacao/components/import-history-modal.tsx")
const onboarding = readSource("src/features/onboarding/components/onboarding-wizard.tsx")
const mentorFeed = readSource("src/features/mentor-ai/components/mentor-feed.tsx")
const studyPlanWeek = readSource("src/features/study-plan/components/study-plan-week.tsx")

test("conquistas: Falta 1 dia / Faltam 2 dias (verbo e substantivo concordam)", () => {
  assert.ok(conquistas.includes('pluralWord(remaining, "Falta", "Faltam")'))
  assert.ok(conquistas.includes('pluralize(remaining, "dia", "dias")'))
  assert.ok(!conquistas.includes("Faltam ${remaining}"))
})

test("conquistas: 1 sessão matinal realizada / sessões matinais realizadas", () => {
  assert.ok(
    conquistas.includes(
      'pluralize(facts.morningSessions, "sessão matinal realizada", "sessões matinais realizadas")'
    )
  )
})

test("conquistas: percentual em pt-BR via formatPercent (vírgula, inteiro intacto)", () => {
  assert.ok(conquistas.includes('value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })'))
  assert.ok(conquistas.includes("formatPercent(facts.overallAccuracy)"))
})

test("simulados: leitor de tela ouve 1 acerto / 1 erro e badge 1 registro", () => {
  assert.ok(simulados.includes('pluralWord(r.totalCorrect, "acerto", "acertos")'))
  assert.ok(simulados.includes('pluralWord(r.totalWrong, "erro", "erros")'))
  assert.ok(simulados.includes('pluralize(filteredRecords.length, "registro", "registros")'))
})

test("simulados: tooltip do gráfico formata decimal com vírgula e trata null", () => {
  assert.ok(simulados.includes('p.accuracy === null ? "—"'))
  assert.ok(simulados.includes('p.accuracy.toLocaleString("pt-BR", { maximumFractionDigits: 1 })'))
})

test("registro de simulado: 1 ponto / 1,5 pontos e placeholder com vírgula", () => {
  assert.ok(recordModal.includes('pluralWord(Math.abs(computed.netScore), "ponto", "pontos")'))
  assert.ok(recordModal.includes('computed.netScore.toLocaleString("pt-BR", { maximumFractionDigits: 1 })'))
  assert.ok(recordModal.includes('placeholder="Ex: 72,5"'))
  assert.ok(!recordModal.includes('placeholder="Ex: 72.5"'))
})

test("desempenho: 1 sessão ficou fora / sessões ficaram; tempo não foi atribuído", () => {
  assert.ok(performance.includes('pluralize(report.invalidSessions, "sessão", "sessões")'))
  assert.ok(performance.includes('pluralWord(report.invalidSessions, "ficou", "ficaram")'))
  assert.ok(performance.includes("de estudo sem matéria não foi atribuído"))
})

test("pós-salvamento: 1 questão · 1 acerto (0/2 no plural)", () => {
  assert.ok(postSave.includes('pluralize(summary.questionsAnswered, "questão", "questões")'))
  assert.ok(postSave.includes('pluralize(summary.questionsCorrect, "acerto", "acertos")'))
})

test("importação: 1 registro encontrado / 1 matéria identificada", () => {
  assert.ok(importModal.includes('pluralize(parsedReport.totalRows, "registro encontrado", "registros encontrados")'))
  assert.ok(importModal.includes('pluralize(parsedReport.subjects.length, "matéria identificada", "matérias identificadas")'))
  assert.ok(importModal.includes('pluralize(importableRecords.length, "registro", "registros")'))
})

test("importação: Será adicionado 1 novo registro; 1 não entra / 2 não entram", () => {
  assert.ok(importModal.includes('pluralWord(preview.newCount, "Será adicionado", "Serão adicionados")'))
  assert.ok(importModal.includes('pluralize(preview.newCount, "novo registro", "novos registros")'))
  assert.ok(importModal.includes('pluralWord(preview.ignoredCount, "não entra", "não entram")'))
  assert.ok(importModal.includes('pluralWord(preview.duplicateCount, "será ignorado", "serão ignorados")'))
})

test("decimal pt-BR: 72.5 vira 72,5 e inteiro continua inteiro", () => {
  const format = (value: number) =>
    value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
  assert.equal(format(72.5), "72,5")
  assert.equal(format(80), "80")
  assert.equal(format(1.5), "1,5")
  assert.equal(format(0), "0")
})

test("piso de fonte: nenhum texto abaixo de 11px na partição da Frente D", () => {
  const folders = [
    "conquistas",
    "simulados",
    "subscription",
    "profile",
    "study-session",
    "study-plan",
    "importacao",
    "topic-catalog",
    "onboarding",
    "auth",
    "mentor-ai",
  ]
  const tinyClass = "text-[" + "10px]"
  const tinyStyle = "fontSize: " + "10"
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
        const source = fs.readFileSync(full, "utf8")
        if (source.includes(tinyClass) || source.includes(tinyStyle)) offenders.push(full)
      }
    }
  }
  for (const folder of folders) {
    walk(path.join(process.cwd(), "src/features", folder))
  }
  assert.deepEqual(offenders, [])
})

test("onboarding: popover não estoura em tela de 320px", () => {
  assert.ok(onboarding.includes("w-[min(320px,calc(100vw-2rem))] sm:w-[400px]"))
})

test("truncate com title onde o nome some no mobile", () => {
  assert.ok(studyPlanWeek.includes("title={item.discipline.name}"))
  assert.ok(importModal.includes("title={subject.name}"))
})

test("vazios reduzidos sem baixar dos tokens: mentor e importação", () => {
  assert.ok(mentorFeed.includes('className="space-y-8"'))
  assert.ok(!mentorFeed.includes('className="space-y-12"'))
  assert.ok(importModal.includes("py-8 flex flex-col items-center justify-center gap-3"))
  // Fase 2 (conquistas): o vazio usa o EmptyState do projeto (que já traz
  // o respiro padrão), sem bloco solto com py-12 na tela.
  assert.ok(conquistas.includes("<EmptyState"))
  assert.ok(conquistas.includes('title="Nenhuma conquista encontrada"'))
})
