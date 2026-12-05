/**
 * Core game types. Pure data — no DOM, no Electron.
 * The engine is a set of pure functions over immutable state.
 */

/** The four player colors in classic Ludo. */
export type PlayerColor = 'red' | 'green' | 'yellow' | 'blue'

/** Standard six-sided die value. */
export type DiceValue = 1 | 2 | 3 | 4 | 5 | 6

/** Turn state machine phases. */
export type GamePhase = 'awaitingRoll' | 'awaitingMove' | 'finished'

/**
 * One token. `progress` encodes the whole board position:
 * - `-1`        : in the yard
 * - `0..50`     : on the shared 52-cell track (51 cells from own start)
 * - `51..55`    : in own home column (5 cells)
 * - `56`        : home / finished (exact roll required)
 */
export interface Token {
  readonly id: string
  readonly owner: PlayerColor
  readonly progress: number
}

/** A single legal move for the current player. */
export interface Move {
  readonly tokenId: string
  /** Progress before the move. */
  readonly from: number
  /** Progress after the move. */
  readonly to: number
  /** Ids of opponent tokens captured by this move. */
  readonly captures: readonly string[]
}

export type GameEventType =
  'roll' | 'forfeit' | 'noMoves' | 'move' | 'capture' | 'tokenHome' | 'playerFinished' | 'gameOver'

/** Events emitted by the last state transition, for UI (toasts, sounds). */
export interface GameEvent {
  readonly type: GameEventType
  readonly color?: PlayerColor
  readonly tokenId?: string
}

/** Full immutable game state. */
export interface GameState {
  readonly phase: GamePhase
  readonly players: readonly PlayerColor[]
  readonly tokens: readonly Token[]
  readonly currentTurn: PlayerColor
  /** Dice value of the current roll; null when awaiting a roll. */
  readonly dice: DiceValue | null
  /** Consecutive sixes rolled by the current player (3 forfeits the turn). */
  readonly consecutiveSixes: number
  /** Players who got all 4 tokens home, in finishing order. */
  readonly finishOrder: readonly PlayerColor[]
  readonly winner: PlayerColor | null
  /** Events produced by the transition that created this state. */
  readonly events: readonly GameEvent[]
}

/** Deterministic RNG interface so tests can reproduce any game. */
export interface Rng {
  /** Returns a float in [0, 1). */
  next(): number
}
