/**
 * Fase 1 de seguranca (parte B) — headers de seguranca HTTP.
 *
 * Aplicados em `next.config.ts` (`headers()`) para todas as rotas
 * (`source: "/:path*"`), inclusive páginas, API e assets servidos pelo
 * Next. Sem imports: este arquivo é carregado pelo `next.config.ts`
 * (mesmo padrão de `legacy-routes.ts`).
 *
 * CSP — por que `script-src 'unsafe-inline'` (resíduo conhecido):
 * o Next injeta scripts inline (bootstrap/RSC) e o `next-themes`
 * injeta o script inline de tema. Sem nonce por requisição não há
 * como liberar só esses scripts: nonce exige gerar no proxy e ler
 * nos layouts, o que força renderização dinâmica em todas as
 * páginas (perde o estático). Fica como passo futuro; até lá a CSP
 * NÃO barra um XSS inline já injetado — ela barra script externo
 * de origem estranha, plugins (`object-src`), enquadramento
 * (`frame-ancestors`), troca de `<base>` e form para fora.
 * `style-src 'unsafe-inline'` idem: Radix/sonner/recharts e o
 * próprio Next usam style inline.
 *
 * Origens externas liberadas (conferidas no código):
 * - `img-src`: medalhas e branding são locais (`public/conquistas`,
 *   `'self'`); avatar do Google vem de `*.googleusercontent.com`;
 *   avatar enviado fica no Storage do Supabase (`*.supabase.co`);
 *   `data:`/`blob:` cobrem prévia de avatar e imagens geradas.
 * - `connect-src`: Supabase (REST/Auth/Storage em https e Realtime
 *   em wss) e ingest do Sentry. O Sentry já usa `tunnelRoute`
 *   `/monitoring` (`'self'`); o ingest direto fica liberado como
 *   reserva se o túnel falhar. Sem `@vercel/analytics` no projeto;
 *   se for ligado pelo painel, ele serve de `/_vercel/...`
 *   (`'self'`) e não precisa de origem nova.
 * - `form-action 'self'`: o login com Google é
 *   `supabase.auth.signInWithOAuth` (navegação GET para o Supabase
 *   e depois `accounts.google.com`), não submit de formulário —
 *   `form-action` não se aplica e não precisa liberar o Google.
 * - Download de PDF/CSV das Estatísticas é Blob local: `blob:` em
 *   `img-src`/`media-src`/`worker-src` e nenhum `connect-src` novo.
 * - Fontes são locais (`next/font/local`, woff2 no repo):
 *   `font-src 'self' data:` basta, sem Google Fonts.
 *
 * Desenvolvimento: o HMR/Turbopack precisa de `'unsafe-eval'` e de
 * websocket local (`ws:`), e HSTS em dev só atrapalha (fixaria
 * localhost em https). Por isso `isDevelopment` afrouxa só isso;
 * em produção nada disso entra.
 *
 * HSTS sem `preload`: preload é compromisso irreversível na
 * prática e exige confirmar domínio e subdomínios todos em https
 * antes. `includeSubDomains` fica; se a Vercel já mandar HSTS na
 * borda, conferir no deploy qual valor o navegador recebe (com
 * header duplicado ele usa o primeiro) e remover um dos lados.
 */
export interface SecurityHeader {
  key: string
  value: string
}

export function contentSecurityPolicy(isDevelopment: boolean): string {
  const directives: string[] = [
    "default-src 'self'",
    isDevelopment
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.googleusercontent.com https://*.supabase.co",
    "font-src 'self' data:",
    isDevelopment
      ? "connect-src 'self' ws: https://*.supabase.co wss://*.supabase.co https://*.ingest.us.sentry.io https://*.ingest.sentry.io"
      : "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.ingest.us.sentry.io https://*.ingest.sentry.io",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "media-src 'self' data: blob:",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ]
  return directives.join("; ")
}

export function securityHeaders(isDevelopment: boolean): SecurityHeader[] {
  const headers: SecurityHeader[] = [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(isDevelopment) },
    // Redundante com frame-ancestors para navegadores antigos.
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      // Só o que o app não usa; câmera/microfone/localização/
      // pagamento/USB desligados para a página e para iframes.
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
  ]
  if (!isDevelopment) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains",
    })
  }
  return headers
}
