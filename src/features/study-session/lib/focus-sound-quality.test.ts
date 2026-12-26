import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import {
  FOCUS_SOUND_AUDIO_QUALITY,
  normalizeChannels,
  perceptualFocusVolume,
  sealLoopSamples,
} from "@/features/study-session/hooks/use-focus-sound"

/**
 * Qualidade do áudio de foco (25/12/2026): loop selado sem clique,
 * loudness normalizado com teto de pico e volume perceptual.
 */

describe("qualidade do áudio de foco", () => {
  it("loop longo com crossfade e fade suave configurados", () => {
    assert.ok(FOCUS_SOUND_AUDIO_QUALITY.bufferSeconds >= 16)
    assert.ok(FOCUS_SOUND_AUDIO_QUALITY.loopCrossfadeSeconds >= 1)
    assert.ok(FOCUS_SOUND_AUDIO_QUALITY.fadeSeconds >= 0.8)
  })

  it("sealLoopSamples emenda fim→início sem salto", () => {
    const n = 1000
    const fade = 100
    const samples = new Float32Array(n)
    for (let i = 0; i < n; i++) samples[i] = Math.sin((i / n) * Math.PI * 8)
    const sealed = sealLoopSamples(samples, fade)
    assert.equal(sealed.length, n - fade)
    // O primeiro sample selado continua a cauda; o salto de loop é da
    // mesma ordem dos saltos internos (sem clique).
    const loopJump = Math.abs((sealed[0] ?? 0) - (sealed[sealed.length - 1] ?? 0))
    let maxInternal = 0
    for (let i = 1; i < sealed.length; i++)
      maxInternal = Math.max(maxInternal, Math.abs((sealed[i] ?? 0) - (sealed[i - 1] ?? 0)))
    assert.ok(loopJump <= maxInternal * 2, `salto ${loopJump} vs interno ${maxInternal}`)
  })

  it("normalizeChannels iguala RMS, remove DC e limita pico", () => {
    const quiet = new Float32Array(4800).map((_, i) => 0.5 + Math.sin(i / 10) * 0.01)
    const loud = new Float32Array(4800).map((_, i) => Math.sin(i / 10) * 0.9)
    const a = normalizeChannels([quiet])[0] ?? new Float32Array(0)
    const b = normalizeChannels([loud])[0] ?? new Float32Array(0)
    const rms = (ch: Float32Array) =>
      Math.sqrt(ch.reduce((acc, v) => acc + v * v, 0) / ch.length)
    assert.ok(Math.abs(rms(a) - rms(b)) < 0.02, "mesmo loudness")
    const mean = a.reduce((acc, v) => acc + v, 0) / a.length
    assert.ok(Math.abs(mean) < 0.001, "sem DC")
    for (const ch of [a, b])
      for (const v of ch) assert.ok(Math.abs(v) <= FOCUS_SOUND_AUDIO_QUALITY.peakCeiling + 1e-6)
  })

  it("volume perceptual: 0 mudo, 50% ~metade percebida, 100% com teto", () => {
    assert.equal(perceptualFocusVolume(0), 0)
    assert.ok(perceptualFocusVolume(50) > 0.25 && perceptualFocusVolume(50) < 0.4)
    assert.ok(perceptualFocusVolume(100) <= 0.9)
    assert.equal(perceptualFocusVolume(150), perceptualFocusVolume(100))
  })

  it("master tem EQ + compressor e nenhum filtro abafado antigo", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "src/features/study-session/hooks/use-focus-sound.ts"),
      "utf-8",
    )
    assert.ok(source.includes("createDynamicsCompressor"))
    assert.ok(source.includes("perceptualFocusVolume(volume)"))
    assert.equal(source.includes("frequency.value = 190"), false)
    assert.equal(source.includes("frequency.value = 850"), false)
    assert.equal(source.includes("frequency.value = 68"), false, "sem zumbido de 68Hz")
  })
})
