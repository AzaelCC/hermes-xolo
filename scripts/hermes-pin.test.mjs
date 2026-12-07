import { describe, expect, it } from 'vitest'
import { importProblems, importSpecifiers, pinnedCommit, properties } from './hermes-pin.mjs'

const set = { 'a.ts': [], 'b.ts': [], 'a.test.ts': ['vitest'] }

describe('importSpecifiers', () => {
  it('finds imports, re-exports, side-effect and dynamic imports, across lines', () => {
    const source = [
      "import type { X } from './a.js'",
      'import {',
      '  Y,',
      '  Z',
      "} from './b'",
      "export * from './c.js'",
      "export { W as V } from './d.js'",
      "import './e.js'",
      "const m = await import('./f.js')",
      "const s = 'from \"nowhere\"'",
      "const methods = { 'session.foreign.import': 1, 'x': \"import './g.js'\" }"
    ].join('\n')
    expect(importSpecifiers(source).sort()).toEqual(['./a.js', './b', './c.js', './d.js', './e.js', './f.js'])
  })
})

describe('importProblems', () => {
  it('accepts imports inside the set, with or without .js', () => {
    expect(importProblems('a.ts', "import { B } from './b.js'\nexport * from './b'", set)).toEqual([])
  })

  it('rejects a relative import outside the set', () => {
    expect(importProblems('a.ts', "import { C } from './c.js'", set)).toEqual(['a.ts imports ./c.js, outside the vendored set'])
  })

  it('rejects a path into another folder, even when the name is in the set', () => {
    expect(importProblems('a.ts', "import { B } from './node/b.js'", set)).toHaveLength(1)
    expect(importProblems('a.ts', "import { B } from '../b.js'", set)).toHaveLength(1)
  })

  it('allows only the packages listed for the file', () => {
    expect(importProblems('a.test.ts', "import { it } from 'vitest'", set)).toEqual([])
    expect(importProblems('a.ts', "import { it } from 'vitest'", set)).toEqual(['a.ts imports the package vitest, which it may not'])
    expect(importProblems('a.ts', "import fs from 'node:fs'", set)).toHaveLength(1)
  })
})

describe('contract.properties', () => {
  it('round-trips the commit', () => {
    const commit = '7e39facb66f32a81d68f943ab3c033ee5f9909de'
    expect(pinnedCommit(properties(commit, '2026-12-05T22:37:54-08:00'))).toBe(commit)
  })

  it('refuses a file without a full commit hash', () => {
    expect(() => pinnedCommit('commit=7e39facb\n')).toThrow()
  })
})
