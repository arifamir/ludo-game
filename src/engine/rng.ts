import type { DiceValue, Rng } from './types'

/**
 * Mulberry32 — small, fast, well-distributed seeded PRNG.
 * Deterministic: same seed => same sequence (crucial for reproducible tests).
 */
export function createRng(seed: number): Rng {
  let state = seed >>> 0
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
}

/** Rolls a fair six-sided die using the given RNG. */
export function rollDie(rng: Rng): DiceValue {
  return (Math.floor(rng.next() * 6) + 1) as DiceValue
}
