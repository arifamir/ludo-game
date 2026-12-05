import './style.css'
import '../../shared/ipc'
import { colorName } from '@ai/bot'
import { ALL_COLORS, FINISH_PROGRESS, START_INDEX, TRACK_LENGTH, trackIndexOf } from '@engine/board'
import { applyMove, applyRoll, createGame } from '@engine/game'
import { createRng, rollDie } from '@engine/rng'
import { legalMoves } from '@engine/rules'
import type { DiceValue, GameState, Move, PlayerColor } from '@engine/types'
import { sound } from './audio/sound-manager'
import { loadSettings, saveSettings, type LudoSettings } from './settings'
import { ThreeScene } from './three/scene3d'

/**
 * Game controller: engine + AI + Three.js scene + DOM HUD.
 * The engine state is authoritative; the UI only dispatches actions and
 * reacts to engine events (roll, move, capture, tokenHome, gameOver…).
 */

interface PlayerSeat {
  color: PlayerColor
  name: string
  customName: boolean
  included: boolean
  kind: 'human' | 'cpu'
}

interface Controller {
  state: GameState
  rng: ReturnType<typeof createRng>
  moves: readonly Move[]
  pending: GameState | null
}

const DEFAULT_SEATS: PlayerSeat[] = [
  { color: 'red', name: '', customName: false, included: true, kind: 'human' },
  { color: 'green', name: '', customName: false, included: true, kind: 'cpu' },
  { color: 'yellow', name: '', customName: false, included: true, kind: 'cpu' },
  { color: 'blue', name: '', customName: false, included: true, kind: 'cpu' }
]

const HEX: Readonly<Record<PlayerColor, string>> = {
  red: '#C7343E',
  green: '#2F8F5B',
  yellow: '#E5AA22',
  blue: '#2E5BB5'
}

const TOKEN_LIGHT: Readonly<Record<PlayerColor, string>> = {
  red: '#EE8A90',
  green: '#7FD1A3',
  yellow: '#FBDE8C',
  blue: '#86A9EE'
}

const TOKEN_DARK: Readonly<Record<PlayerColor, string>> = {
  red: '#861C25',
  green: '#1A5A37',
  yellow: '#9C6D0C',
  blue: '#193977'
}

/** 3x3 grid cells (0-indexed) that are filled for each dice value. */
const PIP_CELLS: Readonly<Record<DiceValue, readonly number[]>> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8]
}

// ---------- DOM ----------

const canvas = requireEl<HTMLCanvasElement>('board') as HTMLCanvasElement
const hud = requireEl('hud')

const overlay = requireEl('overlay')
const setupEl = requireEl('setup')
const resultsEl = requireEl('results')
const resultsTitle = requireEl('results-title')
const rankingsEl = requireEl('rankings')
const seatRowsEl = requireEl('seat-rows')
const setupError = requireEl('setup-error')
const seatSummary = requireEl('seat-summary')
const welcomeSoundBtn = requireEl<HTMLButtonElement>('welcome-sound-btn')
const playersEl = requireEl('players')
const hintEl = requireEl('hint')
const rollBtn = requireEl<HTMLButtonElement>('roll-btn')
const diceFaceEl = requireEl('dice-face')
const soundBtn = requireEl<HTMLButtonElement>('sound-btn')
const iconSound = requireEl('icon-sound')
const iconMute = requireEl('icon-mute')
const menuBtn = requireEl<HTMLButtonElement>('menu-btn')
const menuPop = requireEl('menu-pop')
const numberPop = requireEl('number-pop')
const toastEl = requireEl('toast')
const settingsPanel = requireEl('settings-panel')
const confirmEl = requireEl('confirm')
const confirmText = requireEl('confirm-text')

function requireEl<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing element #${id}`)
  return el as T
}

// ---------- Settings & sound ----------

let settings: LudoSettings = loadSettings()
sound.applySettings(settings)

const reduceMotion = (): boolean => settings.reduceMotion

// ---------- 3D scene ----------

const scene3d = new ThreeScene(canvas)
scene3d.setReduceMotion(reduceMotion())

scene3d.onTokenClick = (tokenId) => {
  if (!ctrl || ctrl.state.phase !== 'awaitingMove' || !isHuman(ctrl.state.currentTurn)) return
  if (ctrl.pending) return
  const move = ctrl.moves.find((m) => m.tokenId === tokenId)
  if (move) void doMove(move)
}

// ---------- Player seats (setup state, persisted) ----------

const seats: PlayerSeat[] = loadSeats()

function loadSeats(): PlayerSeat[] {
  try {
    const raw = localStorage.getItem('ludo:seats')
    if (raw) {
      const parsed = JSON.parse(raw) as PlayerSeat[]
      if (Array.isArray(parsed) && parsed.length === 4) {
        return parsed.map((s, i) => ({
          color: ALL_COLORS[i] ?? s.color,
          name: typeof s.name === 'string' ? s.name.slice(0, 14) : '',
          customName: Boolean(s.customName),
          included: Boolean(s.included),
          kind: s.kind === 'human' ? 'human' : 'cpu'
        }))
      }
    }
  } catch {
    // fall through to defaults
  }
  return DEFAULT_SEATS.map((s) => ({ ...s }))
}

function saveSeats(): void {
  try {
    localStorage.setItem('ludo:seats', JSON.stringify(seats))
  } catch {
    // ignore
  }
}

function displayName(seat: PlayerSeat): string {
  return seat.customName && seat.name.trim() ? seat.name.trim() : colorName(seat.color)
}

function nameOf(color: PlayerColor): string {
  const seat = seats.find((s) => s.color === color)
  return seat ? displayName(seat) : colorName(color)
}

function isCustom(color: PlayerColor): boolean {
  const seat = seats.find((s) => s.color === color)
  return Boolean(seat?.customName && seat.name.trim())
}

function isHuman(color: PlayerColor): boolean {
  return seats.find((s) => s.color === color)?.kind === 'human'
}

/** True when every included seat is a CPU (no human in the game). */
function allCpu(): boolean {
  return includedColors().every((color) => !isHuman(color))
}

/** Normalize names: trim, max 14 chars, unique (duplicates get " 2"). */
function normalizeNames(): void {
  const used = new Set<string>()
  for (const seat of seats) {
    if (!seat.customName) continue
    let name = seat.name.trim().slice(0, 14)
    if (!name) {
      seat.customName = false
      continue
    }
    if (used.has(name.toLowerCase())) {
      name = `${name} 2`.slice(0, 14)
    }
    let candidate = name
    let suffix = 2
    while (used.has(candidate.toLowerCase())) {
      candidate = `${name.slice(0, 12)} ${suffix}`
      suffix++
    }
    seat.name = candidate
    used.add(candidate.toLowerCase())
  }
}

// ---------- Runtime state ----------

let ctrl: Controller | null = null
let generation = 0
let timers: number[] = []
let toastTimer = 0
let diceInAir = false
let lastDiceValue: DiceValue | null = null

function later(fn: () => void, ms: number): void {
  const gen = generation
  timers.push(
    window.setTimeout(() => {
      if (gen === generation) fn()
    }, ms)
  )
}

function clearTimers(): void {
  for (const t of timers) window.clearTimeout(t)
  timers = []
}

// ---------- Game flow ----------

function includedColors(): PlayerColor[] {
  return seats.filter((s) => s.included).map((s) => s.color)
}

function newGame(): void {
  generation++
  clearTimers()
  diceInAir = false
  scene3d.reset()
  const players = includedColors()
  ctrl = {
    state: createGame(players),
    rng: createRng((Date.now() ^ (generation * 2654435761)) >>> 0),
    moves: [],
    pending: null
  }
  for (const color of players) scene3d.setPlayerName(color, nameOf(color))
  scene3d.setIncludedPlayers(new Set(players))
  scene3d.syncTokens(ctrl.state)
  hud.hidden = false
  overlay.classList.add('hidden')
  menuPop.hidden = true
  sound.resetTurnCallouts()
  scene3d.glowYard(ctrl.state.currentTurn)
  syncHud()
  maybeBot()
}

function doRoll(value?: DiceValue): void {
  if (!ctrl || ctrl.state.phase !== 'awaitingRoll' || ctrl.pending || diceInAir) return
  const rolled = value ?? rollDie(ctrl.rng)
  const color = ctrl.state.currentTurn
  lastDiceValue = rolled
  const next = applyRoll(ctrl.state, rolled)
  ctrl.state = next
  ctrl.moves = next.phase === 'awaitingMove' ? legalMoves(next) : []

  // Dice sounds + animation (drop from above, land center).
  sound.diceRattle()
  diceInAir = true
  syncHud()
  void scene3d
    .playDice(rolled, color, {
      onBounce: (softness) => sound.diceClack(softness),
      onLand: () => {
        diceInAir = false
        showNumberPop(rolled, color)
        if (rolled === 6) {
          sound.sixChime()
          sound.callout('six', isCustom(color) ? nameOf(color) : null)
        }
        syncHud()
      }
    })
    .catch(() => {
      diceInAir = false
      syncHud()
    })

  // Flow continues on a timer (never blocked by a throttled animation).
  const wait = reduceMotion() ? 900 : 1700
  later(() => {
    if (!ctrl) return
    diceInAir = false // never let a throttled dice animation lock the game
    toastFor(next.events)
    if (ctrl.state.phase !== 'awaitingMove') {
      afterCommit()
      return
    }
    scene3d.setHighlights(ctrl.state, ctrl.moves)
    syncHud()
    if (ctrl.moves.length === 1) {
      const only = ctrl.moves[0]
      if (only) later(() => void doMove(only), 400)
    } else if (!isHuman(ctrl.state.currentTurn)) {
      later(botMove, 600)
    }
  }, wait + 300)
}

async function doMove(move: Move): Promise<void> {
  if (!ctrl || ctrl.state.phase !== 'awaitingMove' || ctrl.pending) return
  if (!ctrl.moves.some((m) => m.tokenId === move.tokenId)) return
  const gen = generation

  const state = ctrl.state
  const color = state.currentTurn
  ctrl.moves = []
  ctrl.pending = applyMove(state, move)
  syncHud()

  const leavingYard = move.from === -1
  if (leavingYard) sound.yardArp(color)

  await Promise.race([
    scene3d.playMove(state, move, (step, total) => {
      if (!leavingYard) sound.hopNote(color, step, step === total - 1)
    }),
    new Promise((resolve) => window.setTimeout(resolve, reduceMotion() ? 2200 : 5500))
  ])
  if (gen !== generation || !ctrl || !ctrl.pending) return

  ctrl.state = ctrl.pending
  ctrl.pending = null
  scene3d.syncTokens(ctrl.state)
  toastFor(ctrl.state.events)
  sound.resetTurnCallouts()

  // Landing sounds/voices from events.
  for (const e of ctrl.state.events) {
    if (e.type === 'capture') sound.captureThock()
    if (e.type === 'tokenHome') {
      sound.homeChord()
      sound.callout('home', isCustom(color) ? nameOf(color) : null)
      scene3d.celebrate(color)
    }
  }
  if (move.captures.length > 0) sound.callout('capture', isCustom(color) ? nameOf(color) : null)
  if (isNarrowEscape(state, move)) sound.callout('close', null)

  afterCommit()
}

/** True when the move lands on a safe cell with an opponent within 3 behind. */
function isNarrowEscape(state: GameState, move: Move): boolean {
  if (move.to > 50) return false
  const token = state.tokens.find((t) => t.id === move.tokenId)
  if (!token) return false
  const idx = trackIndexOf(token.owner, move.to)
  if (!isSafeCell(idx)) return false
  return state.tokens.some((t) => {
    if (t.owner === token.owner || t.progress < 0 || t.progress > 50) return false
    const theirIdx = trackIndexOf(t.owner, t.progress)
    const distance = (theirIdx - idx + TRACK_LENGTH) % TRACK_LENGTH
    return distance > 0 && distance <= 3
  })
}

function isSafeCell(idx: number): boolean {
  return ALL_COLORS.some(
    (c) => idx === START_INDEX[c] || idx === (START_INDEX[c] + 8) % TRACK_LENGTH
  )
}

function afterCommit(): void {
  if (!ctrl) return
  syncHud()
  if (ctrl.state.phase === 'finished') {
    const winner = ctrl.state.winner ?? ctrl.state.currentTurn
    sound.winFanfare()
    sound.applause()
    sound.callout('win', isCustom(winner) ? nameOf(winner) : null)
    scene3d.celebrate(winner)
    scene3d.glowYard(winner, 2500)
    later(showResults, reduceMotion() ? 600 : 1500)
    return
  }
  // Turn change feedback: tick + next player's yard glows.
  sound.turnTick()
  scene3d.glowYard(ctrl.state.currentTurn)
  maybeBot()
}

function maybeBot(): void {
  if (!ctrl || ctrl.state.phase === 'finished' || ctrl.pending || diceInAir) return
  if (ctrl.moves.length > 0) return
  if (!isHuman(ctrl.state.currentTurn) && ctrl.state.phase === 'awaitingRoll') {
    later(() => doRoll(), 550)
  }
}

function botMove(): void {
  if (!ctrl || ctrl.state.phase !== 'awaitingMove') return
  const moves = ctrl.moves
  let best: Move | null = null
  let bestScore = -Infinity
  for (const move of moves) {
    let score = move.to * 3
    if (move.captures.length > 0) score += 1000
    if (move.to === FINISH_PROGRESS) score += 900
    if (move.from === -1) score += 850
    if (score > bestScore) {
      best = move
      bestScore = score
    }
  }
  if (best) void doMove(best)
}

// ---------- HUD ----------

function syncHud(): void {
  if (!ctrl) return
  const { state } = ctrl
  const color = state.currentTurn
  const name = nameOf(color)
  const human = isHuman(color)

  renderPlayerCards()
  renderDiceFace(state.dice ?? lastDiceValue)

  const finished = state.phase === 'finished'
  if (finished) {
    hintEl.textContent = `${nameOf(state.winner ?? color)} wins!`
  } else if (human) {
    if (state.phase === 'awaitingMove' && ctrl.moves.length > 1) {
      hintEl.textContent = 'Choose a piece — tap a glowing goti'
    } else if (ctrl.pending) {
      hintEl.textContent = 'Moving…'
    } else if (diceInAir) {
      hintEl.textContent = 'Rolling…'
    } else {
      hintEl.textContent = `${name} to roll — a 6 brings a piece out`
    }
  } else {
    hintEl.textContent = `${name} is playing…`
  }

  // Roll button: current player's color + state label.
  const canRoll =
    !finished &&
    state.phase === 'awaitingRoll' &&
    human &&
    !ctrl.pending &&
    !diceInAir &&
    ctrl.moves.length === 0
  rollBtn.disabled = !canRoll
  rollBtn.style.background = canRoll ? HEX[color] : ''
  if (finished) rollBtn.textContent = 'Game over'
  else if (diceInAir) rollBtn.textContent = 'Rolling…'
  else if (ctrl.pending) rollBtn.textContent = 'Moving…'
  else if (state.phase === 'awaitingMove' && human) rollBtn.textContent = 'Choose a piece'
  else if (!human) rollBtn.textContent = `${name} is playing…`
  else rollBtn.textContent = 'Roll dice'
}

/** Renders the flat die graphic in the hint card (design mockup). */
function renderDiceFace(value: DiceValue | null): void {
  const on = value === null ? [] : PIP_CELLS[value]
  if (diceFaceEl.childElementCount !== 9) {
    diceFaceEl.replaceChildren(
      ...Array.from({ length: 9 }, () => {
        const cell = document.createElement('span')
        cell.className = 'cell'
        return cell
      })
    )
  }
  const cells = [...diceFaceEl.children]
  cells.forEach((cell, i) => {
    ;(cell as HTMLElement).classList.toggle('on', on.includes(i))
  })
}

function renderPlayerCards(): void {
  if (!ctrl) return
  const { state } = ctrl
  playersEl.replaceChildren(
    ...seats
      .filter((s) => s.included)
      .map((seat) => {
        const card = document.createElement('div')
        card.className = 'player-card'
        const active = state.currentTurn === seat.color && state.phase !== 'finished'
        if (active) {
          card.classList.add('active')
          card.style.setProperty('--active-color', HEX[seat.color])
        }

        const token = document.createElement('span')
        token.className = 'token'
        token.style.setProperty('--token-light', TOKEN_LIGHT[seat.color])
        token.style.setProperty('--token-main', HEX[seat.color])
        token.style.setProperty('--token-dark', TOKEN_DARK[seat.color])

        const info = document.createElement('div')
        info.className = 'card-info'

        const top = document.createElement('div')
        top.className = 'card-top'
        const nameEl = document.createElement('span')
        nameEl.className = 'card-name'
        nameEl.textContent = `${displayName(seat)}${seat.kind === 'human' ? ' · You' : ''}`
        top.append(nameEl)
        if (active) {
          const badge = document.createElement('span')
          badge.className = 'badge'
          badge.style.background = HEX[seat.color]
          badge.textContent = activeBadgeText()
          top.append(badge)
        }

        const pipRow = document.createElement('div')
        pipRow.className = 'pip-row'
        const pips = document.createElement('span')
        pips.className = 'pips'
        const homeCount = state.tokens.filter(
          (t) => t.owner === seat.color && t.progress === FINISH_PROGRESS
        ).length
        for (let i = 0; i < 4; i++) {
          const pip = document.createElement('span')
          pip.className = 'pip'
          pip.style.setProperty('--pip-color', HEX[seat.color])
          if (i < homeCount) pip.style.background = HEX[seat.color]
          pips.append(pip)
        }
        const count = document.createElement('span')
        count.className = 'home-count'
        count.textContent = `${homeCount} of 4 home`
        pipRow.append(pips, count)

        info.append(top, pipRow)
        card.append(token, info)
        return card
      })
  )
}

function activeBadgeText(): string {
  if (!ctrl) return ''
  const { state } = ctrl
  if (diceInAir) return 'Rolling'
  if (ctrl.pending) return 'Moving'
  if (state.phase === 'awaitingMove') return isHuman(state.currentTurn) ? 'Choosing' : 'Playing'
  return isHuman(state.currentTurn) ? 'Your roll' : 'Playing'
}

function showNumberPop(value: DiceValue, color: PlayerColor): void {
  numberPop.textContent = value === 6 ? '6! ✨' : `${value}`
  numberPop.style.color = HEX[color]
  const p = scene3d.centerScreenPosition()
  numberPop.style.left = `${p.x}px`
  numberPop.style.top = `${p.y}px`
  numberPop.hidden = false
  numberPop.classList.remove('pop')
  // Restart CSS animation.
  void numberPop.offsetWidth
  numberPop.classList.add('pop')
  window.setTimeout(() => {
    numberPop.hidden = true
  }, 1200)
}

function toastFor(events: readonly { type: string; color?: PlayerColor }[]): void {
  let message: string | null = null
  for (const e of events) {
    switch (e.type) {
      case 'forfeit':
        sound.bonk()
        message = `${nameOf(e.color ?? 'red')} rolled three 6s — turn forfeited!`
        break
      case 'noMoves': {
        sound.bonk()
        const roller = e.color ?? 'red'
        const next = ctrl ? ctrl.state.currentTurn : roller
        message = `No moves — passing to ${nameOf(next)}`
        break
      }
      case 'capture': {
        const victim = e.color
        const attacker = events.find((x) => x.type === 'move')?.color
        message =
          attacker && victim ? `${nameOf(attacker)} captured ${nameOf(victim)}!` : 'Captured!'
        break
      }
      case 'tokenHome':
        message = `${nameOf(e.color ?? 'red')} brought a token home!`
        break
      case 'playerFinished':
        message = `${nameOf(e.color ?? 'red')} finished all tokens!`
        break
      default:
        break
    }
  }
  if (!message) {
    // "Six! Roll again" banner when a 6 was rolled and moves exist.
    const roll = events.find((e) => e.type === 'roll')
    if (roll && ctrl?.state.dice === 6 && ctrl.state.phase === 'awaitingMove') {
      message = 'Six! Roll again after moving'
    }
  }
  if (!message) return
  showToast(message)
}

function showToast(message: string, ms = 1800): void {
  toastEl.textContent = message
  toastEl.hidden = false
  void toastEl.offsetWidth
  toastEl.classList.add('show')
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show')
    toastEl.hidden = true
  }, ms)
}

function showResults(): void {
  if (!ctrl) return
  const { state } = ctrl
  setupEl.hidden = true
  resultsEl.hidden = false
  overlay.classList.remove('hidden', 'welcome')
  hud.hidden = true

  resultsTitle.textContent = `${nameOf(state.winner ?? 'red')} wins!`
  const order: PlayerColor[] = [...state.finishOrder]
  for (const p of state.players) if (!order.includes(p)) order.push(p)

  rankingsEl.replaceChildren(
    ...order.map((color, i) => {
      const li = document.createElement('li')
      const dot = document.createElement('span')
      dot.className = 'token small'
      dot.style.background = HEX[color]
      dot.style.setProperty('--token-light', TOKEN_LIGHT[color])
      dot.style.setProperty('--token-main', HEX[color])
      dot.style.setProperty('--token-dark', TOKEN_DARK[color])
      const nameEl = document.createElement('span')
      nameEl.textContent = nameOf(color)
      const place = document.createElement('span')
      place.className = 'place'
      place.textContent = ['🥇 1st', '🥈 2nd', '🥉 3rd', '4th'][i] ?? `${i + 1}th`
      li.append(dot, nameEl, place)
      return li
    })
  )
}

// ---------- Setup screen ----------

function renderSeats(): void {
  seatRowsEl.replaceChildren(
    ...seats.map((seat) => {
      const row = document.createElement('div')
      row.className = 'seat-row'
      if (!seat.included) row.classList.add('excluded')

      const include = document.createElement('input')
      include.type = 'checkbox'
      include.checked = seat.included
      include.setAttribute('aria-label', `Include ${colorName(seat.color)}`)
      include.addEventListener('change', () => {
        sound.click()
        seat.included = include.checked
        saveSeats()
        renderSeats()
      })

      const dot = document.createElement('span')
      dot.className = 'token'
      dot.setAttribute('aria-hidden', 'true')
      dot.style.setProperty('--token-light', TOKEN_LIGHT[seat.color])
      dot.style.setProperty('--token-main', HEX[seat.color])
      dot.style.setProperty('--token-dark', TOKEN_DARK[seat.color])

      const input = document.createElement('input')
      input.className = 'name-input'
      input.type = 'text'
      input.maxLength = 14
      input.placeholder = colorName(seat.color)
      input.value = seat.name
      input.disabled = !seat.included
      input.setAttribute('aria-label', `${colorName(seat.color)} player name`)
      input.addEventListener('input', () => {
        seat.name = input.value.slice(0, 14)
        seat.customName = input.value.trim().length > 0
        saveSeats()
      })

      // Human / CPU segmented switch (Human lights up in the seat's color).
      const kindGroup = document.createElement('div')
      kindGroup.className = 'seg-group'
      kindGroup.setAttribute('role', 'group')
      kindGroup.setAttribute('aria-label', `${colorName(seat.color)} player type`)
      kindGroup.style.setProperty('--seat-color', HEX[seat.color])
      for (const kind of ['human', 'cpu'] as const) {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = `seg ${kind}`
        if (kind === 'human' && seat.color === 'yellow') btn.classList.add('on-light')
        btn.textContent = kind === 'human' ? 'Human' : 'CPU'
        btn.setAttribute('aria-pressed', String(seat.kind === kind))
        btn.disabled = !seat.included
        btn.addEventListener('click', () => {
          if (seat.kind === kind) return
          sound.click()
          seat.kind = kind
          saveSeats()
          renderSeats()
        })
        kindGroup.append(btn)
      }

      row.append(include, dot, input, kindGroup)
      return row
    })
  )
  const includedCount = seats.filter((s) => s.included).length
  const humanCount = seats.filter((s) => s.included && s.kind === 'human').length
  seatSummary.textContent = `${includedCount} ${includedCount === 1 ? 'player' : 'players'} · ${humanCount} ${humanCount === 1 ? 'human' : 'humans'}`
  setupError.hidden = includedCount >= 2
  requireEl<HTMLButtonElement>('start-btn').disabled = includedCount < 2
}

requireEl<HTMLButtonElement>('start-btn').addEventListener('click', () => {
  sound.unlock()
  sound.click()
  normalizeNames()
  saveSeats()
  newGame()
})

requireEl<HTMLButtonElement>('again-btn').addEventListener('click', () => {
  sound.click()
  newGame()
})

requireEl<HTMLButtonElement>('results-newgame-btn').addEventListener('click', () => {
  sound.click()
  showSetup()
})

function showSetup(): void {
  generation++
  clearTimers()
  setupEl.hidden = false
  resultsEl.hidden = true
  overlay.classList.remove('hidden')
  overlay.classList.add('welcome')
  hud.hidden = true
  renderSeats()
}

// ---------- Menu ----------

/** Set while the confirm dialog is open, so ESC can cancel it. */
let closeConfirm: (() => void) | null = null

menuBtn.addEventListener('click', () => {
  sound.click()
  menuPop.hidden = !menuPop.hidden
})

document.addEventListener('click', (e) => {
  if (!menuPop.hidden && !menuPop.contains(e.target as Node) && e.target !== menuBtn)
    menuPop.hidden = true
})

requireEl<HTMLButtonElement>('restart-btn').addEventListener('click', () => {
  menuPop.hidden = true
  askConfirm('Restart with the same players?', () => {
    sound.click()
    newGame()
  })
})

requireEl<HTMLButtonElement>('newgame-btn').addEventListener('click', () => {
  menuPop.hidden = true
  askConfirm('Start a new game? Current progress will be lost.', showSetup)
})

function askConfirm(text: string, onYes: () => void): void {
  confirmText.textContent = text
  confirmEl.hidden = false
  const yes = requireEl<HTMLButtonElement>('confirm-yes')
  const no = requireEl<HTMLButtonElement>('confirm-no')
  const close = (): void => {
    confirmEl.hidden = true
    closeConfirm = null
    yes.removeEventListener('click', yesHandler)
    no.removeEventListener('click', noHandler)
  }
  const yesHandler = (): void => {
    sound.click()
    close()
    onYes()
  }
  const noHandler = (): void => close()
  yes.addEventListener('click', yesHandler)
  no.addEventListener('click', noHandler)
  closeConfirm = close
}

// ---------- Settings panel ----------

const volumeInput = requireEl<HTMLInputElement>('set-volume')
const sfxInput = requireEl<HTMLInputElement>('set-sfx')
const pianoInput = requireEl<HTMLInputElement>('set-piano')
const voiceInput = requireEl<HTMLInputElement>('set-voice')
const musicInput = requireEl<HTMLInputElement>('set-music')
const motionInput = requireEl<HTMLInputElement>('set-motion')

function fillSettingsUi(): void {
  volumeInput.value = String(settings.master)
  sfxInput.checked = settings.sfx
  pianoInput.checked = settings.piano
  voiceInput.checked = settings.voice
  musicInput.checked = settings.music
  motionInput.checked = settings.reduceMotion
}

function updateSoundIcon(): void {
  const muted = settings.master === 0 || (!settings.sfx && !settings.piano && !settings.voice)
  iconSound.hidden = muted
  iconMute.hidden = !muted
  for (const el of welcomeSoundBtn.querySelectorAll('.icon-sound'))
    el.toggleAttribute('hidden', muted)
  for (const el of welcomeSoundBtn.querySelectorAll('.icon-mute'))
    el.toggleAttribute('hidden', !muted)
}

function onSettingsChange(): void {
  settings = {
    master: Number(volumeInput.value),
    sfx: sfxInput.checked,
    piano: pianoInput.checked,
    voice: voiceInput.checked,
    music: musicInput.checked,
    reduceMotion: motionInput.checked
  }
  saveSettings(settings)
  sound.applySettings(settings)
  scene3d.setReduceMotion(settings.reduceMotion)
  updateSoundIcon()
}

for (const input of [volumeInput, sfxInput, pianoInput, voiceInput, musicInput, motionInput]) {
  input.addEventListener('input', onSettingsChange)
}

function toggleSettingsPanel(): void {
  sound.unlock()
  fillSettingsUi()
  settingsPanel.hidden = !settingsPanel.hidden
}

soundBtn.addEventListener('click', toggleSettingsPanel)
welcomeSoundBtn.addEventListener('click', toggleSettingsPanel)

requireEl<HTMLButtonElement>('settings-close').addEventListener('click', () => {
  settingsPanel.hidden = true
})

// ---------- Global input ----------

rollBtn.addEventListener('click', () => {
  sound.unlock()
  doRoll()
})

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    // ESC unwinds from the topmost layer: confirm dialog → menu popup →
    // stop an all-CPU game (nobody else will stop it, so give a way out).
    if (closeConfirm) {
      closeConfirm()
      return
    }
    if (!menuPop.hidden) {
      menuPop.hidden = true
      return
    }
    if (ctrl && ctrl.state.phase !== 'finished' && !hud.hidden && allCpu()) {
      askConfirm('Stop the game and go back to player setup?', showSetup)
    }
    return
  }
  if (e.code === 'Space' && !rollBtn.disabled) {
    e.preventDefault()
    sound.unlock()
    doRoll()
  }
})

// Unlock audio on the first user gesture anywhere (required by browsers).
window.addEventListener(
  'pointerdown',
  () => {
    sound.unlock()
  },
  { once: true }
)

new ResizeObserver(() => scene3d.resize()).observe(canvas)

function loop(now: number): void {
  scene3d.render(now)
  requestAnimationFrame(loop)
}

// ---------- Boot ----------

scene3d.resize()
renderSeats()
fillSettingsUi()
updateSoundIcon()
requestAnimationFrame(loop)

// ---------- Automated smoke-test hook ----------

interface LudoDebugHook {
  state: () => GameState | null
  start: (count?: number) => void
  roll: (value?: number) => void
  clickToken: (tokenId: string) => void
  scene: ThreeScene
}

declare global {
  interface Window {
    __ludo?: LudoDebugHook
  }
}

window.__ludo = {
  state: (): GameState | null => ctrl?.state ?? null,
  start: (count = 4): void => {
    let on = 0
    for (const seat of seats) {
      seat.included = on < count
      on++
    }
    newGame()
  },
  roll: (value?: number): void => doRoll(value as DiceValue | undefined),
  clickToken: (tokenId: string): void => {
    if (!ctrl) return
    const move = ctrl.moves.find((m) => m.tokenId === tokenId)
    if (move) void doMove(move)
  },
  scene: scene3d
}

// Validate the typed IPC bridge once at boot.
void window.ludo.getVersion()
