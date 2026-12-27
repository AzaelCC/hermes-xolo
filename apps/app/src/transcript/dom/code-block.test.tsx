import { act } from 'react'
import { createRoot } from 'test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TextPart } from '../model'
import { createReplyCache } from './reply-cache'
import { ReplyContext, ReplyMarkdown } from './reply-markdown'
import { createOpenStore, RowContext } from './row-state'
import { bundledLanguages, createHighlighter } from './shiki-languages'

// Design 0005 §6.3's list, as written there.
const LISTED = [
  'bash', 'sh', 'shell', 'zsh', 'console', 'diff', 'json', 'jsonc', 'yaml', 'toml', 'ini',
  'markdown', 'html', 'xml', 'css', 'scss', 'javascript', 'typescript', 'jsx', 'tsx', 'python',
  'go', 'rust', 'java', 'kotlin', 'swift', 'c', 'cpp', 'csharp', 'ruby', 'php', 'sql', 'graphql',
  'dockerfile', 'makefile', 'lua', 'powershell'
]

// A line or two that Shiki colours in more than one way.
const SAMPLES: Record<string, string> = {
  bash: 'echo "a" # b', sh: 'echo "a" # b', shell: 'echo "a" # b', zsh: 'echo "a" # b',
  console: '$ echo "a"\nout', diff: '--- a\n+++ b\n-old\n+new', json: '{"a": 1}', jsonc: '{"a": 1} // b',
  yaml: 'a: 1 # b', toml: 'a = "b" # c', ini: '[a]\nb=c ; d', markdown: '# A\n`b` c', html: '<a href="b">c</a>',
  xml: '<a b="c">d</a>', css: 'a { color: red; }', scss: '$a: 1px; b { c: $a; }', javascript: 'const a = "b"',
  typescript: 'const a: string = "b"', jsx: 'const a = <b c="d" />', tsx: 'const a = <b c="d" />',
  python: 'def a(): return "b"', go: 'func a() string { return "b" }', rust: 'fn a() -> u8 { 1 }',
  java: 'class A { int b = 1; }', kotlin: 'fun a(): String = "b"', swift: 'let a: String = "b"',
  c: 'int a = 1; // b', cpp: 'auto a = "b"; // c', csharp: 'var a = "b"; // c', ruby: 'def a\n  "b"\nend',
  php: '<?php $a = "b";', sql: "SELECT a FROM b WHERE c = 'd'", graphql: 'query A { b(c: "d") }',
  dockerfile: 'FROM a\nRUN echo "b"', makefile: 'a: b\n\techo "c" # d', lua: 'local a = "b" -- c',
  powershell: '$a = "b" # c'
}

// The first test to highlight imports the grammars, which a busy machine takes seconds over.
vi.setConfig({ testTimeout: 30_000 })
const until = (check: () => void) => vi.waitFor(async () => {
  await act(async () => {})
  check()
}, { timeout: 20_000 })

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 16))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function render(text: string, fields: Partial<TextPart> = {}, copy = vi.fn(async (_text: string) => {})) {
  const root = createRoot({ textComponentTypes: ['button', 'span', 'p', 'pre', 'code', 'div'] })
  const cache = createReplyCache()
  const open = createOpenStore()
  const draw = (source: string, extra: Partial<TextPart>) => {
    const part: TextPart = { kind: 'text', id: 't', segment: 0, streaming: false, text: source, ...extra }
    return (
      <RowContext value={{ open, copy }}>
        <ReplyContext value={{ cache, openLink: async () => {} }}>
          <ReplyMarkdown part={part} />
        </ReplyContext>
      </RowContext>
    )
  }
  await act(async () => root.render(draw(text, fields)))
  type Node = (typeof root.container)['children'][number]
  const textOf = (node: Node): string => typeof node === 'string' ? node : node.children.map(textOf).join('')
  const all = (match: (node: Exclude<Node, string>) => boolean) => root.container.queryAll(match)
  const tokens = () => all(node => node.props.className === 'xolo-token')
  return {
    copy, textOf, all, tokens,
    code: () => textOf(all(node => node.type === 'code')[0]!),
    colours(theme: 'light' | 'dark') {
      return new Set(tokens().map(token => (token.props.style as Record<string, string>)[`--xolo-code-${theme}`]))
    },
    rerender: (source: string, extra: Partial<TextPart> = fields) => act(async () => root.render(draw(source, extra)))
  }
}

const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``

// First, while nothing has loaded Shiki yet in this file.
it('shows code plain until Shiki has loaded after first paint', async () => {
  const view = await render(fence('typescript', 'const a = 1'))
  expect(view.code()).toBe('const a = 1')
  expect(view.tokens()).toHaveLength(0)
  await until(() => { expect(view.tokens().length).toBeGreaterThan(0) })
  expect(view.code()).toBe('const a = 1')
})

it('lists exactly the languages of design 0005 §6.3', () => {
  expect(Object.keys(bundledLanguages)).toEqual(LISTED)
})

it.each(LISTED)('highlights %s in the light and the dark theme', async language => {
  const code = SAMPLES[language]!
  const view = await render(fence(language, code))
  await until(() => { expect(view.colours('light').size).toBeGreaterThan(1) })
  expect(view.colours('dark').size).toBeGreaterThan(1)
  expect([...view.colours('light'), ...view.colours('dark')]).not.toContain(undefined)
  expect(view.code()).toBe(code)
})

it.each(['haskell', 'py', 'ts', 'mermaid'])('shows %s plain, with its name', async language => {
  // A listed block beside it shows when the highlighter has answered.
  const view = await render(`${fence('bash', SAMPLES.bash!)}\n\n${fence(language, 'a = 1')}`)
  await until(() => { expect(view.tokens().length).toBeGreaterThan(0) })
  const unlisted = view.all(node => node.props.className === 'xolo-code')[1]!
  expect(unlisted.queryAll(node => node.props.className === 'xolo-token')).toHaveLength(0)
  expect(view.textOf(unlisted.queryAll(node => node.type === 'code')[0]!)).toBe('a = 1')
  expect(view.textOf(unlisted.queryAll(node => node.type === 'span')[0]!)).toBe(language)
})

it('copies the block’s source through the host, as it was written', async () => {
  const view = await render(`Run:\n\n${fence('bash', 'echo "$1 costs $5"\n\n  exit 0')}`)
  const button = view.all(node => node.type === 'button')[0]!
  expect(button.props['aria-label']).toBe('Copy code')
  await act(async () => { (button.props.onClick as () => void)() })
  expect(view.copy).toHaveBeenCalledWith('echo "$1 costs $5"\n\n  exit 0')
})

it('says so when copying fails', async () => {
  const view = await render(fence('bash', 'ls'), {}, vi.fn(async () => { throw new Error('no clipboard') }))
  await act(async () => { (view.all(node => node.type === 'button')[0]!.props.onClick as () => void)() })
  expect(view.textOf(view.all(node => node.type === 'button')[0]!)).toContain('Copy failed. Try again')
})

it('draws a block with no language, and an indented one, with Copy', async () => {
  for (const source of ['```\nplain\n```', 'Then:\n\n    plain']) {
    const view = await render(source)
    expect(view.code()).toBe('plain')
    expect(view.all(node => node.type === 'button')).toHaveLength(1)
  }
})

it('keeps the whole of a streaming block on screen, highlighting what it has', async () => {
  const streaming = { streaming: true }
  const view = await render('```typescript\nconst a = 1\n', streaming)
  await until(() => { expect(view.tokens().length).toBeGreaterThan(0) })
  await view.rerender('```typescript\nconst a = 1\nconst b = "two"')
  expect(view.code()).toBe('const a = 1\nconst b = "two"')
  await view.rerender('```typescript\nconst a = 1\nconst b = "two"\n```', { streaming: false })
  await until(() => { expect(view.tokens().map(view.textOf).join('')).toContain('"two"') })
  expect(view.code()).toBe('const a = 1\nconst b = "two"')
})

it('leaves a pre written as raw HTML as it is', async () => {
  const view = await render('<pre>as is</pre>')
  expect(view.all(node => node.type === 'button')).toHaveLength(0)
  expect(view.textOf(view.all(node => node.type === 'pre')[0]!)).toBe('as is')
})

// @streamdown/code brings an engine of its own, and Shiki's limit cut a phone's first line short.
it('highlights with our engine and time limit, not the package’s', async () => {
  const failing = { createScanner: () => { throw new Error('the package’s engine') }, createString: (text: string) => ({ content: text }) }
  const highlighter = await createHighlighter({ themes: ['github-light'], langs: ['typescript'], engine: failing as never })
  vi.spyOn(Date, 'now').mockImplementation((() => { let now = 0; return () => (now += 1_000) })())
  const { tokens } = highlighter.codeToTokens('const receipt = await uploadFile(path)', { lang: 'typescript', theme: 'github-light' })
  expect(new Set(tokens[0]!.map(token => token.color)).size).toBeGreaterThan(2)
})
