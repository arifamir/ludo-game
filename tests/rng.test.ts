import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRng, rollDie } from '../src/engine/rng'

test('createRng is deterministic for the same seed', () => {
  const a = createRng(42)
  const b = createRng(42)
  for (let i = 0; i < 100; i++) {
    assert.equal(a.next(), b.next())
  }
})

test('rollDie returns values in 1..6 with roughly uniform distribution', () => {
  const rng = createRng(123)
  const counts = new Map<number, number>()
  const rolls = 60_000
  for (let i = 0; i < rolls; i++) {
    const value = rollDie(rng)
    assert.ok(value >= 1 && value <= 6)
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  // Each face should appear ~1/6 of the time; allow generous tolerance.
  for (const [face, count] of counts) {
    assert.ok(count > rolls / 6 - rolls * 0.03, `face ${face} under-represented: ${count}`)
    assert.ok(count < rolls / 6 + rolls * 0.03, `face ${face} over-represented: ${count}`)
  }
  assert.equal(counts.size, 6)
})
