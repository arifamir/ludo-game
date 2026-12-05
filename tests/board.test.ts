import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ALL_COLORS,
  HOME_CELLS,
  START_INDEX,
  TRACK_CELLS,
  TRACK_LENGTH,
  YARD_ORIGIN,
  YARD_SLOT_OFFSETS,
  gridCellFor,
  isSafeIndex,
  trackIndexOf
} from '../src/engine/board'

test('track has 52 unique cells within the 15x15 grid', () => {
  assert.equal(TRACK_CELLS.length, TRACK_LENGTH)
  const seen = new Set<string>()
  for (const [row, col] of TRACK_CELLS) {
    assert.ok(row >= 0 && row <= 14 && col >= 0 && col <= 14, `cell out of bounds: ${row},${col}`)
    const key = `${row},${col}`
    assert.ok(!seen.has(key), `duplicate cell ${key}`)
    seen.add(key)
  }
})

test('consecutive track cells are adjacent (incl. wrap-around)', () => {
  for (let i = 0; i < TRACK_LENGTH; i++) {
    const a = TRACK_CELLS[i]
    const b = TRACK_CELLS[(i + 1) % TRACK_LENGTH]
    assert.ok(a && b)
    const chebyshev = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))
    assert.equal(chebyshev, 1, `gap between track index ${i} and ${i + 1}`)
  }
})

test('start cells match START_INDEX and are 13 apart', () => {
  const starts = ALL_COLORS.map((c) => START_INDEX[c])
  assert.deepEqual(
    [...starts].sort((x, y) => x - y),
    [0, 13, 26, 39]
  )
  assert.deepEqual(TRACK_CELLS[START_INDEX.red], [6, 1])
  assert.deepEqual(TRACK_CELLS[START_INDEX.green], [1, 8])
  assert.deepEqual(TRACK_CELLS[START_INDEX.yellow], [8, 13])
  assert.deepEqual(TRACK_CELLS[START_INDEX.blue], [13, 6])
})

test('safe cells are the 4 starts plus 4 star cells', () => {
  assert.equal(
    ALL_COLORS.flatMap((c) => [START_INDEX[c], (START_INDEX[c] + 8) % TRACK_LENGTH]).length,
    8
  )
  assert.ok(isSafeIndex(0) && isSafeIndex(8) && isSafeIndex(13) && isSafeIndex(21))
  assert.ok(isSafeIndex(26) && isSafeIndex(34) && isSafeIndex(39) && isSafeIndex(47))
  assert.ok(!isSafeIndex(1) && !isSafeIndex(9))
})

test('home column entry is adjacent to the 51st track cell for every color', () => {
  for (const color of ALL_COLORS) {
    const lastTrack = gridCellFor(color, 50)
    const entry = HOME_CELLS[color][0]
    assert.ok(entry)
    const chebyshev = Math.max(Math.abs(lastTrack[0] - entry[0]), Math.abs(lastTrack[1] - entry[1]))
    assert.equal(chebyshev, 1, `${color} home entry not adjacent to track`)
  }
})

test('progress maps to the correct track index', () => {
  assert.equal(trackIndexOf('red', 0), 0)
  assert.equal(trackIndexOf('red', 51 - 1), 50)
  assert.equal(trackIndexOf('green', 0), 13)
  assert.equal(trackIndexOf('blue', 12), (39 + 12) % 52)
  assert.deepEqual(gridCellFor('red', 56), [7, 7])
})

test('spec: safe star squares are exactly (2,6), (6,12), (12,8), (8,2)', () => {
  const stars = [
    [2, 6],
    [6, 12],
    [12, 8],
    [8, 2]
  ]
  for (const [row, col] of stars) {
    const idx = TRACK_CELLS.findIndex(([r, c]) => r === row && c === col)
    assert.ok(idx >= 0, `(${row},${col}) is not on the track`)
    assert.ok(isSafeIndex(idx), `(${row},${col}) must be safe`)
  }
  // Exactly 8 safe cells: 4 starts + 4 stars.
  let safeCount = 0
  for (let i = 0; i < TRACK_LENGTH; i++) if (isSafeIndex(i)) safeCount++
  assert.equal(safeCount, 8)
})

test('spec: yards are 6x6 flush to the 15x15 grid corners', () => {
  assert.deepEqual(YARD_ORIGIN.red, { row: 0, col: 0 })
  assert.deepEqual(YARD_ORIGIN.green, { row: 0, col: 9 })
  assert.deepEqual(YARD_ORIGIN.yellow, { row: 9, col: 9 })
  assert.deepEqual(YARD_ORIGIN.blue, { row: 9, col: 0 })
  // Slot offsets stay inside the 6x6 yard.
  for (const [dr, dc] of YARD_SLOT_OFFSETS) {
    assert.ok(dr > 0 && dr < 6 && dc > 0 && dc < 6)
  }
})

test('spec: home columns and start squares match the 15x15 matrix', () => {
  // Starts
  assert.deepEqual(gridCellFor('red', 0), [6, 1])
  assert.deepEqual(gridCellFor('green', 0), [1, 8])
  assert.deepEqual(gridCellFor('yellow', 0), [8, 13])
  assert.deepEqual(gridCellFor('blue', 0), [13, 6])
  // Home columns (entry cells)
  assert.deepEqual(HOME_CELLS.red[0], [7, 1])
  assert.deepEqual(HOME_CELLS.green[0], [1, 7])
  assert.deepEqual(HOME_CELLS.yellow[0], [7, 13])
  assert.deepEqual(HOME_CELLS.blue[0], [13, 7])
  // Home column entries are adjacent to each color's 51st track cell.
  assert.deepEqual(gridCellFor('red', 50), [7, 0])
  assert.deepEqual(gridCellFor('green', 50), [0, 7])
  assert.deepEqual(gridCellFor('yellow', 50), [7, 14])
  assert.deepEqual(gridCellFor('blue', 50), [14, 7])
})
