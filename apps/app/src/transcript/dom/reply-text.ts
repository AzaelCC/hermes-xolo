// What is done to a reply's Markdown before it is parsed (design 0005 §6.2).

/**
 * A fenced block, closed or still open. Only a line of the same character, at least as long as the
 * opener, closes it.
 */
const FENCE = /^[ \t]*(?<fence>`{3,}|~{3,})[\s\S]*?(?:^[ \t]*\k<fence>[`~]*[ \t]*$|(?![\s\S]))/.source

const FENCES = new RegExp(FENCE, 'gm')
/** Where a `$` is never a price or math: code, and a bare URL, which an escape would break. */
const KEPT = new RegExp(`${FENCE}|\`[^\`\\n]+\`|https?:\\/\\/[^\\s<>()]+`, 'gm')

/** `text` cut at each match of `pattern`: the matches are the odd-indexed parts. */
function splitAt(text: string, pattern: RegExp): string[] {
  const parts: string[] = []
  let end = 0
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(end, match.index), match[0])
    end = match.index + match[0].length
  }
  return [...parts, text.slice(end)]
}

/** Keeps prices such as `$5 and $10` from pairing into math. */
export function escapeCurrency(markdown: string): string {
  return splitAt(markdown, KEPT)
    .map((segment, index) => (index % 2 === 1 ? segment : escapeCurrencyDollarsPreservingMath(segment)))
    .join('')
}

const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/

const cells = (row: string): number => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).length

/** An opener with nothing after it yet: `**`, `_`, `~~`, or part of a code fence. */
const DANGLING_MARKER = /(?<=^|[\s|>])(?:\*{1,3}|_{1,3}|~{1,2}|`{1,2})$/

const PARTIAL_FENCE = /(?<=\n[ \t>]*)(?:`{1,2}|~{1,2})$/

/** What a streaming reply shows of `markdown`: all of it but the syntax that would show as such. */
export function holdBackUnfinished(markdown: string): string {
  // Split on the fences, the last part is what follows them: empty while one is still open. In
  // code a marker is code, all but the first backticks of the line that will close the fence.
  const inFence = splitAt(markdown, FENCES).at(-1) === ''
  return holdBackHalfTable(markdown.replace(inFence ? PARTIAL_FENCE : DANGLING_MARKER, ''))
}

/**
 * While a reply streams, GFM reads a table's header as a paragraph of pipes until the delimiter row
 * under it is complete. This holds those lines back until they make a table. remend, which
 * streamdown runs for the rest of the unfinished syntax, leaves them.
 */
function holdBackHalfTable(markdown: string): string {
  const parts = splitAt(markdown, FENCES)
  const tail = parts.at(-1) ?? ''
  const lines = tail.split('\n')
  // The block still being written: the lines after the last blank one.
  let start = lines.at(-1) === '' ? lines.length - 1 : lines.length
  while (start > 0 && lines[start - 1]?.trim() !== '') start -= 1
  const header = lines.findIndex((line, index) => index >= start && line.trimStart().startsWith('|'))
  if (header === -1) return markdown
  const delimiter = lines[header + 1]
  if (delimiter !== undefined && DELIMITER_ROW.test(delimiter) && cells(delimiter) === cells(lines[header]!)) {
    return markdown
  }
  // Anything further down means the delimiter row is not coming: show what the agent wrote.
  if (lines.slice(header + 2).some(line => line.trim() !== '')) return markdown
  return [...parts.slice(0, -1), lines.slice(0, header).join('\n')].join('')
}

// The functions below are ported from Hermes Agent's
// apps/desktop/src/lib/markdown-preprocess.ts (MIT), so a price reads as it does on Desktop.

function isEscapedAt(text: string, index: number): boolean {
  let slashCount = 0
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) slashCount += 1
  return slashCount % 2 === 1
}

/** True when the `$` at `index` opens an amount: `$5`, or a prefixed, spaced one such as `R$ 12`. */
function isCurrencyOpenerAt(text: string, index: number): boolean {
  if (text[index] !== '$' || isEscapedAt(text, index) || text[index - 1] === '$' || text[index + 1] === '$') {
    return false
  }
  if (/\d/u.test(text[index + 1] || '')) return true
  return /^[ \u00a0]\d/u.test(text.slice(index + 1, index + 3)) && /^[A-Za-z]$/u.test(text[index - 1] || '')
}

function findClosingSingleDollar(text: string, openingIndex: number): number {
  for (let cursor = openingIndex + 1; cursor < text.length && text[cursor] !== '\n'; cursor += 1) {
    if (text[cursor] !== '$' || isEscapedAt(text, cursor)) continue
    // A `$$` run belongs to display math, not to this inline candidate.
    if (text[cursor - 1] === '$' || text[cursor + 1] === '$') continue
    return cursor
  }
  return -1
}

function isLikelyNumericInlineMath(body: string, followingCharacter: string): boolean {
  const value = body.trim()
  if (!/^\d/u.test(value)) return false
  // Ranges and prose between two prices, such as `$5-$10`, are not balanced math spans.
  if (/[+\-*/=<>^_,;:(]$/u.test(value)) return false
  if (/https?:\/\//iu.test(value)) return false
  if (/^\p{N}/u.test(followingCharacter)) return false
  if (/^[\p{L}\\]/u.test(followingCharacter)) return /\\[A-Za-z]+|[+*/=<>^_{}]/u.test(value)
  return true
}

function opensCompleteInlineMath(text: string, openingIndex: number): boolean {
  const closingIndex = findClosingSingleDollar(text, openingIndex)
  if (closingIndex === -1) return false
  return /^[\p{L}\p{N}\\{([|+\-=_^]/u.test(text.slice(openingIndex + 1, closingIndex))
}

/** Escapes the `$` of a price, and keeps balanced numeric math such as `$4\in A$`. */
function escapeCurrencyDollarsPreservingMath(text: string): string {
  let out = ''
  let copiedThrough = 0
  for (let cursor = 0; cursor < text.length; cursor += 1) {
    if (!isCurrencyOpenerAt(text, cursor)) continue
    const closingIndex = findClosingSingleDollar(text, cursor)
    if (closingIndex !== -1 && !isCurrencyOpenerAt(text, closingIndex) &&
        !opensCompleteInlineMath(text, closingIndex) &&
        isLikelyNumericInlineMath(text.slice(cursor + 1, closingIndex), text[closingIndex + 1] || '')) {
      cursor = closingIndex
      continue
    }
    out += `${text.slice(copiedThrough, cursor)}\\$`
    copiedThrough = cursor + 1
  }
  return out + text.slice(copiedThrough)
}
