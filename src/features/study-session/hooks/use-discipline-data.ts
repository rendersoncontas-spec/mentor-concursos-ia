"use client"

import { useCallback, useEffect, useState } from "react"

import {
  type DisciplineOption,
  type DisciplineSuggestion,
  getStudyCenterData,
} from "@/application/study-session/get-disciplines.action"
import { STUDY_SESSION_SAVED_EVENT } from "@/features/study-session/lib/study-session-events"

interface DisciplineCache {
  planDisciplines: DisciplineOption[]
  allDisciplines: DisciplineOption[]
  hasActivePlan: boolean
  suggestionsSource: string
  suggestions: DisciplineSuggestion[]
}

let _cache: DisciplineCache | null = null
let _fetchPromise: Promise<DisciplineCache> | null = null
let _lastFetchAt = 0
const STALE_MS = 5 * 60 * 1000 // 5 min

async function fetchAndCache(): Promise<DisciplineCache> {
  if (_fetchPromise) return _fetchPromise

  _fetchPromise = getStudyCenterData()
    .then((result) => {
      // Erro ≠ lista vazia: propaga para o hook expor `error` ao invés de
      // mostrar um seletor sem disciplinas como se fosse ausência de dados.
      if (result.error) {
        throw new Error(result.error)
      }
      _cache = {
        planDisciplines: result.planDisciplines,
        allDisciplines: result.allDisciplines,
        hasActivePlan: result.hasActivePlan,
        suggestionsSource: result.suggestionsSource,
        suggestions: result.suggestions,
      }
      _lastFetchAt = Date.now()
      return _cache
    })
    .finally(() => {
      _fetchPromise = null
    })

  return _fetchPromise
}

export function useDisciplineData() {
  const [data, setData] = useState<DisciplineCache | null>(_cache)
  // Fase 4C: loading inicial derivado do cache (ausente ou vencido) —
  // sem setState síncrono em efeito para ligar o spinner.
  const [loading, setLoading] = useState(
    () => !_cache || Date.now() - _lastFetchAt >= STALE_MS,
  )
  const [error, setError] = useState<string | null>(null)

  // Refresh manual/evento: liga loading no evento e busca em cadeia de
  // promessa (setState de resultado só nos callbacks assíncronos).
  const load = useCallback((force = false) => {
    // Already cached and fresh
    if (!force && _cache && Date.now() - _lastFetchAt < STALE_MS) {
      setData(_cache)
      setLoading(false)
      return Promise.resolve()
    }

    setLoading(true)
    setError(null)
    return fetchAndCache()
      .then((result) => {
        setData(result)
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Erro ao carregar disciplinas")
      })
      .finally(() => {
        setLoading(false)
      })
  }, [])

  // Auto-load on mount if no cache; background refresh when stale.
  // Fase 4C: um efeito só, busca em cadeia com cancelamento — nenhum
  // setState síncrono dentro do efeito.
  useEffect(() => {
    if (_cache && Date.now() - _lastFetchAt < STALE_MS) return
    let cancelled = false
    fetchAndCache()
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Erro ao carregar disciplinas")
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // G2.3 — a Central repetia a sugestão antiga por até 5min após salvar
  // (único consumidor sem listener). Este dado nunca vem do servidor da
  // página (sempre busca via action), então atualiza em todo save.
  useEffect(() => {
    const onSaved = () => {
      void load(true)
    }
    window.addEventListener(STUDY_SESSION_SAVED_EVENT, onSaved)
    return () => window.removeEventListener(STUDY_SESSION_SAVED_EVENT, onSaved)
  }, [load])

  return { data, loading, error, refresh: () => load(true) }
}
