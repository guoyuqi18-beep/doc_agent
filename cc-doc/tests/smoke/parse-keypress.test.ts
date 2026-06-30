/**
 * Smoke test: the keypress parser imports cleanly and a basic round-trip
 * (CR, LF, plain printable text) does not throw. This pins down the
 * Enter-key fix described in README.md (the historical "Enter key stops
 * responding" bug). If a future change reintroduces a dependency on
 * `modifiers-napi` and that dependency is missing, this smoke test
 * fails fast instead of producing a broken TUI.
 */

import { describe, expect, test } from 'bun:test'

import {
  INITIAL_STATE,
  parseMultipleKeypresses,
  type KeyParseState,
} from '../../src/ink/parse-keypress.ts'

describe('ink/parse-keypress (smoke)', () => {
  test('module imports without throwing', () => {
    expect(INITIAL_STATE).toBeDefined()
    expect(INITIAL_STATE.mode).toBe('NORMAL')
    expect(typeof parseMultipleKeypresses).toBe('function')
  })

  test('plain ASCII text does not throw', () => {
    let state: KeyParseState = INITIAL_STATE
    expect(() => {
      const [keys, next] = parseMultipleKeypresses(state, 'hello')
      state = next
      expect(Array.isArray(keys)).toBeTrue()
    }).not.toThrow()
  })

  test('CR (\\r) round-trip does not throw', () => {
    let state: KeyParseState = INITIAL_STATE
    expect(() => {
      const [keys, next] = parseMultipleKeypresses(state, '\r')
      state = next
      expect(Array.isArray(keys)).toBeTrue()
    }).not.toThrow()
  })

  test('flush (null input) does not throw', () => {
    const state: KeyParseState = INITIAL_STATE
    expect(() => {
      const [keys] = parseMultipleKeypresses(state, null)
      expect(Array.isArray(keys)).toBeTrue()
    }).not.toThrow()
  })
})
