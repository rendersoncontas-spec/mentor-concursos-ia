/**
 * URL oficial do site para metadata (metadataBase/Open Graph).
 *
 * Sem metadataBase o Next usa http://localhost:3000 no build e avisa
 * a cada publicação. A ordem é a mesma já usada no projeto para links
 * de e-mail/recuperação: NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_SITE_URL e
 * VERCEL_URL (host do próprio deploy). Sem nenhuma, cai na URL oficial
 * publicada — nenhum domínio novo é inventado.
 */
export const SITE_URL_FALLBACK = "https://mentor-concursos-ia-bz11-ashen.vercel.app"

export type SiteUrlEnv = Record<string, string | undefined>

function asHttpUrl(value: string | undefined): URL | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    return url.protocol === "http:" || url.protocol === "https:" ? url : null
  } catch {
    return null
  }
}

export function resolveSiteUrl(env: SiteUrlEnv): URL {
  const configured =
    asHttpUrl(env["NEXT_PUBLIC_APP_URL"]) ?? asHttpUrl(env["NEXT_PUBLIC_SITE_URL"])
  if (configured) return configured

  const vercelHost = env["VERCEL_URL"]?.trim().replace(/^https?:\/\//, "")
  const vercelUrl = vercelHost ? asHttpUrl(`https://${vercelHost}`) : null
  return vercelUrl ?? new URL(SITE_URL_FALLBACK)
}
