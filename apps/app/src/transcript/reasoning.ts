// Reading the readable text out of a stored assistant row's `reasoning_details` envelope. Ported
// from Hermes Desktop (apps/desktop/src/lib/chat-messages/parts.ts, `reasoningTextFromDetails`) at
// the commit pinned in spec/hermes/contract.properties. MIT, credited in NOTICE.

/**
 * The readable reasoning in one `reasoning_details` value, its blocks separated by a blank line,
 * or '' when it carries none. Accepts plain text, a JSON string, an array of detail entries and
 * the provider carriers nested inside them. Opaque replay fields (signatures, projections, data)
 * and encrypted or redacted kinds are never read, and a malformed envelope yields nothing.
 */
export function reasoningTextFromDetails(details: unknown): string {
  let blocks = details

  if (typeof blocks === 'string') {
    const trimmed = blocks.trim()
    // Some persisted rows hold plain reasoning text rather than a JSON envelope.
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return trimmed
    try {
      blocks = JSON.parse(trimmed) as unknown
    } catch {
      // A malformed structured envelope is replay metadata, not display text.
      return ''
    }
  }

  const prose: string[] = []

  const push = (value: unknown): void => {
    if (typeof value !== 'string') return
    const trimmed = value.trim()
    if (trimmed !== '' && !prose.includes(trimmed)) prose.push(trimmed)
  }

  // Nested carrier internals: only genuinely readable reasoning kinds. A native
  // `.native_assistant` carrier wraps signed thinking plus the public answer inside
  // `messages[].content[]`; its `text` blocks are the answer, not reasoning, and
  // signatures/projections/data are opaque replay fields.
  const walkNested = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walkNested(item)
      return
    }
    if (typeof node !== 'object' || node === null) return

    const record = node as Record<string, unknown>
    const kind = typeof record.type === 'string' ? record.type : ''
    if (kind === 'reasoning.summary') push(record.summary)
    else if (kind === 'reasoning.text') push(record.text)
    else if (typeof record.thinking === 'string') push(record.thinking)

    for (const [key, value] of Object.entries(record)) {
      if (key === 'signature' || key === 'projection' || key === 'data' || key === 'type') continue
      if (value !== null && typeof value === 'object') walkNested(value)
    }
  }

  for (const block of Array.isArray(blocks) ? blocks : [blocks]) {
    if (typeof block === 'string') {
      push(block)
      continue
    }
    if (typeof block !== 'object' || block === null) continue

    // Top-level blocks are provider reasoning-detail entries; recognized prose fields
    // (summary, thinking, content, text) are display text.
    const record = block as Record<string, unknown>
    const value = [record.summary, record.thinking, record.content, record.text].find(
      candidate => typeof candidate === 'string' && candidate.trim() !== ''
    )
    push(value)
    walkNested(block)
  }

  return prose.join('\n\n').trim()
}
