// Spike #22 item 5: a 500-message transcript with every kind of rich content. Throwaway code.
export type RichMessage = { id: string; role: 'user' | 'assistant'; text: string }

const FENCE = '```'

export const SHOWCASE = `Here is everything at once.

A code block:

${FENCE}ts
export async function backoff(attempt: number): Promise<void> {
  const ms = Math.min(1000 * 2 ** attempt, 30_000)
  await new Promise(resolve => setTimeout(resolve, ms))
}
${FENCE}

Inline math $e^{i\\pi} + 1 = 0$ and a display equation:

$$
\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
$$

A diagram:

${FENCE}mermaid
flowchart LR
  App -->|ticket| Gateway
  Gateway -->|events| App
  Gateway --> Agent
${FENCE}

And a live card:

::preview{file="widgets/counter.html"}

| Item | Status |
|---|---|
| Markdown | done |
| Math | done |`

export const PREVIEWS: Record<string, string> = {
  'widgets/counter.html': `<div style="padding:12px;border:1px solid #ccc;border-radius:8px;font-family:system-ui">
  <b>Counter card</b> (sandboxed, scripts on)
  <p>Clicks: <span id="n">0</span></p>
  <button onclick="document.getElementById('n').textContent = ++window.c">Click</button>
  <script>window.c = 0</script>
</div>`
}

function filler(i: number): string {
  switch (i % 10) {
    case 1:
      return `Step ${i}: run the build with \`pnpm check\`, then:\n\n${FENCE}bash\npnpm -r test --reporter dot\n${FENCE}`
    case 3:
      return `The cost grows as $O(n \\log n)$ for message ${i}, and the sum $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$.`
    case 5:
      return `- first point for ${i}\n- second point with **bold** and _italic_\n- a [link](https://example.com/${i})`
    case 7:
      return `${FENCE}python\ndef answer_${i}(x):\n    return {"id": ${i}, "x": x * 2}\n${FENCE}`
    default:
      return `Message ${i}. `.repeat(1 + (i % 6)) + 'Plain paragraph text that wraps over a couple of lines on a phone.'
  }
}

export function buildTranscript(count = 500): RichMessage[] {
  const out: RichMessage[] = []
  for (let i = 0; i < count; i++) {
    const role = i % 2 === 0 ? 'user' : 'assistant'
    let text: string
    if (role === 'user') text = `Question ${i}: what about item ${i}?`
    else if (i === 1 || i % 100 === 51) text = SHOWCASE
    else if (i % 50 === 25) text = `${FENCE}mermaid\nsequenceDiagram\n  User->>Hermes: prompt ${i}\n  Hermes-->>User: reply\n${FENCE}`
    else text = filler(i)
    out.push({ id: `m${i}`, role, text })
  }
  return out
}
