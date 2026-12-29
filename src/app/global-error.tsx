"use client"

import { useEffect } from "react"

import * as Sentry from "@sentry/nextjs"

// Erro global: substitui o layout raiz, então não há globals.css nem
// componentes da casa aqui — estilo mínimo inline, em português (antes
// caía na página padrão do Next em inglês, com lang="en").
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error)
  }, [error])

  return (
    <html lang="pt-BR">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "1rem",
          padding: "2rem 1rem",
          textAlign: "center",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <h1 style={{ fontSize: "1.5rem", margin: 0 }}>Algo deu errado</h1>
        <p style={{ margin: 0, maxWidth: "28rem", color: "#555" }}>
          Ocorreu um erro inesperado. Recarregue a página para tentar de novo.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            minHeight: "2.75rem",
            padding: "0.5rem 1rem",
            borderRadius: "0.375rem",
            border: "1px solid #ccc",
            background: "transparent",
            fontSize: "0.875rem",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          Recarregar
        </button>
      </body>
    </html>
  )
}
