import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { mergeTopicsForPersistence, parseMainStudySource } from "./edital-topics"
import {
  isMainStudySourceCorrupted,
  MAIN_STUDY_SOURCE_CONFLICT_ERROR,
  mutateMainStudySourceCas,
} from "./main-study-source-cas"

/**
 * A2 (Frente 3) — customEdital sem lost update.
 *
 * A loja falsa reproduz a semântica do UPDATE CAS no Postgres: só grava
 * se o valor atual ainda for o lido; senão afeta 0 linhas. A "outra aba"
 * grava entre a leitura e a escrita da primeira tentativa.
 */
function fakeStore(initial: string | null) {
  const store = {
    raw: initial as string | null,
    writeAttempts: 0,
    /** Executado antes de cada escrita CAS (simula a outra aba). */
    beforeWrite: null as null | ((attempt: number) => void),
  }
  const deps = {
    read: async () => ({ row: { main_study_source: store.raw } }),
    write: async (args: { rawRead: string | null; nextRaw: string }) => {
      store.writeAttempts += 1
      store.beforeWrite?.(store.writeAttempts)
      if (store.raw !== args.rawRead) return { rows: 0 }
      store.raw = args.nextRaw
      return { rows: 1 }
    },
  }
  return { store, deps }
}

const topic = (id: string, title: string) => ({
  id,
  number: 1,
  title,
  correct: 0,
  wrong: 0,
  questions: 0,
  accuracy: 0,
  lastStudy: null,
  studyCount: 0,
  link: null,
})

describe("main-study-source CAS (A2 Frente 3)", () => {
  it("conflito entre abas não perde a outra mudança (meta + outra disciplina)", async () => {
    const initial = JSON.stringify({
      examName: "PRF",
      banca: "Cebraspe",
      customEdital: { d1: [topic("t1", "Constitucional I")] },
    })
    const { store, deps } = fakeStore(initial)
    // Outra aba: muda a banca e adiciona tópico em OUTRA disciplina (d2)
    // entre a nossa leitura e a nossa escrita.
    store.beforeWrite = (attempt) => {
      if (attempt !== 1) return
      const other = JSON.parse(store.raw as string)
      other.banca = "FGV"
      other.customEdital.d2 = [topic("t9", "Português I")]
      store.raw = JSON.stringify(other)
    }

    const outcome = await mutateMainStudySourceCas({
      ...deps,
      mutate: ({ parsed }) => {
        const customEdital = { ...parsed.customEdital }
        customEdital["d1"] = mergeTopicsForPersistence(customEdital["d1"] ?? [], [
          { id: "t1", title: "Constitucional I" },
          { id: "t2", title: "Constitucional II" },
        ])
        return { kind: "write" as const, meta: { ...parsed.meta, customEdital }, result: null }
      },
    })

    assert.equal(outcome.status, "ok")
    assert.equal(store.writeAttempts, 2)
    const final = parseMainStudySource(store.raw)
    assert.equal(final.valid, true)
    // Nossa mudança entrou…
    assert.deepEqual(
      final.customEdital["d1"]?.map((t) => t.title),
      ["Constitucional I", "Constitucional II"],
    )
    // …sem apagar a da outra aba (meta e disciplina d2).
    assert.equal(final.meta["banca"], "FGV")
    assert.deepEqual(
      final.customEdital["d2"]?.map((t) => t.title),
      ["Português I"],
    )
  })

  it("JSON corrompido bloqueia a escrita e preserva o original intacto", async () => {
    for (const corrupted of ["{ isso não é json", "[]", '"texto solto"', "42"]) {
      const { store, deps } = fakeStore(corrupted)
      const outcome = await mutateMainStudySourceCas({
        ...deps,
        mutate: ({ parsed }) => ({
          kind: "write" as const,
          meta: { ...parsed.meta, customEdital: {} },
          result: null,
        }),
      })
      assert.equal(outcome.status, "corrupted", corrupted)
      assert.equal(store.writeAttempts, 0, corrupted)
      assert.equal(store.raw, corrupted)
      assert.equal(isMainStudySourceCorrupted(corrupted), true)
    }
    // Vazio/null NÃO é corrompido: concurso novo pode gravar.
    assert.equal(isMainStudySourceCorrupted(null), false)
    assert.equal(isMainStudySourceCorrupted(""), false)
    assert.equal(isMainStudySourceCorrupted('{"customEdital":{}}'), false)
  })

  it("conflito persistente vira erro honesto e nunca sobrescreve a outra aba", async () => {
    const { store, deps } = fakeStore(JSON.stringify({ examName: "PRF", customEdital: {} }))
    store.beforeWrite = (attempt) => {
      const other = JSON.parse(store.raw as string)
      other.examName = `Outra aba ${attempt}`
      store.raw = JSON.stringify(other)
    }
    const outcome = await mutateMainStudySourceCas({
      ...deps,
      mutate: ({ parsed }) => ({
        kind: "write" as const,
        meta: { ...parsed.meta, examName: "Nossa aba" },
        result: null,
      }),
    })
    assert.equal(outcome.status, "conflict")
    assert.equal(store.writeAttempts, 3)
    assert.match(store.raw as string, /Outra aba 3/)
    assert.doesNotMatch(store.raw as string, /Nossa aba/)
    assert.match(MAIN_STUDY_SOURCE_CONFLICT_ERROR, /outra aba/)
    assert.match(MAIN_STUDY_SOURCE_CONFLICT_ERROR, /Recarregue/)
  })

  it("valor null também é CAS: outra aba que grava primeiro é preservada", async () => {
    const { store, deps } = fakeStore(null)
    store.beforeWrite = (attempt) => {
      if (attempt !== 1) return
      store.raw = JSON.stringify({ examName: "Da outra aba", customEdital: {} })
    }
    const outcome = await mutateMainStudySourceCas({
      ...deps,
      mutate: ({ parsed }) => ({
        kind: "write" as const,
        meta: { ...parsed.meta, archived: false },
        result: null,
      }),
    })
    assert.equal(outcome.status, "ok")
    const final = parseMainStudySource(store.raw)
    assert.equal(final.meta["examName"], "Da outra aba")
    assert.equal(final.meta["archived"], false)
  })

  it("sucesso exige linha afetada; rejeição da mutação não grava", async () => {
    const { store, deps } = fakeStore(JSON.stringify({ customEdital: {} }))
    const rejected = await mutateMainStudySourceCas({
      ...deps,
      mutate: () => ({ kind: "error" as const, error: "Tópico não encontrado." }),
    })
    assert.equal(rejected.status, "rejected")
    assert.equal(store.writeAttempts, 0)

    const missing = await mutateMainStudySourceCas({
      read: async () => ({ row: null }),
      write: deps.write,
      mutate: ({ parsed }) => ({
        kind: "write" as const,
        meta: { ...parsed.meta },
        result: null,
      }),
    })
    assert.equal(missing.status, "not-found")
    assert.equal(store.writeAttempts, 0)
  })
})

describe("wiring: toda escrita de customEdital/meta passa pelo CAS", () => {
  const editalAction = readFileSync("src/application/edital/edital.action.ts", "utf8")
  const concursoAction = readFileSync("src/application/concursos/concurso.action.ts", "utf8")
  const importAction = readFileSync("src/features/edital-importer/actions.ts", "utf8")
  const cas = readFileSync("src/application/edital/main-study-source-cas.ts", "utf8")

  it("helper condiciona o UPDATE ao valor lido e exige linha afetada", () => {
    assert.match(cas, /\.eq\("main_study_source", args\.rawRead\)/)
    assert.match(cas, /\.is\("main_study_source", null\)/)
    assert.match(cas, /conditioned\.select\("id"\)/)
    assert.match(cas, /if \(!parsed\.valid\) return \{ status: "corrupted" \}/)
  })

  it("actions de tópicos (salvar x2 + remover) usam o CAS, sem update direto", () => {
    const calls = editalAction.match(/mutateMainStudySourceCas\(\{/g) ?? []
    assert.equal(calls.length, 3)
    assert.doesNotMatch(editalAction, /\.update\(\{ main_study_source:/)
    // Lista inteira da disciplina: se a outra aba mexeu nela, erro honesto.
    assert.match(editalAction, /baselineTopics/)
    assert.match(editalAction, /MAIN_STUDY_SOURCE_CORRUPTED_ERROR/)
  })

  it("meta do concurso (editar/ativar/arquivar) usa o CAS, sem update direto do JSON", () => {
    const calls = concursoAction.match(/mutateMainStudySourceCas\(\{/g) ?? []
    assert.equal(calls.length, 3)
    assert.doesNotMatch(concursoAction, /main_study_source: JSON\.stringify\(mergedMeta\)/)
    assert.doesNotMatch(concursoAction, /main_study_source: JSON\.stringify\(updatedMeta\)/)
    // Duplicar e ativar pré-checam corrompido (parseMeta -> {} não grava).
    const corruptedChecks = concursoAction.match(/isMainStudySourceCorrupted\(/g) ?? []
    assert.ok(corruptedChecks.length >= 2)
    // Toggle de arquivar memoriza a intenção (retry não inverte de novo).
    assert.match(concursoAction, /intendedArchived/)
  })

  it("importação pré-checa corrompido e a migration trava a linha na RPC", () => {
    assert.match(importAction, /isMainStudySourceCorrupted\(target\.main_study_source\)/)
    assert.match(importAction, /a2_main_study_source_corrupted/)
    const migration = readFileSync(
      "supabase/migrations/20261222_a2_edital_import_cas.sql",
      "utf8",
    )
    assert.match(migration, /FOR UPDATE/)
    assert.match(migration, /a2_main_study_source_corrupted/)
    assert.match(migration, /GET DIAGNOSTICS v_rows = ROW_COUNT/)
    assert.doesNotMatch(migration, /v_meta := '\{\}'::jsonb;\s*\n\s*END;/)
  })
})
