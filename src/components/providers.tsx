"use client"

import * as React from "react"

import { ThemeProvider as NextThemesProvider } from "next-themes"
import { Toaster } from "sonner"

import { PwaInstallCapture } from "@/components/pwa/pwa-install-capture"
import { StudyProvider } from "@/features/study-session/components/study-provider"

// @tanstack/react-query foi removido daqui (Fase 6, auditoria de bundle):
// o QueryClientProvider envolvia toda a árvore de componentes, mas nenhum
// componente do projeto usa useQuery/useMutation/useQueryClient (confirmado
// por busca em todo o src) — era JS carregado globalmente sem nenhum
// consumidor real. Se uma futura feature precisar de React Query, reintroduza
// aqui deliberadamente.
export function Providers({ children, ...props }: React.ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider {...props}>
      <StudyProvider>
        {children}
      </StudyProvider>
      {/* Toast rápido (2s, padrão do sonner é 4s) e não-bloqueante: a
          mensagem não pode segurar clique de pausar/resetar — o
          pointer-events fica no globals.css (toast atravessa, botão
          de ação/fechar continua clicável). 28/12/2026, verificado pelo
          vigia na mesma data. */}
      <Toaster position="top-center" richColors duration={2000} />
      {/* UX-PWA-01: guarda o prompt de instalação assim que o navegador o oferecer. */}
      <PwaInstallCapture />
    </NextThemesProvider>
  )
}
