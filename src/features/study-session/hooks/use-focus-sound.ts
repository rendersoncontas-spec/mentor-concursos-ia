"use client"

import { useRef, useState, useCallback, useEffect, useMemo } from "react"

export type FocusSoundId =
  | "off"
  | "rain"
  | "library"
  | "cafe"
  | "waves"
  | "fireplace"
  | "brown_noise"
  | "pink_noise"
  | "white_noise"

export const FOCUS_SOUND_OPTIONS: { id: FocusSoundId; label: string }[] = [
  { id: "off", label: "Desativado" },
  { id: "rain", label: "Chuva Suave" },
  { id: "library", label: "Biblioteca Silenciosa" },
  { id: "cafe", label: "Cafeteria Aconchegante" },
  { id: "waves", label: "Ondas do Mar" },
  { id: "fireplace", label: "Lareira / Fogueira" },
  { id: "brown_noise", label: "Brown Noise (Foco Profundo)" },
  { id: "pink_noise", label: "Pink Noise (Aveludado)" },
  { id: "white_noise", label: "White Noise Suave" },
]

export const FOCUS_SOUND_LABELS: Record<FocusSoundId, string> = {  off: "",
  rain: "Chuva Suave",
  library: "Biblioteca",
  cafe: "Cafeteria",
  waves: "Ondas do Mar",
  fireplace: "Lareira",
  brown_noise: "Brown Noise",
  pink_noise: "Pink Noise",
  white_noise: "White Noise",
}


/**
 * Qualidade de áudio (25/12/2026) — o som antigo era ruído sintético em
 * loop curto (8s) com emenda audível, filtros passa-baixas demais
 * (190–850Hz: tudo abafado), tons senoidais artificiais e sem
 * normalização — cada som num volume, alguns estourando, outros sumidos.
 * Agora: loop longo selado por crossfade (sem clique nem repetição
 * perceptível), RMS normalizado com teto de pico, estéreo correlacionado
 * (não cancela em mono), master com EQ suave + compressor e volume
 * perceptual. Tudo WebAudio local, sem custo nem serviço externo.
 */
export const FOCUS_SOUND_AUDIO_QUALITY = {
  bufferSeconds: 16,
  loopCrossfadeSeconds: 1.5,
  fadeSeconds: 0.9,
  targetRms: 0.16,
  peakCeiling: 0.7,
} as const

/** Volume perceptual: 50% no slider soa ~metade, não quase o máximo. */
export function perceptualFocusVolume(volumePercent: number): number {
  const clamped = Math.min(100, Math.max(0, volumePercent)) / 100
  return Math.pow(clamped, 1.5) * 0.9
}

/**
 * Sela o loop: mistura a cauda sobre o início (overlap-add) e devolve
 * `fade` amostras a menos, de modo que o fim emenda no começo sem
 * clique nem salto de fase.
 */
export function sealLoopSamples(samples: Float32Array, fade: number): Float32Array {
  const f = Math.min(Math.max(0, Math.floor(fade)), Math.floor(samples.length / 2))
  if (f === 0) return samples.slice()
  const out = samples.slice(0, samples.length - f)
  for (let i = 0; i < f; i++) {
    const w = i / f
    out[i] = (samples[samples.length - f + i] ?? 0) * (1 - w) + (samples[i] ?? 0) * w
  }
  return out
}

/** Remove DC, normaliza RMS e limita o pico — mesmo loudness em todo som. */
export function normalizeChannels(
  channels: Float32Array[],
  targetRms: number = FOCUS_SOUND_AUDIO_QUALITY.targetRms,
  peakCeiling: number = FOCUS_SOUND_AUDIO_QUALITY.peakCeiling,
): Float32Array[] {
  let sumSquares = 0
  let count = 0
  for (const ch of channels) {
    let mean = 0
    for (let i = 0; i < ch.length; i++) mean += ch[i] ?? 0
    mean /= Math.max(1, ch.length)
    for (let i = 0; i < ch.length; i++) {
      const centered = (ch[i] ?? 0) - mean
      ch[i] = centered
      sumSquares += centered * centered
      count++
    }
  }
  const rms = Math.sqrt(sumSquares / Math.max(1, count))
  if (rms === 0) return channels
  let scale = targetRms / rms
  let peak = 0
  for (const ch of channels)
    for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i] ?? 0))
  if (peak * scale > peakCeiling) scale = peakCeiling / peak
  for (const ch of channels)
    for (let i = 0; i < ch.length; i++) ch[i] = (ch[i] ?? 0) * scale
  return channels
}

const PREF_KEY = "mentor-focus-sound-pref"
const DEFAULT_VOLUME = 35

interface FocusSoundPref {
  sound: FocusSoundId
  volume: number
}

function loadPref(): FocusSoundPref {
  if (typeof window === "undefined") return { sound: "off", volume: DEFAULT_VOLUME }
  try {
    const raw = localStorage.getItem(PREF_KEY)
    if (!raw) return { sound: "off", volume: DEFAULT_VOLUME }
    const parsed = JSON.parse(raw) as Partial<FocusSoundPref>
    return {
      sound: parsed.sound ?? "off",
      volume: typeof parsed.volume === "number" ? parsed.volume : DEFAULT_VOLUME,
    }
  } catch {
    return { sound: "off", volume: DEFAULT_VOLUME }
  }
}

function savePref(pref: FocusSoundPref) {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(pref))
  } catch {
    // ignore
  }
}

interface AudioGraphNode {
  sources: (AudioBufferSourceNode | OscillatorNode)[]
  gains: GainNode[]
  intervals: number[]
}

export function useFocusSound() {
  const [selectedSound, setSelectedSound] = useState<FocusSoundId>(() => loadPref().sound)
  const [volume, setVolume] = useState(() => loadPref().volume)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isInitialized, setIsInitialized] = useState(false)

  const audioContextRef = useRef<AudioContext | null>(null)
  const activeGraphRef = useRef<AudioGraphNode | null>(null)
  const masterGainRef = useRef<GainNode | null>(null)
  const currentSoundRef = useRef<FocusSoundId>(selectedSound)

  const persistPref = useCallback((sound: FocusSoundId, vol: number) => {
    savePref({ sound, volume: vol })
  }, [])

  const cleanupNodes = useCallback(() => {
    if (activeGraphRef.current) {
      const { sources, gains, intervals } = activeGraphRef.current
      intervals.forEach((id) => clearInterval(id))
      sources.forEach((src) => {
        try {
          src.stop()
        } catch {
          /* already stopped */
        }
        try {
          src.disconnect()
        } catch {
          /* */
        }
      })
      gains.forEach((g) => {
        try {
          g.disconnect()
        } catch {
          /* */
        }
      })
      activeGraphRef.current = null
    }
  }, [])

  const ensureContext = useCallback((): AudioContext | null => {
    if (typeof window === "undefined") return null
    if (!audioContextRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return null
      audioContextRef.current = new AudioCtx()
      const ctx = audioContextRef.current
      masterGainRef.current = ctx.createGain()
      masterGainRef.current.gain.value = 0
      // Master: EQ suave (menos lama nos graves, ar nos agudos) +
      // compressor/limitador gentil — sem estourar nem achatar.
      const lowShelf = ctx.createBiquadFilter()
      lowShelf.type = "lowshelf"
      lowShelf.frequency.value = 180
      lowShelf.gain.value = -2
      const highShelf = ctx.createBiquadFilter()
      highShelf.type = "highshelf"
      highShelf.frequency.value = 6500
      highShelf.gain.value = 1.5
      const compressor = ctx.createDynamicsCompressor()
      compressor.threshold.value = -18
      compressor.knee.value = 18
      compressor.ratio.value = 3
      compressor.attack.value = 0.01
      compressor.release.value = 0.25
      masterGainRef.current.connect(lowShelf)
      lowShelf.connect(highShelf)
      highShelf.connect(compressor)
      compressor.connect(ctx.destination)
    }
    return audioContextRef.current
  }, [])


  // Fecha um buffer: estéreo correlacionado (85/15, não cancela em mono),
  // loop selado por crossfade e loudness normalizado.
  const finalizeBuffer = useCallback(
    (ctx: AudioContext, rawLeft: Float32Array, rawRight: Float32Array): AudioBuffer => {
      const fade = Math.floor(ctx.sampleRate * FOCUS_SOUND_AUDIO_QUALITY.loopCrossfadeSeconds)
      const mixL = new Float32Array(rawLeft.length)
      const mixR = new Float32Array(rawRight.length)
      for (let i = 0; i < rawLeft.length; i++) {
        mixL[i] = (rawLeft[i] ?? 0) * 0.85 + (rawRight[i] ?? 0) * 0.15
        mixR[i] = (rawRight[i] ?? 0) * 0.85 + (rawLeft[i] ?? 0) * 0.15
      }
      const normalized = normalizeChannels([
        sealLoopSamples(mixL, fade),
        sealLoopSamples(mixR, fade),
      ])
      const left = normalized[0] ?? new Float32Array(0)
      const right = normalized[1] ?? new Float32Array(0)
      const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate)
      buffer.getChannelData(0).set(left)
      buffer.getChannelData(1).set(right)
      return buffer
    },
    []
  )

  // Gerador de buffer estéreo suave (livre de chiados secos)
  const createStereoPinkBuffer = useCallback((ctx: AudioContext, seconds: number = FOCUS_SOUND_AUDIO_QUALITY.bufferSeconds): AudioBuffer => {
    const bufferSize = Math.floor(ctx.sampleRate * (seconds + FOCUS_SOUND_AUDIO_QUALITY.loopCrossfadeSeconds))
    const left = new Float32Array(bufferSize)
    const right = new Float32Array(bufferSize)

    // Voss-McCartney com filtro quente para eliminar qualquer estática irritante
    let b0L = 0, b1L = 0, b2L = 0, b3L = 0, b4L = 0, b5L = 0
    let b0R = 0, b1R = 0, b2R = 0, b3R = 0, b4R = 0, b5R = 0

    for (let i = 0; i < bufferSize; i++) {
      const whiteL = Math.random() * 2 - 1
      b0L = 0.99886 * b0L + whiteL * 0.0555179
      b1L = 0.99332 * b1L + whiteL * 0.0750759
      b2L = 0.96900 * b2L + whiteL * 0.1538520
      b3L = 0.86650 * b3L + whiteL * 0.3104856
      b4L = 0.55000 * b4L + whiteL * 0.5329522
      b5L = -0.7616 * b5L - whiteL * 0.0168980
      left[i] = (b0L + b1L + b2L + b3L + b4L + b5L + whiteL * 0.25) * 0.12

      const whiteR = Math.random() * 2 - 1
      b0R = 0.99886 * b0R + whiteR * 0.0555179
      b1R = 0.99332 * b1R + whiteR * 0.0750759
      b2R = 0.96900 * b2R + whiteR * 0.1538520
      b3R = 0.86650 * b3R + whiteR * 0.3104856
      b4R = 0.55000 * b4R + whiteR * 0.5329522
      b5R = -0.7616 * b5R - whiteR * 0.0168980
      right[i] = (b0R + b1R + b2R + b3R + b4R + b5R + whiteR * 0.25) * 0.12
    }

    return finalizeBuffer(ctx, left, right)
  }, [finalizeBuffer])

  const createStereoBrownBuffer = useCallback((ctx: AudioContext, seconds: number = FOCUS_SOUND_AUDIO_QUALITY.bufferSeconds): AudioBuffer => {
    const bufferSize = Math.floor(ctx.sampleRate * (seconds + FOCUS_SOUND_AUDIO_QUALITY.loopCrossfadeSeconds))
    const left = new Float32Array(bufferSize)
    const right = new Float32Array(bufferSize)

    let lastOutL = 0
    let lastOutR = 0

    for (let i = 0; i < bufferSize; i++) {
      const whiteL = Math.random() * 2 - 1
      lastOutL = (lastOutL + 0.02 * whiteL) / 1.02
      left[i] = lastOutL * 2.8

      const whiteR = Math.random() * 2 - 1
      lastOutR = (lastOutR + 0.02 * whiteR) / 1.02
      right[i] = lastOutR * 2.8
    }

    return finalizeBuffer(ctx, left, right)
  }, [finalizeBuffer])

  // White noise de verdade (antes era pink filtrado em 850Hz: abafado e
  // sem o agudo que define o white noise). Filtro gentil fica no grafo.
  const createStereoWhiteBuffer = useCallback((ctx: AudioContext, seconds: number = FOCUS_SOUND_AUDIO_QUALITY.bufferSeconds): AudioBuffer => {
    const bufferSize = Math.floor(ctx.sampleRate * (seconds + FOCUS_SOUND_AUDIO_QUALITY.loopCrossfadeSeconds))
    const left = new Float32Array(bufferSize)
    const right = new Float32Array(bufferSize)
    for (let i = 0; i < bufferSize; i++) {
      left[i] = Math.random() * 2 - 1
      right[i] = Math.random() * 2 - 1
    }
    return finalizeBuffer(ctx, left, right)
  }, [finalizeBuffer])

  // 1. CHUVA SUAVE (Som orgânico, aveludado e dinâmico com rajadas calmas)
  //
  // Fase F.5 (realismo sonoro) — duas mudanças a pedido do usuário, que
  // achou o som pouco parecido com chuva real:
  //
  // 1) A camada principal usava passa-baixas em 680Hz, cortando justamente
  //    o agudo responsável pelo "sssh" característico da chuva — o
  //    resultado lembrava mais vento/zumbido do que chuva. Trocado por
  //    passa-faixa centrado em ~2.2kHz, deixando esse agudo passar.
  // 2) As "gotas" eram tons senoidais isolados a cada 450ms — som de
  //    notificação, não de chuva. Chuva real é uma nuvem densa e irregular
  //    de micro-impactos de ruído, não tons isolados e espaçados. Trocado
  //    por estouros de ruído filtrado (não tons), disparados em intervalos
  //    curtos e aleatórios (a cada ~15–70ms) com posição estéreo
  //    aleatória — é a densidade e a irregularidade do disparo que faz o
  //    ouvido reconhecer "chuva" em vez de "efeito sonoro".
  const buildRainGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const sources: (AudioBufferSourceNode | OscillatorNode)[] = []
      const gains: GainNode[] = []
      const intervals: number[] = [0]

      const pinkBuf = createStereoPinkBuffer(ctx)
      const brownBuf = createStereoBrownBuffer(ctx)
      // Buffer curto reaproveitado em cada "pingo" — gerar um buffer novo a
      // cada disparo seria caro em CPU para algo que dispara várias vezes
      // por segundo.
      const patterBuf = createStereoPinkBuffer(ctx, 1)

      // Camada 1: sibilo da chuva — a textura aveludada e aérea que dá a
      // sensação de água caindo. Passa-faixa (não passa-baixas) para deixar
      // passar o agudo que faz "chuva" parecer chuva.
      const rainBody = ctx.createBufferSource()
      rainBody.buffer = pinkBuf
      rainBody.loop = true
      const bpFilter = ctx.createBiquadFilter()
      bpFilter.type = "bandpass"
      bpFilter.frequency.value = 2800
      bpFilter.Q.value = 0.35

      const rainGain = ctx.createGain()
      rainGain.gain.value = 0.32

      // LFO lento para rajadas naturais de intensidade — a chuva "respira"
      // (varia o centro do filtro e o volume, não só um dos dois).
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 0.09
      const lfoFreqGain = ctx.createGain()
      lfoFreqGain.gain.value = 500
      lfo.connect(lfoFreqGain)
      lfoFreqGain.connect(bpFilter.frequency)

      const lfoVolGain = ctx.createGain()
      lfoVolGain.gain.value = 0.06
      lfo.connect(lfoVolGain)
      lfoVolGain.connect(rainGain.gain)

      rainBody.connect(bpFilter)
      bpFilter.connect(rainGain)
      rainGain.connect(master)

      rainBody.start()
      lfo.start()
      sources.push(rainBody, lfo)
      gains.push(rainGain, lfoFreqGain, lfoVolGain)

      // Camada 2: corpo grave de fundo (telhado/ambiente) — o peso que a
      // camada 1, mais aguda, não cobre.
      const deepBody = ctx.createBufferSource()
      deepBody.buffer = brownBuf
      deepBody.loop = true
      const deepFilter = ctx.createBiquadFilter()
      deepFilter.type = "lowpass"
      deepFilter.frequency.value = 320
      const deepGain = ctx.createGain()
      deepGain.gain.value = 0.3

      deepBody.connect(deepFilter)
      deepFilter.connect(deepGain)
      deepGain.connect(master)

      deepBody.start()
      sources.push(deepBody)
      gains.push(deepGain)

      // Camada 3: pingos — estouros curtos de ruído filtrado (não tons),
      // disparados em intervalos curtos e irregulares, com posição estéreo
      // aleatória, formando a textura de "patter" da chuva real.
      const schedulePatter = () => {
        if (audioContextRef.current && audioContextRef.current.state === "running") {
          try {
            const src = ctx.createBufferSource()
            src.buffer = patterBuf
            const offset = Math.random() * Math.max(0, patterBuf.duration - 0.03)

            const dropFilter = ctx.createBiquadFilter()
            dropFilter.type = "bandpass"
            dropFilter.frequency.value = 1800 + Math.random() * 2800
            dropFilter.Q.value = 2 + Math.random() * 3

            const dropGain = ctx.createGain()
            const peak = 0.015 + Math.random() * 0.025
            dropGain.gain.setValueAtTime(0.0001, ctx.currentTime)
            dropGain.gain.linearRampToValueAtTime(peak, ctx.currentTime + 0.003)
            dropGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.025 + Math.random() * 0.03)

            const panner = ctx.createStereoPanner()
            panner.pan.value = Math.random() * 1.6 - 0.8

            src.connect(dropFilter)
            dropFilter.connect(dropGain)
            dropGain.connect(panner)
            panner.connect(master)

            src.start(ctx.currentTime, offset, 0.06)
          } catch {
            /* contexto de áudio suspenso/encerrado: este pingo é só ignorado */
          }
        }
        // Intervalo curto e aleatório — a irregularidade é o que faz
        // parecer chuva de verdade, em vez de um "tique-taque" mecânico.
        intervals[0] = window.setTimeout(schedulePatter, 14 + Math.random() * 55)
      }
      intervals[0] = window.setTimeout(schedulePatter, 10)

      return { sources, gains, intervals }
    },
    [createStereoPinkBuffer, createStereoBrownBuffer]
  )

  // 2. BIBLIOTECA SILENCIOSA (Acústica acolhedora, ar-condicionado suave e paz profunda)
  const buildLibraryGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const sources: (AudioBufferSourceNode | OscillatorNode)[] = []
      const gains: GainNode[] = []
      const intervals: number[] = []

      const brownBuf = createStereoBrownBuffer(ctx)

      // Camada 1: Fundo acústico e ar-condicionado suave
      const hvacSource = ctx.createBufferSource()
      hvacSource.buffer = brownBuf
      hvacSource.loop = true

      const hvacFilter = ctx.createBiquadFilter()
      hvacFilter.type = "lowpass"
      hvacFilter.frequency.value = 420
      hvacFilter.Q.value = 1.0

      const hvacGain = ctx.createGain()
      hvacGain.gain.value = 0.4

      hvacSource.connect(hvacFilter)
      hvacFilter.connect(hvacGain)
      hvacGain.connect(master)

      hvacSource.start()
      sources.push(hvacSource)
      gains.push(hvacGain)

      // Camada 2: ar da sala (antes um zumbido senoidal de 68Hz, que
      // soava como defeito elétrico, não como biblioteca)
      const airSource = ctx.createBufferSource()
      airSource.buffer = createStereoPinkBuffer(ctx)
      airSource.loop = true
      const airFilter = ctx.createBiquadFilter()
      airFilter.type = "bandpass"
      airFilter.frequency.value = 900
      airFilter.Q.value = 0.5
      const airGain = ctx.createGain()
      airGain.gain.value = 0.05
      airSource.connect(airFilter)
      airFilter.connect(airGain)
      airGain.connect(master)
      airSource.start()
      sources.push(airSource)
      gains.push(airGain)

      return { sources, gains, intervals }
    },
    [createStereoBrownBuffer, createStereoPinkBuffer]
  )

  // 3. CAFETERIA ACONCHEGANTE (Murmúrio distante e caloroso, xícaras sutis)
  const buildCafeGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const sources: (AudioBufferSourceNode | OscillatorNode)[] = []
      const gains: GainNode[] = []
      const intervals: number[] = []

      const pinkBuf = createStereoPinkBuffer(ctx)
      const brownBuf = createStereoBrownBuffer(ctx)

      // Camada 1: Murmúrio distante suave (Formantes vocais quentes)
      const murmurSource = ctx.createBufferSource()
      murmurSource.buffer = pinkBuf
      murmurSource.loop = true

      const formant1 = ctx.createBiquadFilter()
      formant1.type = "bandpass"
      formant1.frequency.value = 480
      formant1.Q.value = 1.8

      const murmurGain = ctx.createGain()
      murmurGain.gain.value = 0.28

      murmurSource.connect(formant1)
      formant1.connect(murmurGain)
      murmurGain.connect(master)

      murmurSource.start()
      sources.push(murmurSource)
      gains.push(murmurGain)

      // Camada 2: Grave do ambiente da cafeteria
      const ambientBase = ctx.createBufferSource()
      ambientBase.buffer = brownBuf
      ambientBase.loop = true
      const baseFilter = ctx.createBiquadFilter()
      baseFilter.type = "lowpass"
      baseFilter.frequency.value = 320
      const baseGain = ctx.createGain()
      baseGain.gain.value = 0.35

      ambientBase.connect(baseFilter)
      baseFilter.connect(baseGain)
      baseGain.connect(master)

      ambientBase.start()
      sources.push(ambientBase)
      gains.push(baseGain)

      // Camada 3: Toque ocasional de louça/xícara de café
      const clinkInterval = window.setInterval(() => {
        if (!audioContextRef.current || audioContextRef.current.state !== "running") return
        if (Math.random() > 0.45) return
        try {
          // Louça de verdade tem harmônicos inarmônicos decaindo —
          // um seno puro soa como bip de notificação.
          const freq = 2200 + Math.random() * 600
          const panner = ctx.createStereoPanner()
          panner.pan.value = Math.random() * 1.2 - 0.6
          panner.connect(master)
          for (const [mult, amp, decay] of [[1, 0.012, 0.35], [2.76, 0.006, 0.18], [5.4, 0.003, 0.08]] as const) {
            const osc = ctx.createOscillator()
            const clinkGain = ctx.createGain()
            osc.type = "sine"
            osc.frequency.setValueAtTime(freq * mult, ctx.currentTime)
            clinkGain.gain.setValueAtTime(amp, ctx.currentTime)
            clinkGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + decay)
            osc.connect(clinkGain)
            clinkGain.connect(panner)
            osc.start()
            osc.stop(ctx.currentTime + decay + 0.02)
          }
        } catch { /* contexto de áudio suspenso/encerrado: este efeito sonoro é só ignorado */ }
      }, 3500)

      intervals.push(clinkInterval)

      return { sources, gains, intervals }
    },
    [createStereoPinkBuffer, createStereoBrownBuffer]
  )

  // 4. ONDAS DO MAR (Ritmo hipnótico e relaxante)
  const buildWavesGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const sources: (AudioBufferSourceNode | OscillatorNode)[] = []
      const gains: GainNode[] = []
      const intervals: number[] = []

      const pinkBuf = createStereoPinkBuffer(ctx)
      const brownBuf = createStereoBrownBuffer(ctx)

      const waveSource = ctx.createBufferSource()
      waveSource.buffer = pinkBuf
      waveSource.loop = true

      const waveFilter = ctx.createBiquadFilter()
      waveFilter.type = "lowpass"
      waveFilter.frequency.value = 900
      waveFilter.Q.value = 1.2

      const waveGain = ctx.createGain()
      waveGain.gain.value = 0.3

      // LFO lento para o vai-e-vem das ondas (ciclo de ~12s)
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 0.08
      const lfoGain = ctx.createGain()
      lfoGain.gain.value = 350

      lfo.connect(lfoGain)
      lfoGain.connect(waveFilter.frequency)

      const lfoVol = ctx.createGain()
      lfoVol.gain.value = 0.22
      lfo.connect(lfoVol)
      lfoVol.connect(waveGain.gain)

      waveSource.connect(waveFilter)
      waveFilter.connect(waveGain)
      waveGain.connect(master)

      // Base profunda da onda
      const deepOcean = ctx.createBufferSource()
      deepOcean.buffer = brownBuf
      deepOcean.loop = true
      const deepFilter = ctx.createBiquadFilter()
      deepFilter.type = "lowpass"
      deepFilter.frequency.value = 220
      const deepGain = ctx.createGain()
      deepGain.gain.value = 0.3

      deepOcean.connect(deepFilter)
      deepFilter.connect(deepGain)
      deepGain.connect(master)

      waveSource.start()
      deepOcean.start()
      lfo.start()

      sources.push(waveSource, deepOcean, lfo)
      gains.push(waveGain, deepGain, lfoGain, lfoVol)

      return { sources, gains, intervals }
    },
    [createStereoPinkBuffer, createStereoBrownBuffer]
  )

  // 5. LAREIRA / FOGUEIRA (Calor acústico aconchegante)
  const buildFireplaceGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const sources: (AudioBufferSourceNode | OscillatorNode)[] = []
      const gains: GainNode[] = []
      const intervals: number[] = []

      const brownBuf = createStereoBrownBuffer(ctx)
      const crackleBuf = createStereoPinkBuffer(ctx, 1)

      const fireBase = ctx.createBufferSource()
      fireBase.buffer = brownBuf
      fireBase.loop = true
      const fireFilter = ctx.createBiquadFilter()
      fireFilter.type = "lowpass"
      fireFilter.frequency.value = 500
      const fireGain = ctx.createGain()
      fireGain.gain.value = 0.4

      fireBase.connect(fireFilter)
      fireFilter.connect(fireGain)
      fireGain.connect(master)

      fireBase.start()
      sources.push(fireBase)
      gains.push(fireGain)

      // Estalidos suaves e acolhedores da lenha
      const crackleInterval = window.setInterval(() => {
        if (!audioContextRef.current || audioContextRef.current.state !== "running") return
        if (Math.random() > 0.6) return
        try {
          // Estalido é estouro de ruído, não tom senoidal.
          const src = ctx.createBufferSource()
          src.buffer = crackleBuf
          const crackleFilter = ctx.createBiquadFilter()
          crackleFilter.type = "bandpass"
          crackleFilter.frequency.value = 900 + Math.random() * 2600
          crackleFilter.Q.value = 1 + Math.random() * 2
          const crackleGain = ctx.createGain()
          const peak = 0.02 + Math.random() * 0.05
          crackleGain.gain.setValueAtTime(peak, ctx.currentTime)
          crackleGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.03 + Math.random() * 0.05)
          const panner = ctx.createStereoPanner()
          panner.pan.value = Math.random() * 1.4 - 0.7
          src.connect(crackleFilter)
          crackleFilter.connect(crackleGain)
          crackleGain.connect(panner)
          panner.connect(master)
          src.start(ctx.currentTime, Math.random() * 0.8, 0.1)
        } catch { /* contexto de áudio suspenso/encerrado: este efeito sonoro é só ignorado */ }
      }, 180)

      intervals.push(crackleInterval)

      return { sources, gains, intervals }
    },
    [createStereoBrownBuffer, createStereoPinkBuffer]
  )

  // 6. BROWN NOISE (Foco profundo, aveludado, zero agudos)
  const buildBrownNoiseGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const brownBuf = createStereoBrownBuffer(ctx)
      const src = ctx.createBufferSource()
      src.buffer = brownBuf
      src.loop = true

      const filter = ctx.createBiquadFilter()
      filter.type = "lowpass"
      filter.frequency.value = 500
      filter.Q.value = 0.7

      const gain = ctx.createGain()
      gain.gain.value = 0.5

      src.connect(filter)
      filter.connect(gain)
      gain.connect(master)
      src.start()

      return { sources: [src], gains: [gain], intervals: [] }
    },
    [createStereoBrownBuffer]
  )

  // 7. PINK NOISE (Equilíbrio aveludado para foco)
  const buildPinkNoiseGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const pinkBuf = createStereoPinkBuffer(ctx)
      const src = ctx.createBufferSource()
      src.buffer = pinkBuf
      src.loop = true

      const filter = ctx.createBiquadFilter()
      filter.type = "lowpass"
      filter.frequency.value = 6000
      filter.Q.value = 0.5

      const gain = ctx.createGain()
      gain.gain.value = 0.5

      src.connect(filter)
      filter.connect(gain)
      gain.connect(master)
      src.start()

      return { sources: [src], gains: [gain], intervals: [] }
    },
    [createStereoPinkBuffer]
  )

  // 8. WHITE NOISE SUAVE (Filtrado para eliminar estática áspera)
  const buildWhiteNoiseGraph = useCallback(
    (ctx: AudioContext, master: GainNode): AudioGraphNode => {
      const whiteBuf = createStereoWhiteBuffer(ctx)
      const src = ctx.createBufferSource()
      src.buffer = whiteBuf
      src.loop = true

      const filter = ctx.createBiquadFilter()
      filter.type = "lowpass"
      filter.frequency.value = 9000
      filter.Q.value = 0.5

      const gain = ctx.createGain()
      gain.gain.value = 0.28

      src.connect(filter)
      filter.connect(gain)
      gain.connect(master)
      src.start()

      return { sources: [src], gains: [gain], intervals: [] }
    },
    [createStereoWhiteBuffer]
  )

  const stopSound = useCallback(() => {
    const ctx = audioContextRef.current
    const master = masterGainRef.current
    if (ctx && master) {
      try {
        master.gain.setValueAtTime(master.gain.value, ctx.currentTime)
        master.gain.linearRampToValueAtTime(0, ctx.currentTime + FOCUS_SOUND_AUDIO_QUALITY.fadeSeconds)
      } catch {
        // context may be closed
      }
    }
    setTimeout(() => {
      cleanupNodes()
    }, FOCUS_SOUND_AUDIO_QUALITY.fadeSeconds * 1000 + 60)
    setIsPlaying(false)
  }, [cleanupNodes])

  const startSound = useCallback(
    async (sound: FocusSoundId) => {
      if (sound === "off") {
        stopSound()
        return
      }

      const ctx = ensureContext()
      if (!ctx || !masterGainRef.current) return

      try {
        if (ctx.state === "suspended") {
          await ctx.resume()
        }
      } catch {
        // Autoplay policy — will work after user interaction
      }

      cleanupNodes()

      let graph: AudioGraphNode | null = null
      if (sound === "rain") graph = buildRainGraph(ctx, masterGainRef.current)
      else if (sound === "library") graph = buildLibraryGraph(ctx, masterGainRef.current)
      else if (sound === "cafe") graph = buildCafeGraph(ctx, masterGainRef.current)
      else if (sound === "waves") graph = buildWavesGraph(ctx, masterGainRef.current)
      else if (sound === "fireplace") graph = buildFireplaceGraph(ctx, masterGainRef.current)
      else if (sound === "brown_noise") graph = buildBrownNoiseGraph(ctx, masterGainRef.current)
      else if (sound === "pink_noise") graph = buildPinkNoiseGraph(ctx, masterGainRef.current)
      else if (sound === "white_noise") graph = buildWhiteNoiseGraph(ctx, masterGainRef.current)

      activeGraphRef.current = graph

      const vol = perceptualFocusVolume(volume)
      masterGainRef.current.gain.setValueAtTime(masterGainRef.current.gain.value, ctx.currentTime)
      masterGainRef.current.gain.linearRampToValueAtTime(vol, ctx.currentTime + FOCUS_SOUND_AUDIO_QUALITY.fadeSeconds)

      currentSoundRef.current = sound
      setIsPlaying(true)
      setIsInitialized(true)
    },
    [
      ensureContext,
      cleanupNodes,
      buildRainGraph,
      buildLibraryGraph,
      buildCafeGraph,
      buildWavesGraph,
      buildFireplaceGraph,
      buildBrownNoiseGraph,
      buildPinkNoiseGraph,
      buildWhiteNoiseGraph,
      volume,
      stopSound,
    ]
  )

  const pauseSound = useCallback(() => {
    const ctx = audioContextRef.current
    if (!ctx) return
    try {
      ctx.suspend()
    } catch {
      /* */
    }
    setIsPlaying(false)
  }, [])

  const resumeSound = useCallback(async () => {
    const ctx = audioContextRef.current
    if (!ctx) return
    try {
      await ctx.resume()
    } catch {
      /* */
    }
    setIsPlaying(true)
  }, [])

  const selectSound = useCallback(
    (sound: FocusSoundId) => {
      setSelectedSound(sound)
      currentSoundRef.current = sound
      persistPref(sound, volume)

      if (sound === "off") {
        stopSound()
      } else {
        void startSound(sound)
      }
    },
    [persistPref, volume, stopSound, startSound]
  )

  const changeVolume = useCallback(
    (vol: number) => {
      setVolume(vol)
      persistPref(selectedSound, vol)
      const ctx = audioContextRef.current
      const master = masterGainRef.current
      if (ctx && master && isPlaying) {
        master.gain.setTargetAtTime(perceptualFocusVolume(vol), ctx.currentTime, 0.05)
      }
    },
    [persistPref, selectedSound, isPlaying]
  )

  const stopAll = useCallback(() => {
    stopSound()
    setSelectedSound("off")
    currentSoundRef.current = "off"
    persistPref("off", volume)
  }, [stopSound, persistPref, volume])

  useEffect(() => {
    return () => {
      cleanupNodes()
      if (audioContextRef.current) {
        try {
          audioContextRef.current.close()
        } catch {
          /* */
        }
        audioContextRef.current = null
      }
    }
  }, [cleanupNodes])

  const activeSoundLabel = useMemo(() => {
    if (selectedSound === "off" || !isPlaying) return null
    return FOCUS_SOUND_LABELS[selectedSound] ?? null
  }, [selectedSound, isPlaying])

  return {
    selectedSound,
    volume,
    isPlaying,
    isInitialized,
    selectSound,
    changeVolume,
    startSound,
    stopSound,
    pauseSound,
    resumeSound,
    stopAll,
    activeSoundLabel,
  }
}

/**
 * G2.1 FASE 3 (Opção A) — ponte entre a preferência do perfil (`somTimer`:
 * "Melodia 1" | "Sino" | "Silencioso") e os IDs reais do player.
 *
 * - "Silencioso" → "off" (determinável: desabilita).
 * - "Melodia 1" → primeira opção ambiente ("rain") SOMENTE quando o player
 *   está desligado (nunca sobrescreve um timbre escolhido no controle real).
 * - "Sino" → null: não existe ID de sino/evento no sistema (só loops
 *   ambientes) — PENDENTE de decisão (exigiria sistema de som de evento).
 * - Desconhecido/legado → null: mantém o estado atual (retrocompatível).
 */
export const TIMER_SOUND_PREFERENCE_EVENT = "mentor-timer-sound-preference"

/** Opções reais do select (G2.2: "Sino" removido — sem correspondente). */
export const TIMER_SOUND_OPTIONS = ["Melodia 1", "Silencioso"] as const

export type TimerSoundOption = (typeof TIMER_SOUND_OPTIONS)[number]

/**
 * G2.2 — normalização na LEITURA (sem migration, sem apagar nada):
 * "Sino" legado e qualquer valor estranho viram "Melodia 1" (intenção
 * determinável: som ligado). "Silencioso" é a única opção de desligar.
 */
export function normalizeTimerSoundOption(value: unknown): TimerSoundOption {
  if (value === "Silencioso") return "Silencioso"
  return "Melodia 1"
}

export function focusSoundIdForModalPreference(
  modalValue: unknown,
  current: FocusSoundId,
): FocusSoundId | null {
  const normalized = normalizeTimerSoundOption(modalValue)
  if (normalized === "Silencioso") return "off"
  // "Melodia 1" (incluindo "Sino" legado normalizado): primeira ambiente
  // ("rain") somente se desligado — nunca sobrescreve timbre explícito.
  return current === "off" ? "rain" : null
}
