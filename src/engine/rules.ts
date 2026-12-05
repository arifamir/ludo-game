import { FINISH_PROGRESS, HOME_START, YARD_PROGRESS, isSafeIndex, trackIndexOf } from './board'
import type { GameState, Move } from './types'

/**
 * Pure rule functions. No mutation, no side effects.
 */

/** True when the token stands on the shared track. */
function onTrack(progress: number): boolean {
  return progress >= 0 && progress <= 50
}

/** Opponent token ids that would be captured by landing on `to`. */
function capturesAt(state: GameState, to: number): readonly string[] {
  if (!onTrack(to)) return []
  const color = state.currentTurn
  const targetIdx = trackIndexOf(color, to)
  if (isSafeIndex(targetIdx)) return []
  return state.tokens
    .filter(
      (t) =>
        t.owner !== color && onTrack(t.progress) && trackIndexOf(t.owner, t.progress) === targetIdx
    )
    .map((t) => t.id)
}

/**
 * All legal moves for the player whose turn it is, given the rolled dice.
 * Returns [] unless the phase is `awaitingMove` with a dice value set.
 */
export function legalMoves(state: GameState): readonly Move[] {
  if (state.phase !== 'awaitingMove' || state.dice === null) return []
  const dice = state.dice
  const color = state.currentTurn
  const moves: Move[] = []

  for (const token of state.tokens) {
    if (token.owner !== color) continue
    const from = token.progress
    if (from === FINISH_PROGRESS) continue

    if (from === YARD_PROGRESS) {
      // Only a 6 can bring a token out of the yard.
      if (dice === 6) moves.push({ tokenId: token.id, from, to: 0, captures: [] })
      continue
    }

    const to = from + dice
    if (to > FINISH_PROGRESS) continue // exact roll required to finish

    moves.push({ tokenId: token.id, from, to, captures: capturesAt(state, to) })
  }

  return moves
}

/** Number of a color's tokens already home. */
export function tokensFinished(state: GameState, color: GameState['currentTurn']): number {
  return state.tokens.filter((t) => t.owner === color && t.progress === FINISH_PROGRESS).length
}

/** The first home-column progress a token reaches after the shared track. */
export const FIRST_HOME_PROGRESS = HOME_START
