"use client"

import { useRef, useState } from "react"

import { requestMentorChatAction } from "@/application/mentor-llm/mentor-chat.action"
import { Button } from "@/components/ui/button"
import type { MentorChatMessage, MentorChatResult, MentorRichText } from "@/domain/mentor/mentor-ai"
import { chatRateLimitText, CLIENT_WATCHDOG_MS } from "@/features/mentor/lib/mentor-analysis-texts"

/**
 * Item 8 (P1) — chat do Mentor. Histórico só nesta tela (nada é gravado);
 * a pergunta vai à Server Action, que resolve aluno/contexto no servidor —
 * nenhuma chave, modelo ou endpoint chega ao navegador. Quando a IA não
 * está configurada/liberada, mostra a mensagem genérica "IA não
 * configurada" em vez de fingir um chat. A3: os nomes das variáveis que
 * faltam só vêm do servidor para piloto/admin autenticado; para os demais
 * `missing` chega vazio e nenhum detalhe interno aparece.
 */

export type MentorChatPanelState =
  | { available: true }
  | { available: false; kind: "NOT_CONFIGURED"; missing: string[] }
  | { available: false; kind: "NOT_RELEASED" }

/** Sugestões de pergunta: as mesmas nos dois estados (fase 3E). */
const CHAT_SUGGESTIONS = [
  "O que merece atenção nos meus estudos agora?",
  "Como está minha meta semanal?",
  "Qual matéria devo priorizar?",
] as const

const MAX_QUESTION_CHARS = 1_000
const MAX_HISTORY_MESSAGES = 10

interface ChatEntry {
  role: "user" | "assistant"
  text: string
  rich?: MentorRichText
  facts?: string[]
}

function plainText(parts: MentorRichText): string {
  return parts
    .map((p) => {
      if (p.kind === "text") return p.value
      if (p.kind === "discipline") return p.name
      return ""
    })
    .join("")
}

function errorText(result: Exclude<MentorChatResult, { status: "OK" }>): string {
  switch (result.status) {
    case "DISABLED":
      return result.missing.length > 0
        ? `IA não configurada. Falta configurar no servidor: ${result.missing.join(", ")}.`
        : "IA não configurada no servidor."
    case "INVALID_QUESTION":
      return result.reason
    case "RATE_LIMITED":
      return chatRateLimitText(result.scope, result.retryAfterSeconds)
    case "UNAVAILABLE":
      return result.reason
    case "FAILED":
      return result.reason === "TIMEOUT"
        ? "A resposta demorou mais que o esperado. Tente de novo; seus dados continuam na visão do Mentor acima."
        : "Não foi possível responder agora. Tente de novo em instantes; seus dados continuam na visão do Mentor acima."
  }
}

export function MentorChatPanel({
  state,
  requestChat = requestMentorChatAction,
}: {
  state: MentorChatPanelState
  /** Só o harness E2E injeta respostas controladas; produção usa a action. */
  requestChat?: (question: unknown, history: unknown) => Promise<MentorChatResult>
}) {
  const [entries, setEntries] = useState<ChatEntry[]>([])
  const [question, setQuestion] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  if (!state.available) {
    return (
      <section className="rounded-lg border bg-card">
        <div className="px-4 pt-4">
          <p className="type-caption uppercase tracking-wide">Pergunte ao Mentor</p>
          <h2 className="type-h3 text-foreground">Chat do Mentor</h2>
        </div>
        <div className="px-4 py-4">
          {state.kind === "NOT_CONFIGURED" ? (
            <p className="type-secondary">
              IA não configurada: o chat ainda não foi ligado no servidor, então não há como responder perguntas
              agora. A visão determinística acima segue valendo.
              {state.missing.length > 0 && (
                <>
                  {" "}
                  Falta configurar: {state.missing.map((name) => <code key={name} className="mx-0.5">{name}</code>)}.
                </>
              )}
            </p>
          ) : (
            <p className="type-secondary">
              O chat do Mentor por IA ainda não foi liberado para a sua conta. A visão determinística acima segue
              valendo.
            </p>
          )}
          {/* Fase 3E: campo, sugestões e enviar aparecem desabilitados com
              o motivo visível — antes o bloco sumia e parecia que o chat
              nem existia; nada aqui finge que dá para perguntar. */}
          <p id="mentor-chat-indisponivel-motivo" className="type-caption mt-3">
            Mentor IA indisponível nesta versão: o campo de pergunta fica desabilitado até a IA ser ligada.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {CHAT_SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                disabled
                aria-describedby="mentor-chat-indisponivel-motivo"
                className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                {suggestion}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-end gap-2">
            <label className="flex-1">
              <span className="sr-only">Sua pergunta ao Mentor</span>
              <textarea
                disabled
                rows={2}
                aria-describedby="mentor-chat-indisponivel-motivo"
                placeholder="Pergunta indisponível enquanto o Mentor IA estiver desligado"
                className="w-full resize-none rounded-md border border-border bg-card px-3 py-2 text-base sm:text-sm text-foreground max-md:min-h-10 placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
              />
            </label>
            <Button size="sm" disabled aria-describedby="mentor-chat-indisponivel-motivo">
              Enviar
            </Button>
          </div>
        </div>
      </section>
    )
  }

  const send = async () => {
    const q = question.trim()
    if (!q || busy.current) return
    busy.current = true
    setLoading(true)
    setError(null)
    const history: MentorChatMessage[] = entries
      .slice(-MAX_HISTORY_MESSAGES)
      .map((e) => ({ role: e.role, content: e.text.slice(0, 1_200) }))
    setEntries((prev) => [...prev, { role: "user", text: q }])
    setQuestion("")
    let timer: ReturnType<typeof setTimeout> | undefined
    const watchdog = new Promise<MentorChatResult>((resolve) => {
      timer = setTimeout(() => resolve({ status: "FAILED", reason: "TIMEOUT" }), CLIENT_WATCHDOG_MS)
    })
    try {
      const result = await Promise.race([requestChat(q, history), watchdog])
      if (result.status === "OK") {
        setEntries((prev) => [
          ...prev,
          { role: "assistant", text: plainText(result.answer), rich: result.answer, facts: result.facts },
        ])
      } else {
        setError(errorText(result))
      }
    } catch {
      setError(errorText({ status: "FAILED", reason: "PROVIDER_ERROR" }))
    } finally {
      clearTimeout(timer)
      busy.current = false
      setLoading(false)
    }
  }

  return (
    <section className="rounded-lg border bg-card">
      <div className="px-4 pt-4">
        <p className="type-caption uppercase tracking-wide">Pergunte ao Mentor</p>
        <h2 className="type-h3 text-foreground">Chat do Mentor</h2>
        <p className="type-caption">
          Respostas por IA a partir dos dados desta página; os números são sempre os do sistema. A conversa não é
          salva.
        </p>
      </div>
      <div className="space-y-3 px-4 py-4" aria-live="polite">
        {entries.length === 0 && !loading && (
          <p className="type-secondary">Pergunte, por exemplo, o que merece atenção nos seus estudos agora.</p>
        )}
        {entries.map((entry, i) =>
          entry.role === "user" ? (
            <p key={i} className="text-sm text-foreground">
              <span className="type-label mr-1">Você</span>
              {entry.text}
            </p>
          ) : (
            <div key={i} className="space-y-1.5">
              <p className="border-l-2 border-primary/40 pl-3 text-sm text-muted-foreground">
                <span className="type-label mr-1 text-primary">Mentor (IA)</span>
                {entry.rich ? <Rich parts={entry.rich} /> : entry.text}
              </p>
              {entry.facts && entry.facts.length > 0 && (
                <ul className="space-y-1 pl-3">
                  {entry.facts.map((fact, j) => (
                    <li key={j} className="text-sm text-foreground">
                      <span className="type-label mr-1">Dado do sistema</span>
                      {fact}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ),
        )}
        {loading && <p className="type-secondary">O Mentor está pensando…</p>}
        {error && <p className="type-secondary">{error}</p>}
      </div>
      <div className="flex flex-wrap gap-2 px-4 pb-3">
        {CHAT_SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            disabled={loading}
            onClick={() => setQuestion(suggestion)}
            className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            {suggestion}
          </button>
        ))}
      </div>
      <div className="flex items-end gap-2 px-4 pb-4">
        <label className="flex-1">
          <span className="sr-only">Sua pergunta ao Mentor</span>
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            maxLength={MAX_QUESTION_CHARS}
            rows={2}
            disabled={loading}
            placeholder="Escreva sua pergunta…"
            className="w-full resize-none rounded-md border border-border bg-card px-3 py-2 text-base sm:text-sm text-foreground max-md:min-h-10 placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          />
        </label>
        <Button size="sm" onClick={() => void send()} disabled={loading || question.trim().length === 0} aria-busy={loading}>
          {loading ? "Enviando…" : "Perguntar"}
        </Button>
      </div>
    </section>
  )
}

function Rich({ parts }: { parts: MentorRichText }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === "discipline") return <strong key={i} className="font-medium text-foreground">{p.name}</strong>
        if (p.kind === "fact") {
          return (
            <abbr key={i} title={p.text} className="mx-0.5 cursor-help no-underline type-caption">
              (ver dado)
            </abbr>
          )
        }
        return <span key={i}>{p.value}</span>
      })}
    </>
  )
}
