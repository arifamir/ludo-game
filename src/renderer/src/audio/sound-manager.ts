import type { LudoSettings } from '../settings'

/**
 * SoundManager — one AudioContext for everything, unlocked on first gesture.
 *
 * Categories (each toggleable): sfx, piano, voice, music.
 * - Piano notes: soft synthesized piano (sine + triangle, fast attack,
 *   exponential decay). A move sounds like a little melody rising up a
 *   pentatonic scale; each player has their own key (Red=C, Green=D,
 *   Yellow=F, Blue=G). Optional real samples can be dropped into
 *   assets/sounds/ and are picked up automatically (see playPianoSample).
 * - Voice callouts: SpeechSynthesis (names can't be pre-recorded), with
 *   master-audio ducking while a line plays.
 * - Optional mp3s in assets/sounds/ override synthesized effects when present.
 */

export type PianoKey = 'red' | 'green' | 'yellow' | 'blue'

type CalloutGroup = 'capture' | 'six' | 'home' | 'close' | 'win'

/** Pentatonic degree offsets (semitones) from each player's root note. */
const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24] as const

/** Root MIDI note per player key: Red=C4, Green=D4, Yellow=F4, Blue=G4. */
const KEY_ROOT: Readonly<Record<PianoKey, number>> = {
  red: 60,
  green: 62,
  yellow: 65,
  blue: 67
}

const CALLOUT_LINES: Readonly<Record<CalloutGroup, readonly string[]>> = {
  capture: ['Great move!', 'Gotcha!', 'Nice hit!'],
  six: ['Six!', 'Lucky roll!'],
  home: ['Excellent!', 'One home!'],
  close: ['Close one!'],
  win: ['Winner!', 'Champion!']
}

function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12)
}

class SoundManager {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private settings: LudoSettings = {
    master: 0.8,
    sfx: true,
    piano: true,
    voice: true,
    music: false,
    reduceMotion: false
  }
  private unlocked = false
  private lastCallout: Partial<Record<CalloutGroup, string>> = {}
  private calloutsThisTurn = false
  private musicTimer = 0
  private buffers = new Map<string, AudioBuffer>()
  private duckDepth = 1

  // ---------- Lifecycle ----------

  /** Must be called from a user gesture (click/tap/keydown). */
  unlock(): void {
    if (this.unlocked) return
    this.unlocked = true
    if (!this.ctx) {
      const Ctor = window.AudioContext
      if (!Ctor) return
      this.ctx = new Ctor()
      this.master = this.ctx.createGain()
      this.master.gain.value = this.settings.master
      this.master.connect(this.ctx.destination)
      this.musicGain = this.ctx.createGain()
      this.musicGain.gain.value = 0.15
      this.musicGain.connect(this.master)
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    if (this.settings.music) this.startMusic()
    void this.preloadOptionalSounds()
  }

  applySettings(settings: LudoSettings): void {
    this.settings = settings
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(
        this.settings.master * this.duckDepth,
        this.ctx.currentTime,
        0.05
      )
    }
    if (!this.settings.music) this.stopMusic()
    else if (this.unlocked) this.startMusic()
    if (!this.settings.voice && 'speechSynthesis' in window) window.speechSynthesis.cancel()
  }

  /** One callout max per turn; reset at the start of each turn. */
  resetTurnCallouts(): void {
    this.calloutsThisTurn = false
  }

  private tone(
    freq: number,
    dur: number,
    vol: number,
    type: OscillatorType,
    delay = 0,
    slideTo?: number
  ): void {
    if (!this.ctx || !this.master) return
    const t0 = this.ctx.currentTime + delay
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t0)
    if (slideTo !== undefined)
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur)
    gain.gain.setValueAtTime(0, t0)
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(gain)
    gain.connect(this.master)
    osc.start(t0)
    osc.stop(t0 + dur + 0.05)
  }

  private noise(dur: number, vol: number, freq: number, delay = 0, q = 0.9): void {
    if (!this.ctx || !this.master) return
    const t0 = this.ctx.currentTime + delay
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur))
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = freq
    filter.Q.value = q
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(vol, t0)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    src.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    src.start(t0)
  }

  private async loadOptional(name: string): Promise<void> {
    if (!this.ctx) return
    try {
      const res = await fetch(`assets/sounds/${name}`)
      if (!res.ok) return
      const arr = await res.arrayBuffer()
      this.buffers.set(name, await this.ctx.decodeAudioData(arr))
    } catch {
      // File not present — synthesized fallback stays in use.
    }
  }

  private async preloadOptionalSounds(): Promise<void> {
    await Promise.allSettled([
      this.loadOptional('clack.mp3'),
      this.loadOptional('applause.mp3'),
      this.loadOptional('piano-c4.mp3')
    ])
  }

  private playBuffer(name: string, vol: number): boolean {
    const buffer = this.buffers.get(name)
    if (!buffer || !this.ctx || !this.master) return false
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const gain = this.ctx.createGain()
    gain.gain.value = vol
    src.connect(gain)
    gain.connect(this.master)
    src.start()
    return true
  }

  // ---------- Piano (section 6A) ----------

  private pianoNote(midi: number, vol: number, dur: number, delay = 0): void {
    if (!this.ctx || !this.master) return
    const freq = midiToFreq(midi)
    const t0 = this.ctx.currentTime + delay
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 2600
    filter.connect(this.master)

    const fundamental = this.ctx.createOscillator()
    fundamental.type = 'sine'
    fundamental.frequency.value = freq
    const body = this.ctx.createOscillator()
    body.type = 'triangle'
    body.frequency.value = freq * 2
    const bodyGain = this.ctx.createGain()
    bodyGain.gain.value = 0.28

    const env = this.ctx.createGain()
    env.gain.setValueAtTime(0, t0)
    env.gain.linearRampToValueAtTime(vol, t0 + 0.006)
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

    fundamental.connect(env)
    body.connect(bodyGain)
    bodyGain.connect(env)
    env.connect(filter)
    fundamental.start(t0)
    body.start(t0)
    fundamental.stop(t0 + dur + 0.05)
    body.stop(t0 + dur + 0.05)
  }

  /**
   * Piano note for one hop of a move. stepIndex 0 = first square.
   * The final landing note is louder and longer.
   */
  hopNote(key: PianoKey, stepIndex: number, isFinal: boolean): void {
    if (!this.settings.piano) return
    this.unlock()
    if (this.playPianoSample(stepIndex)) return
    const root = KEY_ROOT[key]
    const degree = PENTATONIC[Math.min(stepIndex, PENTATONIC.length - 1)] ?? 0
    this.pianoNote(root + degree, isFinal ? 0.3 : 0.16, isFinal ? 1.0 : 0.5)
  }

  /** Yard exit: rising C-E-G-C arpeggio (in the player's key). */
  yardArp(key: PianoKey): void {
    if (!this.settings.piano) return
    this.unlock()
    const root = KEY_ROOT[key]
    ;[0, 4, 7, 12].forEach((semi, i) => this.pianoNote(root + semi, 0.22, 0.6, i * 0.09))
  }

  private playPianoSample(stepIndex: number): boolean {
    // Use a real sample only for the first note; later notes stay synthesized.
    if (stepIndex !== 0) return false
    return this.playBuffer('piano-c4.mp3', 0.25)
  }

  homeChord(): void {
    if (!this.settings.piano) return
    this.unlock()
    ;[60, 64, 67, 72].forEach((midi, i) => this.pianoNote(midi, 0.24, 1.1, i * 0.05))
    this.tone(2093, 0.4, 0.05, 'sine', 0.25) // sparkle
  }

  winFanfare(): void {
    if (!this.settings.piano) return
    this.unlock()
    const seq = [60, 64, 67, 72, 76, 72, 76, 79]
    seq.forEach((midi, i) =>
      this.pianoNote(midi, 0.26, i === seq.length - 1 ? 1.6 : 0.35, i * 0.16)
    )
  }

  // ---------- Sound effects (section 6B) ----------

  diceRattle(): void {
    if (!this.settings.sfx) return
    this.unlock()
    if (!this.buffers.has('clack.mp3')) {
      for (let i = 0; i < 5; i++) {
        this.noise(0.05, 0.08 - i * 0.01, 1500 + Math.random() * 1500, i * 0.09)
      }
    }
    this.noise(0.5, 0.05, 900, 0, 0.5) // whoosh while falling
  }

  diceClack(softness: number): void {
    if (!this.settings.sfx) return
    this.unlock()
    if (this.playBuffer('clack.mp3', 0.5 * softness)) return
    // Wooden clack: short noise burst + low thump.
    this.noise(0.06, 0.22 * softness, 2200, 0, 2)
    this.tone(180, 0.09, 0.16 * softness, 'sine')
  }

  sixChime(): void {
    if (!this.settings.sfx) return
    this.unlock()
    this.tone(660, 0.18, 0.14, 'sine')
    this.tone(880, 0.3, 0.16, 'sine', 0.12)
  }

  starBell(): void {
    if (!this.settings.sfx) return
    this.unlock()
    this.tone(1567, 0.7, 0.08, 'sine')
    this.tone(2093, 0.9, 0.05, 'sine', 0.06)
  }

  captureThock(): void {
    if (!this.settings.sfx) return
    this.unlock()
    this.noise(0.09, 0.3, 500, 0, 1.5)
    this.tone(120, 0.14, 0.25, 'sine')
    // Short descending piano run.
    ;[72, 67, 64, 60].forEach((midi, i) => this.pianoNote(midi, 0.14, 0.3, 0.1 + i * 0.08))
  }

  bonk(): void {
    if (!this.settings.sfx) return
    this.unlock()
    this.tone(140, 0.25, 0.18, 'sine', 0, 90)
  }

  turnTick(): void {
    if (!this.settings.sfx) return
    this.unlock()
    this.noise(0.04, 0.07, 3000, 0, 3)
  }

  click(): void {
    if (!this.settings.sfx) return
    this.unlock()
    this.noise(0.05, 0.09, 2600)
  }

  applause(): void {
    if (!this.settings.sfx) return
    this.unlock()
    if (this.playBuffer('applause.mp3', 0.5)) return
    for (let i = 0; i < 26; i++) {
      this.noise(
        0.05 + Math.random() * 0.06,
        0.05 + Math.random() * 0.05,
        1200 + Math.random() * 2200,
        Math.random() * 1.6,
        1.2
      )
    }
  }

  // ---------- Voice callouts (section 6C) ----------

  callout(group: CalloutGroup, playerName: string | null): void {
    if (!this.settings.voice) return
    this.unlock()
    if (this.calloutsThisTurn) return
    if (!('speechSynthesis' in window)) return

    this.calloutsThisTurn = true
    const lines = CALLOUT_LINES[group]
    const fallback = lines[0] ?? ''
    let line = lines[Math.floor(Math.random() * lines.length)] ?? fallback
    if (line === this.lastCallout[group] && lines.length > 1) {
      line = lines[(lines.indexOf(line) + 1) % lines.length] ?? line
    }
    this.lastCallout[group] = line

    // ~30% of callouts include the custom name.
    if (playerName && Math.random() < 0.3) line = `${line} ${playerName}`

    const utterance = new SpeechSynthesisUtterance(line)
    utterance.rate = 1.05
    utterance.pitch = 1.2
    utterance.volume = Math.min(1, this.settings.master + 0.1)
    this.duck(0.4)
    const restore = (): void => this.duck(1)
    utterance.onend = restore
    utterance.onerror = restore
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  }

  /** Lower other audio by `factor` while a callout plays. */
  private duck(factor: number): void {
    this.duckDepth = factor
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.settings.master * factor, this.ctx.currentTime, 0.08)
    }
  }

  // ---------- Music (section 6D, optional, off by default) ----------

  startMusic(): void {
    if (!this.settings.music || !this.ctx || !this.musicGain || this.musicTimer) return
    // Soft generative lo-fi pad: gentle chord tones drifting over a root.
    const chords = [
      [48, 55, 60, 64],
      [45, 52, 57, 60],
      [41, 48, 53, 57],
      [43, 50, 55, 59]
    ]
    let step = 0
    const playChord = (): void => {
      if (!this.ctx || !this.musicGain) return
      const chord = chords[step % chords.length] ?? []
      step++
      for (const midi of chord) {
        this.pianoNoteInto(midiToFreq(midi), 2.8, 0.05, this.musicGain)
      }
    }
    playChord()
    this.musicTimer = window.setInterval(playChord, 3200)
  }

  stopMusic(): void {
    if (this.musicTimer) window.clearInterval(this.musicTimer)
    this.musicTimer = 0
  }

  private pianoNoteInto(freq: number, dur: number, vol: number, dest: AudioNode): void {
    if (!this.ctx) return
    const t0 = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.value = freq
    const env = this.ctx.createGain()
    env.gain.setValueAtTime(0, t0)
    env.gain.linearRampToValueAtTime(vol, t0 + 0.4)
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(env)
    env.connect(dest)
    osc.start(t0)
    osc.stop(t0 + dur + 0.05)
  }
}

export const sound = new SoundManager()
