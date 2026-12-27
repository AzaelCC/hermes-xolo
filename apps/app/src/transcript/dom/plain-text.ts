// A reply's Markdown as a screen reader should say it (design 0005 §10): the words, without the
// syntax. It is for announcing only, so it needs no full parser.

const FENCE_LINE = /^[ \t]*(?:`{3,}|~{3,}).*$/

function inline(line: string): string {
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(`+)(.+?)\1/g, '$2')
    .replace(/(\*\*|__|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?=\S)([^_]*?\S)_(?![\w_])/g, '$1')
}

export function plainText(markdown: string): string {
  const out: string[] = []
  let inCode = false
  for (const line of markdown.split('\n')) {
    if (FENCE_LINE.test(line)) {
      inCode = !inCode
      continue
    }
    if (inCode) {
      out.push(line)
      continue
    }
    // A table's delimiter row and a rule say nothing.
    if (/^[\s|:*_-]*-{3,}[\s|:*_-]*$/.test(line) || /^\s*\|?\s*:?-+:?\s*\|/.test(line)) continue
    const text = line.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?)/, '')
    out.push(inline(/^\s*\|/.test(text)
      ? text.replace(/^\s*\|\s*|\s*\|\s*$/g, '').replace(/\s*\|\s*/g, ', ')
      : text))
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
