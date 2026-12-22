import type { Metadata } from "next"

// A4: a página de doação é client component e não pode exportar
// metadata; sem este layout a aba caía no padrão "NomeIA". Com título
// próprio, o template do layout raiz monta "Apoie o projeto | NomeIA",
// como nas outras telas. O layout só repassa os filhos, sem marcação.
export const metadata: Metadata = {
  title: "Apoie o projeto",
  description: "Ajude a manter o NomeIA no ar e evoluindo.",
}

export default function DoacaoLayout({ children }: { children: React.ReactNode }) {
  return children
}
