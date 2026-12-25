import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

/**
 * Wiring da tela do ranking (Fase 1 — ranking seguro, frente B).
 * Estes testes leem o código-fonte dos componentes para travar os
 * achados que teste de função pura não alcança: avatar sem leitura do
 * navegador, erro cru fora da tela, pódio na posição real, contexto
 * pessoal sem zero transitório e modal respeitando perfil privado.
 */
const view = readFileSync(
  new URL("./components/ranking-view.tsx", import.meta.url),
  "utf8",
)
const modal = readFileSync(
  new URL("./components/public-study-profile-modal.tsx", import.meta.url),
  "utf8",
)

describe("ranking-view — wiring seguro", () => {
  it("avatar não lê foto do navegador; foto só a do servidor", () => {
    assert.equal(view.includes("localStorage"), false)
    assert.equal(view.includes("mentor_user_avatar"), false)
    // Fase 3E: foto do servidor, mas genérica/silhueta cai para iniciais
    assert.match(view, /const avatarSrc = displayableAvatarUrl\(student\.avatar\)/)
    assert.match(view, /initialsForName\(cleanStudentName\(student\.name\)\)/)
  })

  it("erro cru não vai para a tela nem para o toast", () => {
    assert.equal(view.includes("err.message"), false)
    assert.equal(view.includes("setError(res.error)"), false)
    assert.doesNotMatch(view, /toast\.error\([^)]*\+/)
    assert.match(view, /toast\.error\(RANKING_LOAD_ERROR_MESSAGE\)/)
    assert.match(view, /setError\(RANKING_WINNERS_ERROR_MESSAGE\)/)
  })

  it("pódio usa os degraus de posição real, sem renumerar 1/2/3", () => {
    assert.match(view, /buildPodiumSlots\(rankedStudents\.slice\(0, 3\)\)/)
    assert.doesNotMatch(view, /<PodiumPedestal\s+rank=\{/)
    assert.match(view, /slot\.isChampion/)
    assert.match(view, /slot\.medalRank/)
  })

  it("contexto pessoal tem estado de carregamento/falha, sem zero falso", () => {
    assert.match(view, /personalStatus/)
    assert.match(view, /Carregando sua sequência…/)
    assert.match(view, /Carregando sua meta…/)
    assert.match(view, /Carregando sua constância…/)
    assert.match(view, /Não foi possível carregar/)
    assert.equal(view.includes("personal?.streak.consecutiveDays ?? 0"), false)
  })

  it("campeão da semana só ganha coroa se for o 1º real", () => {
    assert.match(view, /const isChampion = champion\.rank === 1/)
  })

  it("histórico de campeões: nome truncado com título e tempo sem quebrar", () => {
    const champions = view.slice(
      view.indexOf("Histórico de Campeões"),
      view.indexOf("function ordinalLabelFor"),
    )
    // 1º, 2º/3º e lista (4º+) usam o mesmo tamanho/peso de nome (fase 3E:
    // a lista buscada passou a ser renderizada), com title completo
    assert.equal(
      champions.match(/truncate text-sm font-semibold/g)?.length,
      3,
    )
    assert.match(champions, /title=\{cleanStudentName\(champion\.name\)\}/)
    assert.match(champions, /title=\{cleanStudentName\(student\.name\)\}/)
    // tempo de campeão, pódio e lista fica numa linha só
    assert.equal(champions.match(/whitespace-nowrap/g)?.length, 3)
  })
})

describe("public-study-profile-modal — wiring seguro", () => {
  it("não recebe nem prefere foto por prop; foto só a da ação", () => {
    assert.equal(modal.includes("initialAvatar"), false)
    assert.equal(view.includes("initialAvatar"), false)
    // Fase 3E: foto da ação, genérica/silhueta filtrada para iniciais
    assert.match(modal, /displayableAvatarUrl\(currentProfile\.avatarUrl\)/)
  })

  it("perfil privado mostra cabeçalho genérico, sem nome/foto reais", () => {
    // Verificação Fase 1: ternários aninhados viraram ifs (lint); a
    // garantia é a mesma — privado força nome/iniciais/cor genéricos
    // por cima de qualquer prop ou perfil carregado.
    assert.match(modal, /if \(isPrivate\) \{\s*displayName = "Estudante"\s*initials = "ES"\s*bgColor = "bg-slate-500"\s*\}/)
    // Fase 3E: rawAvatarUrl segue o mesmo corte do privado
    assert.match(modal, /const rawAvatarUrl = !isPrivate/)
    assert.match(modal, /!isPrivate && initialRank/)
  })

  it("erro cru não vai para a tela; mensagem é a genérica fixa", () => {
    assert.equal(modal.includes("err.message"), false)
    assert.equal(modal.includes("res.error"), false)
    assert.match(modal, /setError\(PROFILE_LOAD_ERROR_MESSAGE\)/)
  })

  it("perfil de outro aluno não vaza na troca de seleção", () => {
    assert.match(modal, /const currentProfile = fetchedForId === userId \? profile : null/)
  })
})
