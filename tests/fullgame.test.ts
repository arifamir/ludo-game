import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGame, applyRoll, applyMove } from '../src/engine/game'
import { legalMoves } from '../src/engine/rules'
import { chooseMove } from '../src/ai/bot'
import { createRng, rollDie } from '../src/engine/rng'
import type { GameState, PlayerColor } from '../src/engine/types'

/**
 * Full-game simulations: every game is played to completion by the bot
 * heuristic with random dice. Verifies the rules engine can never deadlock
 * and always produces a winner.
 */

function playGame(players: readonly PlayerColor[], seed: number): GameState {
  const rng = createRng(seed)
  let state = createGame(players)
  let steps = 0
  const maxSteps = 200_000

  while (state.phase !== 'finished') {
    if (++steps > maxSteps) {
      throw new Error(`game did not finish within ${maxSteps} steps (seed ${seed})`)
    }
    if (state.phase === 'awaitingRoll') {
      state = applyRoll(state, rollDie(rng))
    } else {
      const move = chooseMove(state, legalMoves(state))
      assert.ok(move, 'awaitingMove must always have at least one legal move')
      state = applyMove(state, move)
    }
  }
  return state
}

const ROSTERS: readonly (readonly PlayerColor[])[] = [
  ['red', 'yellow'],
  ['red', 'green', 'yellow'],
  ['red', 'green', 'yellow', 'blue']
]

test('200 simulated bot games all terminate with a winner', () => {
  let games = 0
  for (let seed = 1; seed <= 200; seed++) {
    const players = ROSTERS[seed % ROSTERS.length]
    assert.ok(players)
    const state = playGame(players, seed)
    assert.equal(state.phase, 'finished')
    assert.ok(state.winner)
    assert.ok(state.players.includes(state.winner))
    assert.equal(state.finishOrder[0], state.winner)
    games++
  }
  assert.equal(games, 200)
})

test('finished players keep their placement order', () => {
  for (let seed = 300; seed <= 330; seed++) {
    const state = playGame(['red', 'green', 'yellow', 'blue'], seed)
    // First finisher is the winner; order has no duplicates.
    const unique = new Set(state.finishOrder)
    assert.equal(unique.size, state.finishOrder.length)
  }
})
