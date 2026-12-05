import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createGame,
  applyRoll,
  applyMove,
  nextActivePlayer,
  TOKENS_PER_PLAYER
} from '../src/engine/game'
import { legalMoves } from '../src/engine/rules'
import { START_INDEX, trackIndexOf } from '../src/engine/board'
import type { GameState, PlayerColor, Token } from '../src/engine/types'

/** Builds a state with custom token positions for deterministic scenarios. */
function scenario(
  players: readonly PlayerColor[],
  positions: ReadonlyArray<{ id: string; owner: PlayerColor; progress: number }>,
  overrides: Partial<GameState> = {}
): GameState {
  const base = createGame(players)
  const tokens: Token[] = base.tokens.map((t) => {
    const p = positions.find((x) => x.id === t.id)
    return p ? { ...t, progress: p.progress } : t
  })
  return { ...base, tokens, ...overrides }
}

test('createGame: 4 tokens per player, all in yards, red rolls first', () => {
  const state = createGame(['red', 'green', 'yellow', 'blue'])
  assert.equal(state.tokens.length, 4 * TOKENS_PER_PLAYER)
  assert.ok(state.tokens.every((t) => t.progress === -1))
  assert.equal(state.phase, 'awaitingRoll')
  assert.equal(state.currentTurn, 'red')
})

test('only a 6 can leave the yard', () => {
  const state = createGame(['red', 'green'])
  const rolled = applyRoll(state, 3)
  assert.equal(rolled.phase, 'awaitingRoll') // no moves -> turn passed
  assert.ok(rolled.events.some((e) => e.type === 'noMoves'))
  assert.equal(rolled.currentTurn, 'green')

  const six = applyRoll(state, 6)
  assert.equal(six.phase, 'awaitingMove')
  const moves = legalMoves(six)
  assert.equal(moves.length, TOKENS_PER_PLAYER)
  assert.ok(moves.every((m) => m.from === -1 && m.to === 0))
})

test('capture sends opponent home and grants a bonus roll', () => {
  // red at idx 44 (progress 44); green at idx 46 (green progress 33)
  const state = scenario(
    ['red', 'green'],
    [
      { id: 'red-0', owner: 'red', progress: 44 },
      { id: 'green-0', owner: 'green', progress: 33 }
    ],
    { currentTurn: 'red' }
  )
  assert.equal(trackIndexOf('green', 33), 46) // sanity: same cell as red-0 + 2

  const rolled = applyRoll(state, 2)
  const moves = legalMoves(rolled)
  const move = moves.find((m) => m.tokenId === 'red-0')
  assert.ok(move)
  assert.deepEqual([...move.captures], ['green-0'])

  const after = applyMove(rolled, move)
  assert.equal(after.tokens.find((t) => t.id === 'green-0')?.progress, -1)
  assert.equal(after.tokens.find((t) => t.id === 'red-0')?.progress, 46)
  // bonus roll: red keeps the turn
  assert.equal(after.currentTurn, 'red')
  assert.equal(after.phase, 'awaitingRoll')
  assert.ok(after.events.some((e) => e.type === 'capture'))
})

test('safe cells cannot be captured', () => {
  // red rolls 2 onto idx 8 (a star/safe cell) where green stands
  const state = scenario(
    ['red', 'green'],
    [
      { id: 'red-0', owner: 'red', progress: 6 },
      { id: 'green-0', owner: 'green', progress: (8 - START_INDEX.green + 52) % 52 } // idx 8
    ],
    { currentTurn: 'red' }
  )
  const rolled = applyRoll(state, 2)
  const move = legalMoves(rolled).find((m) => m.tokenId === 'red-0')
  assert.ok(move)
  assert.equal(move.captures.length, 0)
  const after = applyMove(rolled, move)
  assert.ok(after.tokens.find((t) => t.id === 'green-0'))
  assert.notEqual(after.tokens.find((t) => t.id === 'green-0')?.progress, -1)
})

test('an exact roll is required to finish', () => {
  const state = scenario(['red', 'green'], [{ id: 'red-0', owner: 'red', progress: 54 }], {
    currentTurn: 'red'
  })
  assert.equal(legalMoves(applyRoll(state, 3)).length, 0) // 57 > 56
  const rolled = applyRoll(state, 2)
  const move = legalMoves(rolled).find((m) => m.tokenId === 'red-0')
  assert.ok(move)
  assert.equal(move.to, 56)
  const after = applyMove(rolled, move)
  assert.equal(after.tokens.find((t) => t.id === 'red-0')?.progress, 56)
  assert.ok(after.events.some((e) => e.type === 'tokenHome'))
})

test('three consecutive sixes forfeit the turn', () => {
  let state = createGame(['red', 'green'])
  state = applyRoll(state, 6)
  state = applyMove(state, legalMoves(state)[0]!)
  assert.equal(state.currentTurn, 'red') // bonus roll after 6
  state = applyRoll(state, 6)
  state = applyMove(state, legalMoves(state).find((m) => m.from !== -1) ?? legalMoves(state)[0]!)
  assert.equal(state.currentTurn, 'red')
  assert.equal(state.consecutiveSixes, 2)
  state = applyRoll(state, 6) // third six -> forfeit
  assert.equal(state.currentTurn, 'green')
  assert.equal(state.consecutiveSixes, 0)
  assert.ok(state.events.some((e) => e.type === 'forfeit'))
})

test('first player to bring all tokens home wins (2 players)', () => {
  const state = scenario(
    ['red', 'green'],
    [
      { id: 'red-0', owner: 'red', progress: 56 },
      { id: 'red-1', owner: 'red', progress: 56 },
      { id: 'red-2', owner: 'red', progress: 56 },
      { id: 'red-3', owner: 'red', progress: 55 }
    ],
    { currentTurn: 'red' }
  )
  const rolled = applyRoll(state, 1)
  const move = legalMoves(rolled).find((m) => m.tokenId === 'red-3')
  assert.ok(move)
  const after = applyMove(rolled, move)
  assert.equal(after.phase, 'finished')
  assert.equal(after.winner, 'red')
  assert.deepEqual([...after.finishOrder], ['red'])
  assert.ok(after.events.some((e) => e.type === 'gameOver'))
})

test('invalid moves are ignored', () => {
  const state = createGame(['red', 'green'])
  const rolled = applyRoll(state, 3)
  const untouched = applyMove(rolled, { tokenId: 'red-0', from: -1, to: 0, captures: [] })
  assert.equal(untouched, rolled) // no legal moves after a 3 with everyone in yards
})

test('nextActivePlayer skips finished players', () => {
  const state = scenario(['red', 'green', 'yellow'], [], {
    finishOrder: ['green'],
    currentTurn: 'red'
  })
  assert.equal(nextActivePlayer(state, 'red'), 'yellow')
  assert.equal(nextActivePlayer(state, 'yellow'), 'red')
})
