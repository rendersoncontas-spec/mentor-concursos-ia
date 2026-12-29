import type { Metadata, Viewport } from "next"

import { resolveSiteUrl } from "@/config/site-url"
import { Providers } from "@/components/providers"
import { MaintenancePage } from "@/components/system/maintenance-page"
import { isMaintenanceMode } from "@/lib/maintenance"
import { cn } from "@/lib/utils"

import { fontMono, fontSans } from "./fonts"
import "./globals.css"

// Comportamento de APK no celular (29/12/2026, decisão do dono): a versão
// móvel simula um aplicativo instalado (manifest standalone), então não
// dá zoom — nem pinça, nem double-tap, nem ao focar campo. Desktop não
// é afetado (viewport só vale para telas móveis).
export const viewport: Viewport = {
  themeColor: "#225951",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
}

export const metadata: Metadata = {
  metadataBase: resolveSiteUrl(process.env),
  title: {
    template: "%s | NomeIA",
    default: "NomeIA",
  },
  description:
    "Sua preparação rumo à nomeação. Plataforma de gestão de estudos para concursos.",
  keywords: [
    "concursos públicos",
    "nomeia",
    "NomeIA",
    "cronograma de estudo",
    "questões",
    "edital verticalizado",
    "mentoria",
  ],
  authors: [{ name: "Equipe NomeIA" }],
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-48x48.png", sizes: "48x48", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.webmanifest",
  // UX-PWA-01: no iPhone/iPad, o atalho da tela inicial se chama "NomeIA"
  // (sem isso o iOS usa o título da página, ex.: "Dashboard | NomeIA") e abre
  // em tela cheia, como o display "standalone" do manifest.
  appleWebApp: {
    capable: true,
    title: "NomeIA",
    statusBarStyle: "default",
  },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    url: resolveSiteUrl(process.env).href,
    title: "NomeIA — Sua preparação rumo à nomeação",
    description:
      "Sua preparação rumo à nomeação. Plataforma de gestão de estudos para concursos públicos.",
    siteName: "NomeIA",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "NomeIA Logo",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "NomeIA — Sua preparação rumo à nomeação",
    description:
      "Sua preparação rumo à nomeação. Plataforma de gestão de estudos para concursos públicos.",
    images: ["/og-image.png"],
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const maintenanceMode = isMaintenanceMode()

  return (
    <html lang="pt-BR" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body
        className={cn(
          "min-h-dvh bg-background font-sans antialiased",
          fontSans.variable,
          fontMono.variable,
        )}
      >
        <Providers attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {maintenanceMode ? <MaintenancePage /> : children}
        </Providers>
      </body>
    </html>
  )
}
