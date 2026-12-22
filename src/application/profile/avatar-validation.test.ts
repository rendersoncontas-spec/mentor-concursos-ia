import { describe, it } from "node:test"
import assert from "node:assert/strict"

import {
  MAX_AVATAR_BYTES,
  MAX_AVATAR_DIMENSION,
  detectImageMimeFromMagicBytes,
  extensionForAvatarMime,
  isAllowedAvatarMime,
  parseAvatarDataUrl,
  readAvatarDimensions,
  validateAvatarUpload,
} from "./avatar-validation"

/**
 * Fase G2.6.1 — correção de segurança (achado P2 da auditoria
 * "Auditoria de Segurança — RLS / Supabase / Dependências — 2026-10-01"):
 * uploadAvatarAction (profile.action.ts) confiava apenas no MIME que vem
 * embutido na data: URL montada no navegador — valor totalmente controlado
 * pelo cliente — sem allowlist e sem conferir o conteúdo real do arquivo.
 *
 * Este teste cobre o módulo puro avatar-validation.ts (sem Supabase/Storage,
 * que esta base de testes não tem infraestrutura para mockar — mesma
 * limitação documentada em admin-guard.test.ts) com os 4 cenários exigidos
 * pela fase: JPEG/PNG/WebP válidos, MIME falso, extensão falsa e tipo não
 * permitido.
 */

function bytes(...values: number[]): Buffer {
  return Buffer.from(values)
}

// A3: fixtures com dimensoes reais no cabecalho (256x256), nao so magic bytes.
const REAL_JPEG_HEADER = bytes(
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x00, 0x01, 0x00, 0x03,
)
const REAL_PNG_HEADER = bytes(
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
)
const REAL_WEBP_HEADER = Buffer.concat([
  bytes(0x52, 0x49, 0x46, 0x46), // "RIFF"
  bytes(0x00, 0x01, 0x02, 0x03), // tamanho (irrelevante para a detecção)
  bytes(0x57, 0x45, 0x42, 0x50), // "WEBP"
  bytes(0x56, 0x50, 0x38, 0x58), // "VP8X"
  bytes(0x0a, 0x00, 0x00, 0x00), // tamanho do chunk
  bytes(0x00, 0x00, 0x00, 0x00), // flags + reservado
  bytes(0xff, 0x00, 0x00), // largura - 1 = 255
  bytes(0xff, 0x00, 0x00), // altura - 1 = 255
])

describe("Fase G2.6.1 — detectImageMimeFromMagicBytes (assinatura binária real, não o MIME declarado)", () => {
  it("reconhece JPEG real (FF D8 FF)", () => {
    assert.equal(detectImageMimeFromMagicBytes(REAL_JPEG_HEADER), "image/jpeg")
  })

  it("reconhece PNG real (89 50 4E 47 0D 0A 1A 0A)", () => {
    assert.equal(detectImageMimeFromMagicBytes(REAL_PNG_HEADER), "image/png")
  })

  it("reconhece WebP real (RIFF....WEBP)", () => {
    assert.equal(detectImageMimeFromMagicBytes(REAL_WEBP_HEADER), "image/webp")
  })

  it("não reconhece conteúdo arbitrário (ex.: texto/SVG/HTML) como imagem", () => {
    const svgDisguisedAsImage = Buffer.from("<svg onload=alert(1)></svg>", "utf-8")
    assert.equal(detectImageMimeFromMagicBytes(svgDisguisedAsImage), null)
  })

  it("não reconhece buffer vazio ou curto demais", () => {
    assert.equal(detectImageMimeFromMagicBytes(Buffer.alloc(0)), null)
    assert.equal(detectImageMimeFromMagicBytes(bytes(0xff, 0xd8)), null)
  })
})

describe("Fase G2.6.1 — isAllowedAvatarMime / extensionForAvatarMime (allowlist mínima)", () => {
  it("permite exatamente image/jpeg, image/png e image/webp", () => {
    assert.equal(isAllowedAvatarMime("image/jpeg"), true)
    assert.equal(isAllowedAvatarMime("image/png"), true)
    assert.equal(isAllowedAvatarMime("image/webp"), true)
  })

  it("rejeita tipos não permitidos (svg, html, pdf, executável, gif)", () => {
    for (const mime of ["image/svg+xml", "text/html", "application/pdf", "application/x-msdownload", "image/gif", ""]) {
      assert.equal(isAllowedAvatarMime(mime), false, `deveria rejeitar ${mime}`)
    }
  })

  it("mapeia cada MIME permitido para a extensão de arquivo correta", () => {
    assert.equal(extensionForAvatarMime("image/jpeg"), "jpg")
    assert.equal(extensionForAvatarMime("image/png"), "png")
    assert.equal(extensionForAvatarMime("image/webp"), "webp")
  })
})

describe("Fase G2.6.1 — validateAvatarUpload (requisito: JPEG/PNG/WebP válidos passam; MIME falso, extensão falsa e tipo não permitido são rejeitados)", () => {
  it("aceita um JPEG real declarado como image/jpeg", () => {
    const result = validateAvatarUpload("image/jpeg", REAL_JPEG_HEADER)
    assert.equal(result.ok, true)
    assert.equal(result.mime, "image/jpeg")
  })

  it("aceita um PNG real declarado como image/png", () => {
    const result = validateAvatarUpload("image/png", REAL_PNG_HEADER)
    assert.equal(result.ok, true)
    assert.equal(result.mime, "image/png")
  })

  it("aceita um WebP real declarado como image/webp", () => {
    const result = validateAvatarUpload("image/webp", REAL_WEBP_HEADER)
    assert.equal(result.ok, true)
    assert.equal(result.mime, "image/webp")
  })

  it("rejeita tipo não permitido mesmo com MIME e conteúdo consistentes entre si (ex.: SVG)", () => {
    const svgContent = Buffer.from("<svg onload=alert(1)></svg>", "utf-8")
    const result = validateAvatarUpload("image/svg+xml", svgContent)
    assert.equal(result.ok, false)
    assert.ok(result.error)
  })

  it("rejeita MIME falso: cliente declara image/png mas o conteúdo real é um JPEG", () => {
    const result = validateAvatarUpload("image/png", REAL_JPEG_HEADER)
    assert.equal(result.ok, false)
    assert.ok(result.error)
  })

  it("rejeita extensão/tipo falso: cliente declara image/jpeg mas o conteúdo é HTML/script disfarçado", () => {
    const maliciousContent = Buffer.from("<html><script>alert(document.cookie)</script></html>", "utf-8")
    const result = validateAvatarUpload("image/jpeg", maliciousContent)
    assert.equal(result.ok, false)
    assert.ok(result.error)
  })

  it("rejeita quando o MIME declarado está vazio ou ausente", () => {
    const result = validateAvatarUpload("", REAL_PNG_HEADER)
    assert.equal(result.ok, false)
  })
})

describe("A3 — tamanho, dimensões e data URL estrita", () => {
  it("lê as dimensões reais dos três formatos", () => {
    assert.deepEqual(readAvatarDimensions("image/jpeg", REAL_JPEG_HEADER), { width: 256, height: 256 })
    assert.deepEqual(readAvatarDimensions("image/png", REAL_PNG_HEADER), { width: 256, height: 256 })
    assert.deepEqual(readAvatarDimensions("image/webp", REAL_WEBP_HEADER), { width: 256, height: 256 })
  })

  it("rejeita arquivo acima do teto de bytes mesmo com cabeçalho válido", () => {
    const big = Buffer.concat([REAL_PNG_HEADER, Buffer.alloc(MAX_AVATAR_BYTES)])
    assert.equal(validateAvatarUpload("image/png", big).ok, false)
  })

  it("rejeita dimensão acima do teto (PNG 4096x256)", () => {
    const wide = Buffer.from(REAL_PNG_HEADER)
    wide.writeUInt32BE(MAX_AVATAR_DIMENSION * 4, 16)
    assert.equal(validateAvatarUpload("image/png", wide).ok, false)
  })

  it("rejeita imagem truncada só com magic bytes (sem dimensões)", () => {
    const truncatedPng = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    assert.equal(validateAvatarUpload("image/png", truncatedPng).ok, false)
    const truncatedJpeg = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46)
    assert.equal(validateAvatarUpload("image/jpeg", truncatedJpeg).ok, false)
  })

  it("aceita data URL canônica de imagem válida", () => {
    const dataUrl = "data:image/png;base64," + REAL_PNG_HEADER.toString("base64")
    const parsed = parseAvatarDataUrl(dataUrl)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.mime, "image/png")
  })

  it("rejeita data URL de SVG/HTML e MIME fora da allowlist", () => {
    const svg = "data:image/svg+xml;base64," + Buffer.from("<svg onload=alert(1)>").toString("base64")
    assert.equal(parseAvatarDataUrl(svg).ok, false)
    const html = "data:text/html;base64," + Buffer.from("<script>alert(1)</script>").toString("base64")
    assert.equal(parseAvatarDataUrl(html).ok, false)
  })

  it("rejeita base64 não canônico, com espaços ou sem padding", () => {
    const b64 = REAL_PNG_HEADER.toString("base64")
    assert.equal(parseAvatarDataUrl("data:image/png;base64," + b64.slice(0, 8) + " " + b64.slice(8)).ok, false)
    // REAL_PNG_HEADER tem 33 bytes: o base64 dele NÃO tem padding, então
    // remover "=" dele não testava nada. Com 1 byte a mais (34) o base64
    // canônico termina em "==" e a remoção do padding tem que rejeitar.
    const padded = Buffer.concat([REAL_PNG_HEADER, bytes(0)]).toString("base64")
    assert.ok(padded.endsWith("="), "fixture precisa ter padding para testar a remoção")
    assert.equal(parseAvatarDataUrl("data:image/png;base64," + padded).ok, true)
    assert.equal(parseAvatarDataUrl("data:image/png;base64," + padded.replace(/=+$/, "")).ok, false)
    // Não canônico: bits de preenchimento do último grupo têm que ser zero
    // ("...AA=="); "...AB==" decodifica igual, mas não é a forma canônica.
    assert.equal(parseAvatarDataUrl("data:image/png;base64," + padded.slice(0, -3) + "B==").ok, false)
    assert.equal(parseAvatarDataUrl("data:image/png," + b64).ok, false)
  })

  it("rejeita data URL gigante antes de decodificar e valores não-string", () => {
    const huge = "data:image/png;base64," + "A".repeat(MAX_AVATAR_BYTES * 2)
    assert.equal(parseAvatarDataUrl(huge).ok, false)
    assert.equal(parseAvatarDataUrl(null).ok, false)
    assert.equal(parseAvatarDataUrl(123).ok, false)
    assert.equal(parseAvatarDataUrl("").ok, false)
  })

  it("rejeita conteúdo que não corresponde ao MIME da data URL", () => {
    const mismatched = "data:image/png;base64," + REAL_JPEG_HEADER.toString("base64")
    assert.equal(parseAvatarDataUrl(mismatched).ok, false)
  })
})
