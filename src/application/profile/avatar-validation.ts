/**
 * Validação de avatar no servidor (G2.6.1 + A3).
 *
 * O cliente comprime a foto para no máximo 256x256 JPEG antes de enviar,
 * mas payload direto na Server Action contorna o cliente. Por isso o
 * servidor exige, sem confiar em nada declarado:
 *  - MIME declarado em allowlist mínima (JPEG/PNG/WebP);
 *  - magic bytes reais correspondentes ao MIME declarado;
 *  - tamanho máximo de bytes (antes de decodificar, pelo comprimento da
 *    data URL, e depois de decodificar);
 *  - dimensões reais parseadas do cabeçalho (PNG IHDR, JPEG SOF,
 *    WebP VP8/VP8L/VP8X) dentro de um teto — imagem truncada/corrompida
 *    sem dimensões legíveis é rejeitada, não aceita "no escuro".
 *
 * Módulo puro (sem I/O, sem Supabase) para ser testável em isolado.
 */

export type AllowedAvatarMime = "image/jpeg" | "image/png" | "image/webp"

const ALLOWED_AVATAR_MIME_TYPES: readonly AllowedAvatarMime[] = ["image/jpeg", "image/png", "image/webp"]

const MIME_TO_EXTENSION: Record<AllowedAvatarMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}

/** Teto de bytes do avatar já decodificado (a UI envia ~dezenas de KB). */
export const MAX_AVATAR_BYTES = 512 * 1024
/** Teto de largura/altura em pixels (a UI comprime para 256x256). */
export const MAX_AVATAR_DIMENSION = 1024
/** Teto do comprimento da data URL, checado antes de decodificar base64. */
export const MAX_AVATAR_DATA_URL_LENGTH =
  "data:image/jpeg;base64,".length + Math.ceil(MAX_AVATAR_BYTES / 3) * 4

export function isAllowedAvatarMime(mime: string): mime is AllowedAvatarMime {
  return (ALLOWED_AVATAR_MIME_TYPES as readonly string[]).includes(mime)
}

export function extensionForAvatarMime(mime: AllowedAvatarMime): string {
  return MIME_TO_EXTENSION[mime]
}

function byteAt(buffer: Buffer, index: number): number {
  return buffer[index] ?? -1
}

/**
 * Detecta o tipo real de uma imagem pelos magic bytes (assinatura binária
 * nos primeiros bytes do arquivo), nunca pelo MIME declarado pelo cliente.
 */
export function detectImageMimeFromMagicBytes(buffer: Buffer): AllowedAvatarMime | null {
  // JPEG: FF D8 FF
  if (buffer.length >= 3 && byteAt(buffer, 0) === 0xff && byteAt(buffer, 1) === 0xd8 && byteAt(buffer, 2) === 0xff) {
    return "image/jpeg"
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    byteAt(buffer, 0) === 0x89 &&
    byteAt(buffer, 1) === 0x50 &&
    byteAt(buffer, 2) === 0x4e &&
    byteAt(buffer, 3) === 0x47 &&
    byteAt(buffer, 4) === 0x0d &&
    byteAt(buffer, 5) === 0x0a &&
    byteAt(buffer, 6) === 0x1a &&
    byteAt(buffer, 7) === 0x0a
  ) {
    return "image/png"
  }

  // WebP: "RIFF" (bytes 0-3) + tamanho (bytes 4-7, ignorado) + "WEBP" (bytes 8-11)
  if (
    buffer.length >= 12 &&
    byteAt(buffer, 0) === 0x52 &&
    byteAt(buffer, 1) === 0x49 &&
    byteAt(buffer, 2) === 0x46 &&
    byteAt(buffer, 3) === 0x46 &&
    byteAt(buffer, 8) === 0x57 &&
    byteAt(buffer, 9) === 0x45 &&
    byteAt(buffer, 10) === 0x42 &&
    byteAt(buffer, 11) === 0x50
  ) {
    return "image/webp"
  }

  return null
}

export interface AvatarDimensions {
  width: number
  height: number
}

function pngDimensions(buffer: Buffer): AvatarDimensions | null {
  // Assinatura (8) + tamanho do chunk (4) + "IHDR" (4) + largura (4) + altura (4)
  if (buffer.length < 24) return null
  if (buffer.toString("ascii", 12, 16) !== "IHDR") return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

function jpegDimensions(buffer: Buffer): AvatarDimensions | null {
  let offset = 2 // pula o SOI (FF D8), já conferido pelos magic bytes
  while (offset + 4 <= buffer.length) {
    if (byteAt(buffer, offset) !== 0xff) return null
    // Pula bytes de preenchimento 0xFF repetidos antes do marcador.
    let markerIndex = offset + 1
    while (markerIndex < buffer.length && byteAt(buffer, markerIndex) === 0xff) markerIndex += 1
    if (markerIndex >= buffer.length) return null
    const marker = byteAt(buffer, markerIndex)
    if (marker === 0x00) return null
    // Marcadores sem segmento: SOI/EOI/TEM/RSTn.
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset = markerIndex + 1
      continue
    }
    // SOS (início dos dados comprimidos) antes de qualquer SOF: sem dimensões.
    if (marker === 0xda) return null
    if (markerIndex + 3 > buffer.length) return null
    const segmentLength = buffer.readUInt16BE(markerIndex + 1)
    if (segmentLength < 2) return null
    if (JPEG_SOF_MARKERS.has(marker)) {
      // SOF: comprimento (2) + precisão (1) + altura (2) + largura (2)
      if (markerIndex + 8 > buffer.length) return null
      return {
        height: buffer.readUInt16BE(markerIndex + 4),
        width: buffer.readUInt16BE(markerIndex + 6),
      }
    }
    offset = markerIndex + 1 + segmentLength
  }
  return null
}

function webpDimensions(buffer: Buffer): AvatarDimensions | null {
  if (buffer.length < 21) return null
  const chunkType = buffer.toString("ascii", 12, 16)
  if (chunkType === "VP8X") {
    if (buffer.length < 30) return null
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
    }
  }
  if (chunkType === "VP8L") {
    if (buffer.length < 25 || byteAt(buffer, 20) !== 0x2f) return null
    const bits = buffer.readUInt32LE(21)
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
  }
  if (chunkType === "VP8 ") {
    if (buffer.length < 30) return null
    // Magic do frame VP8: 9D 01 2A nos bytes 23-25.
    if (byteAt(buffer, 23) !== 0x9d || byteAt(buffer, 24) !== 0x01 || byteAt(buffer, 25) !== 0x2a) return null
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    }
  }
  return null
}

/** Dimensões reais do cabeçalho da imagem; null se ilegíveis/corrompidas. */
export function readAvatarDimensions(mime: AllowedAvatarMime, buffer: Buffer): AvatarDimensions | null {
  if (mime === "image/png") return pngDimensions(buffer)
  if (mime === "image/jpeg") return jpegDimensions(buffer)
  return webpDimensions(buffer)
}

export interface AvatarValidationResult {
  ok: boolean
  mime?: AllowedAvatarMime
  width?: number
  height?: number
  error?: string
}

/**
 * Valida um upload de avatar: allowlist de MIME, magic bytes coerentes,
 * tamanho máximo e dimensões reais dentro do teto.
 */
export function validateAvatarUpload(declaredMime: string, buffer: Buffer): AvatarValidationResult {
  if (!isAllowedAvatarMime(declaredMime)) {
    return { ok: false, error: "Tipo de arquivo não permitido para avatar. Use JPEG, PNG ou WebP." }
  }
  if (buffer.length === 0) {
    return { ok: false, error: "Arquivo de imagem vazio." }
  }
  if (buffer.length > MAX_AVATAR_BYTES) {
    return { ok: false, error: "A imagem de perfil deve ter no máximo 512 KB." }
  }

  const sniffed = detectImageMimeFromMagicBytes(buffer)
  if (!sniffed) {
    return { ok: false, error: "Arquivo não reconhecido como imagem válida (JPEG, PNG ou WebP)." }
  }
  if (sniffed !== declaredMime) {
    return { ok: false, error: "O conteúdo do arquivo não corresponde ao tipo declarado." }
  }

  const dimensions = readAvatarDimensions(sniffed, buffer)
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1) {
    return { ok: false, error: "Imagem corrompida ou truncada. Tente outra foto." }
  }
  if (dimensions.width > MAX_AVATAR_DIMENSION || dimensions.height > MAX_AVATAR_DIMENSION) {
    return {
      ok: false,
      error: `A imagem de perfil deve ter no máximo ${MAX_AVATAR_DIMENSION}x${MAX_AVATAR_DIMENSION} pixels.`,
    }
  }

  return { ok: true, mime: sniffed, width: dimensions.width, height: dimensions.height }
}

export interface ParsedAvatarDataUrl {
  ok: boolean
  mime?: AllowedAvatarMime
  buffer?: Buffer
  error?: string
}

const AVATAR_DATA_URL_PATTERN = /^data:(image\/jpeg|image\/png|image\/webp);base64,([A-Za-z0-9+/]+={0,2})$/

/**
 * Parse estrito de data URL de avatar: só os 3 MIMEs permitidos, base64
 * canônico (sem espaços, sem caracteres ignorados silenciosamente pelo
 * Buffer.from) e teto de comprimento checado ANTES de decodificar —
 * payload gigante é rejeitado sem alocar o buffer decodificado.
 */
export function parseAvatarDataUrl(dataUrl: unknown): ParsedAvatarDataUrl {
  if (typeof dataUrl !== "string" || dataUrl.length === 0) {
    return { ok: false, error: "Nenhuma imagem de perfil foi enviada." }
  }
  if (dataUrl.length > MAX_AVATAR_DATA_URL_LENGTH) {
    return { ok: false, error: "A imagem de perfil deve ter no máximo 512 KB." }
  }
  const match = AVATAR_DATA_URL_PATTERN.exec(dataUrl)
  if (!match) {
    return { ok: false, error: "Formato de imagem inválido. Use JPEG, PNG ou WebP." }
  }
  const declaredMime = match[1] ?? ""
  const base64Data = match[2] ?? ""
  if (base64Data.length % 4 !== 0) {
    return { ok: false, error: "Formato de imagem inválido. Use JPEG, PNG ou WebP." }
  }
  const buffer = Buffer.from(base64Data, "base64")
  // Base64 canônico: re-codificar tem que reproduzir exatamente a entrada
  // (rejeita padding/alfabeto fora do padrão que o decode toleraria).
  if (buffer.toString("base64") !== base64Data) {
    return { ok: false, error: "Formato de imagem inválido. Use JPEG, PNG ou WebP." }
  }
  const validation = validateAvatarUpload(declaredMime, buffer)
  if (!validation.ok || !validation.mime) {
    return { ok: false, error: validation.error ?? "Imagem de perfil inválida." }
  }
  return { ok: true, mime: validation.mime, buffer }
}
