import type { PlayerColor } from './types'

/**
 * Static board topology on a 15x15 grid (row, col), 0-indexed.
 *
 * The shared track is a closed loop of 52 cells with 4-fold rotational
 * symmetry: each color's 13-cell segment starts at its start cell.
 * Corner cells of the cross are skipped (diagonal adjacency); home columns
 * are the middle lanes of the four arms; the center is the goal.
 */

export const TRACK_LENGTH = 52
/** Track occupies progress 0..50; home column starts here. */
export const HOME_START = 51
/** Progress value meaning "home" — an exact roll must land here. */
export const FINISH_PROGRESS = 56
export const YARD_PROGRESS = -1

export const ALL_COLORS: readonly PlayerColor[] = ['red', 'green', 'yellow', 'blue']

/** Track index where each color's journey starts. */
export const START_INDEX: Readonly<Record<PlayerColor, number>> = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39
}

/** The 52 shared-track cells, clockwise, starting at red's start cell. */
// prettier-ignore
export const TRACK_CELLS: readonly (readonly [number, number])[] = [
  // red start segment: east along row 6
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  // up the left side of the top arm, across the top edge
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 7], [0, 8],
  // green start segment: down col 8, east along row 6
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], [7, 14], [8, 14],
  // yellow start segment: west along row 8, down col 8
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [14, 7], [14, 6],
  // blue start segment: up col 6, west along row 8
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], [7, 0], [6, 0]
]

/** Home column cells (5), from entry toward the center. Index 0 = entry. */
// prettier-ignore
export const HOME_CELLS: Readonly<Record<PlayerColor, readonly (readonly [number, number])[]>> = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]]
}

/** Top-left (row, col) of each 6x6 yard. */
export const YARD_ORIGIN: Readonly<Record<PlayerColor, { row: number; col: number }>> = {
  red: { row: 0, col: 0 },
  green: { row: 0, col: 9 },
  yellow: { row: 9, col: 9 },
  blue: { row: 9, col: 0 }
}

/** The 4 token slots inside a yard, as (row, col) offsets from yard origin. */
// prettier-ignore
export const YARD_SLOT_OFFSETS: readonly (readonly [number, number])[] = [
  [1.7, 1.7],
  [1.7, 4.3],
  [4.3, 1.7],
  [4.3, 4.3]
]

/** Start cells and star cells are safe: tokens there cannot be captured. */
const SAFE_OFFSETS = [0, 8] as const

export const SAFE_TRACK_INDICES: ReadonlySet<number> = new Set(
  ALL_COLORS.flatMap((color) => SAFE_OFFSETS.map((o) => (START_INDEX[color] + o) % TRACK_LENGTH))
)

/** Thrown-free indexed access for strict TS. */
export function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Board topology error: missing ${what}`)
  return value
}

/** Shared-track index (0..51) for a color's token at the given progress. */
export function trackIndexOf(color: PlayerColor, progress: number): number {
  return (START_INDEX[color] + progress) % TRACK_LENGTH
}

export function isSafeIndex(index: number): boolean {
  return SAFE_TRACK_INDICES.has(index)
}

/** Grid cell (row, col) for any progress value; [7,7] for finished tokens. */
export function gridCellFor(color: PlayerColor, progress: number): readonly [number, number] {
  if (progress <= 50) return must(TRACK_CELLS[trackIndexOf(color, progress)], 'track cell')
  if (progress < FINISH_PROGRESS) {
    return must(HOME_CELLS[color][progress - HOME_START], 'home cell')
  }
  return [7, 7]
}
