import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { TextPart } from '../model'
import { createReplyCache, parseBlock, type ReplyCache } from './reply-cache'
import { ReplyContext, ReplyMarkdown } from './reply-markdown'

const openLink = async () => {}

function html(text: string, fields: Partial<TextPart> = {}, cache: ReplyCache = createReplyCache()): string {
  const part: TextPart = { kind: 'text', id: 't', segment: 0, streaming: false, text, ...fields }
  return renderToStaticMarkup(
    <ReplyContext.Provider value={{ cache, openLink }}>
      <ReplyMarkdown part={part} />
    </ReplyContext.Provider>
  )
}

/** What a reader sees: the markup without its tags. */
const visible = (markup: string): string => markup.replace(/<[^>]*>/g, '')

const STREAMED = [
  '## What changed',
  '',
  'Fixed. **The upload** now *waits* for `commit()`, and ~~never~~ races. __Done__ at last.',
  '',
  '| File | Change |',
  '|---|---:|',
  '| `upload.ts` | +2 **-1** |',
  '',
  '```typescript',
  'const receipt = await uploadFile(path)',
  '```',
  '',
  '- See [the run](https://ci.example.com/482) and ***both*** of these.',
  '',
  '> ~~~sh',
  '> pnpm test',
  '> ~~~'
].join('\n')

it('never shows raw syntax while a reply streams, wherever it is cut', () => {
  const raw: string[] = []
  for (let end = 1; end <= STREAMED.length; end += 1) {
    const prefix = STREAMED.slice(0, end)
    const seen = visible(html(prefix, { streaming: true }))
    if (/\*\*|__|~~|```|`|\||\]\(|^#|\*\w|\w\*/.test(seen)) raw.push(`${JSON.stringify(prefix.slice(-12))} -> ${JSON.stringify(seen.slice(-16))}`)
  }
  expect(raw.join('\n')).toBe('')
})

it.each([
  ['an unfinished code fence', 'Run:\n\n```sh\npnpm te', />sh<\/span>.*<pre [^>]*><code>pnpm te<\/code>/],
  ['half a table', '| File | Lines |\n|---|---|\n| `a.ts', /<table>.*<code>a\.ts<\/code>/],
  ['an unclosed emphasis', 'This is **very imp', /<strong>very imp<\/strong>|data-streamdown="strong"/]
])('draws %s as what it will be', (_name, text, expected) => {
  expect(html(text, { streaming: true })).toMatch(expected)
})

it('keeps a table’s header back until its delimiter row arrives, and no longer', () => {
  expect(visible(html('Changes:\n\n| File | Lines |', { streaming: true }))).toBe('Changes:')
  expect(visible(html('Changes:\n\n| File | Lines |\n|---|', { streaming: true }))).toBe('Changes:')
  expect(html('| File | Lines |\n|---|---|', { streaming: true })).toContain('<table>')
  // Code in a header cell does not hide the row's start.
  expect(visible(html('Changes:\n\n| `a.ts` | `b.ts` |', { streaming: true }))).toBe('Changes:')
  // Once the reply is complete, what was never a table shows as written.
  expect(visible(html('| not a table'))).toBe('| not a table')
})

it('typesets $…$ inline and $$…$$ on its own lines with KaTeX', () => {
  const inline = html('The bound is $T \\le 5000$ ms.')
  expect(inline).toContain('class="katex"')
  expect(inline).toContain('mathnormal')
  expect(inline).not.toContain('katex-display')
  expect(html('Then:\n\n$$\n\\sum_{i=1}^{50} x_i\n$$')).toContain('class="katex-display"')
})

it.each([
  'It costs $5 and $10 a month.',
  'From R$ 12.345 to R$ 98.765 this year.',
  'Run `echo $HOME $PATH` first.',
  'See https://example.com/?min=$5&max=$10 for both.'
])('leaves dollars that are not math: %s', text => {
  expect(html(text)).not.toContain('katex')
})

it('leaves a dollar in a bare URL as it is', () => {
  expect(html('https://example.com/?price=$5')).toContain('href="https://example.com/?price=$5"')
})

it('draws http, https and mailto links', () => {
  const markup = html('[a](http://a.example) [b](https://b.example) [c](mailto:c@example.com) d@example.com')
  expect(markup.match(/<a href="[^"]+"/g)).toEqual([
    '<a href="http://a.example"', '<a href="https://b.example"',
    '<a href="mailto:c@example.com"', '<a href="mailto:d@example.com"'
  ])
})

it.each([
  'javascript:alert(1)', 'file:///etc/passwd', 'tel:123', 'xmpp:a@b', 'irc://x', 'data:text/html,x',
  'vscode://open', '/relative', 'notes.md', '#section', '//evil.example'
])('draws a link to %s as plain text', url => {
  const markup = html(`See [the file](${url}) now.`)
  expect(markup).not.toContain('<a')
  expect(visible(markup)).toBe('See the file now.')
})

it('does not turn raw HTML into a script or a live link', () => {
  const markup = html('<a href="javascript:alert(1)">x</a> <script>alert(1)</script> <img src="x" onerror="alert(1)">')
  expect(markup).not.toMatch(/<script|<a|<img|onerror|javascript:/)
})

it('shows an image as its alt text until images are drawn', () => {
  expect(visible(html('![Upload time](timings.svg)'))).toBe('Upload time')
})

it('parses a completed part once, however often it is drawn', () => {
  const parse = vi.fn(parseBlock)
  const cache = createReplyCache(parse)
  const text = 'One.\n\nTwo, with $x$.'
  const first = html(text, {}, cache)
  const parsed = parse.mock.calls.length
  expect(parsed).toBeGreaterThan(0)
  expect(html(text, {}, cache)).toBe(first)
  expect(parse).toHaveBeenCalledTimes(parsed)
})

it('parses again when the same id holds other text of the same length', () => {
  const cache = createReplyCache()
  expect(visible(html('first', {}, cache))).toBe('first')
  expect(visible(html('other', {}, cache))).toBe('other')
})

it('draws a completed part as a streaming one', () => {
  const text = STREAMED
  expect(html(text)).toBe(html(text, { streaming: true }))
})

// Inline, so the stylesheet's `text-align: start` for the other columns does not override it.
it('aligns a column as its delimiter row says', () => {
  const table = html('| File | Lines |\n|:---:|---:|\n| a.ts | 2 |')
  expect(table.match(/style="text-align:center"/g)).toHaveLength(2)
  expect(table.match(/style="text-align:right"/g)).toHaveLength(2)
})

it('keeps a trailing marker inside a code block that is still streaming', () => {
  expect(visible(html('```\na = b *', { streaming: true }))).toContain('a = b *')
})

it.each([
  ['```', '~~~'],
  ['````', '```']
])('keeps code after a line that does not close a %s fence', (fence, line) => {
  const seen = visible(html(`${fence}\n${line}\ncost=$5 *`, { streaming: true }))
  expect(seen).toContain('cost=$5 *')
  expect(seen).not.toContain('\\$')
})
