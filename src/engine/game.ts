import { FINISH_PROGRESS, YARD_PROGRESS } from './board'
import { legalMoves } from './rules'
import { rollDie } from './rng'
import type {
  DiceValue,
  GameEvent,
  GamePhase,
  GameState,
  Move,
  PlayerColor,
  Rng,
  Token
} from './types'

/**
 * Game state machine. Every transition is a pure function returning a new
 * immutable state; `events` describes what happened for UI consumption.
 */

export const TOKENS_PER_PLAYER = 4

/** Creates a fresh game. All tokens start in their yards. */
export function createGame(players: readonly PlayerColor[]): GameState {
  const tokens: Token[] = []
  for (const color of players) {
    for (let i = 0; i < TOKENS_PER_PLAYER; i++) {
      tokens.push({ id: `${color}-${i}`, owner: color, progress: YARD_PROGRESS })
    }
  }
  const first = players[0]
  if (!first) throw new Error('A game needs at least one player')
  return {
    phase: 'awaitingRoll',
    players,
    tokens,
    currentTurn: first,
    dice: null,
    consecutiveSixes: 0,
    finishOrder: [],
    winner: null,
    events: []
  }
}

/** Next player in turn order who has not finished, starting after `after`. */
export function nextActivePlayer(state: GameState, after: PlayerColor): PlayerColor {
  const order = state.players
  const from = order.indexOf(after)
  for (let step = 1; step <= order.length; step++) {
    const candidate = order[(from + step) % order.length]
    if (candidate !== undefined && !state.finishOrder.includes(candidate)) return candidate
  }
  return after
}

/** Rolls a random die and applies it. */
export function rollDice(state: GameState, rng: Rng): GameState {
  return applyRoll(state, rollDie(rng))
}

/**
 * Applies a dice value to an `awaitingRoll` state:
 * - three consecutive sixes forfeit the turn
 * - no legal moves passes the turn
 * - otherwise enters `awaitingMove`
 */
export function applyRoll(state: GameState, value: DiceValue): GameState {
  if (state.phase !== 'awaitingRoll') return state

  const color = state.currentTurn
  const events: GameEvent[] = [{ type: 'roll', color }]
  const sixes = value === 6 ? state.consecutiveSixes + 1 : 0

  if (sixes >= 3) {
    events.push({ type: 'forfeit', color })
    return {
      ...state,
      phase: 'awaitingRoll',
      currentTurn: nextActivePlayer(state, color),
      dice: value,
      consecutiveSixes: 0,
      events
    }
  }

  const withDice: GameState = {
    ...state,
    phase: 'awaitingMove',
    dice: value,
    consecutiveSixes: sixes
  }
  const moves = legalMoves(withDice)

  if (moves.length === 0) {
    events.push({ type: 'noMoves', color })
    return {
      ...withDice,
      phase: 'awaitingRoll',
      currentTurn: nextActivePlayer(state, color),
      consecutiveSixes: 0,
      events
    }
  }

  return { ...withDice, phase: 'awaitingMove', events }
}

/**
 * Applies a legal move: moves the token, resolves captures, detects
 * finished players, grants bonus rolls (six or capture) and advances turns.
 * Invalid moves are ignored (state returned unchanged).
 */
export function applyMove(state: GameState, move: Move): GameState {
  if (state.phase !== 'awaitingMove' || state.dice === null) return state

  const legal = legalMoves(state)
  const valid = legal.find((m) => m.tokenId === move.tokenId)
  if (!valid) return state

  const dice = state.dice
  const color = state.currentTurn
  const events: GameEvent[] = [{ type: 'move', color, tokenId: move.tokenId }]

  const captured = new Set(valid.captures)
  const tokens = state.tokens.map((t) => {
    if (t.id === move.tokenId) return { ...t, progress: valid.to }
    if (captured.has(t.id)) {
      events.push({ type: 'capture', color: t.owner, tokenId: t.id })
      return { ...t, progress: YARD_PROGRESS }
    }
    return t
  })

  if (valid.to === FINISH_PROGRESS) {
    events.push({ type: 'tokenHome', color, tokenId: move.tokenId })
  }

  // Did the mover get all tokens home?
  let finishOrder = state.finishOrder
  let phase: GamePhase = state.phase
  let winner = state.winner
  const moverDone = tokens.every((t) => t.owner !== color || t.progress === FINISH_PROGRESS)
  if (moverDone && !finishOrder.includes(color)) {
    finishOrder = [...finishOrder, color]
    events.push({ type: 'playerFinished', color })
    if (finishOrder.length >= state.players.length - 1) {
      phase = 'finished'
      // The winner is the FIRST player to bring all tokens home;
      // the game ends once only one player remains (they take last place).
      winner = finishOrder[0] ?? color
      events.push({ type: 'gameOver', color })
    }
  }

  const result: GameState = { ...state, tokens, finishOrder, phase, winner }

  if (phase === 'finished') {
    return { ...result, dice: null, events }
  }

  // A six or a capture grants a bonus roll — unless the player just finished.
  const bonus = (dice === 6 || valid.captures.length > 0) && !moverDone
  if (bonus) {
    return { ...result, phase: 'awaitingRoll', dice: null, events }
  }

  return {
    ...result,
    phase: 'awaitingRoll',
    dice: null,
    consecutiveSixes: 0,
    currentTurn: nextActivePlayer(state, color),
    events
  }
}
