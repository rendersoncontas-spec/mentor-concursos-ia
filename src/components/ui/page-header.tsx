import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Fase E — cabeçalho de página único do produto.
 *
 * Barra fixa no topo da área de conteúdo (logo abaixo do header global),
 * com ícone neutro, título, descrição curta e ações à direita. O conteúdo
 * interno usa `.page-container`, então o título fica alinhado com o corpo da
 * página em qualquer largura de tela. Antes, este mesmo markup estava
 * copiado em cada página, com pequenas variações de espaçamento.
 *
 * Pode ser usado em Server Components (ícone passado como componente) e em
 * Client Components (quando as ações dependem de estado da tela).
 */
export interface PageHeaderProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode
  description?: React.ReactNode | undefined
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }> | undefined
  actions?: React.ReactNode | undefined
  /** Fase 2 estética (frente A): largura do corpo da página (ex.: "max-w-4xl"
   * no Mentor), para o título alinhar com o conteúdo em vez da largura cheia. */
  containerClassName?: string | undefined
}

// V2.5: o ícone ao lado do título deixou de ser desenhado — ícone decorativo em
// todo título de página é uma das marcas mais fortes de painel "gerado". A prop
// continua aceita para não quebrar as páginas que a passam.
export function PageHeader({ title, description, icon: _icon, actions, className, containerClassName, ...props }: PageHeaderProps) {
  return (
    <header
      className={cn("sticky top-0 z-20 border-b border-border bg-background", className)}
      {...props}
    >
      <div className={cn("page-container flex min-h-14 items-center justify-between gap-3 py-2.5", containerClassName)}>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="min-w-0">
            {/* Fase 2 estética (frente A): título nunca trunca por causa do
                botão de ação — quebra em duas linhas se precisar. */}
            <h1 className="text-base font-semibold leading-tight text-foreground [overflow-wrap:anywhere]">{title}</h1>
            {/* No mobile a descrição some: o cabeçalho é fixo e cada linha dele
                é espaço a menos para o conteúdo. */}
            {description && <div className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{description}</div>}
          </div>
        </div>
        {actions && (
          // Fase 2 estética (frente A): no celular a ação com ícone vira só
          // ícone (o texto continua no DOM p/ leitor de tela); ação sem ícone
          // mantém o texto. Assim o título ganha a largura de volta.
          <div className="flex shrink-0 items-center gap-2 max-sm:[&_button:has(svg)]:gap-0 max-sm:[&_button:has(svg)]:px-2.5 max-sm:[&_button:has(svg)]:text-[0px] max-sm:[&_a:has(svg)]:gap-0 max-sm:[&_a:has(svg)]:px-2.5 max-sm:[&_a:has(svg)]:text-[0px]">{actions}</div>
        )}
      </div>
    </header>
  )
}
