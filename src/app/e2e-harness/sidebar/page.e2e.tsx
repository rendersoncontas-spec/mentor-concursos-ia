import type { Metadata } from "next"

import { SidebarHarness } from "./sidebar-harness"

// Fase 4 — harness E2E da sidebar compacta única. Só existe com a flag
// do harness ligada (extensão e2e.tsx); build normal não gera esta rota.
export const metadata: Metadata = { title: "E2E · sidebar", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"

export default function SidebarHarnessPage() {
  return <SidebarHarness />
}
