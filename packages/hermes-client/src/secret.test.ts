// eslint-disable-next-line no-restricted-imports -- the test checks Node's own inspect output; tests run in Node
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { Secret } from './secret'
import { TEST_TOKEN } from './test-token'

describe('Secret', () => {
  const secret = new Secret(TEST_TOKEN)

  it('gives its value only through reveal()', () => {
    expect(secret.reveal()).toBe(TEST_TOKEN)
  })

  it.each([
    ['String()', () => String(secret)],
    ['a template literal', () => `${secret}`],
    ['concatenation', () => 'value: ' + secret],
    ['JSON.stringify', () => JSON.stringify(secret)],
    ['JSON.stringify of a containing object', () => JSON.stringify({ headers: [{ name: 'X', value: secret }] })],
    ['Node inspect', () => inspect(secret)],
    ['Node inspect of a containing object', () => inspect({ deep: { deeper: { value: secret } } }, { depth: 10 })],
    ['Node inspect showing hidden fields', () => inspect(secret, { showHidden: true })],
    ['Object.keys and a spread', () => JSON.stringify([Object.keys(secret), { ...secret }])],
    ['structuredClone', () => JSON.stringify(structuredClone({ value: secret }))]
  ])('never shows the value through %s', (_how, show) => {
    const shown = show()
    expect(shown).not.toContain(TEST_TOKEN)
  })

  it('reads as Secret(***)', () => {
    expect(String(secret)).toBe('Secret(***)')
    expect(JSON.stringify(secret)).toBe('"Secret(***)"')
    expect(inspect(secret)).toBe('Secret(***)')
  })
})
