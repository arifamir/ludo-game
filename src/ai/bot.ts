import { FINISH_PROGRESS, isSafeIndex, trackIndexOf } from '../engine/board'
import type { GameState, Move, PlayerColor } from '../engine/types'

/**
 * Heuristic bot. Scores every legal move and picks the best.
 * Priorities: capture > finish a token > leave the yard > reach safety
 * > advance the most progressed token. Deterministic given the state.
 */

const SCORE = {
  capture: 1000,
  finish: 900,
  exitYard: 850,
  landSafe: 260,
  leaveSafe: -220,
  advance: 3
} as const

export function scoreMove(state: GameState, move: Move): number {
  let score = move.to * SCORE.advance

  if (move.captures.length > 0) score += SCORE.capture * move.captures.length
  if (move.to === FINISH_PROGRESS) score += SCORE.finish
  if (move.from === -1) score += SCORE.exitYard

  const color = state.currentTurn
  if (move.to >= 0 && move.to <= 50 && isSafeIndex(trackIndexOf(color, move.to))) {
    score += SCORE.landSafe
  }
  if (move.from >= 0 && move.from <= 50 && isSafeIndex(trackIndexOf(color, move.from))) {
    score += SCORE.leaveSafe
  }

  return score
}

/** Best move for the current player, or null when there are none. */
export function chooseMove(state: GameState, moves: readonly Move[]): Move | null {
  let best: Move | null = null
  let bestScore = -Infinity
  for (const move of moves) {
    const score = scoreMove(state, move)
    if (score > bestScore) {
      best = move
      bestScore = score
    }
  }
  return best
}

/** Display name for a color (UI helper shared by HUD and bot status). */
export function colorName(color: PlayerColor): string {
  return color.charAt(0).toUpperCase() + color.slice(1)
}
