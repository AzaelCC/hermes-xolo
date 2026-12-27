import { useContext, useState } from 'react'
import { ACTION } from './action-style'
import { Glyph } from './glyph'
import { RowContext } from './row-state'

/** Puts `text` on the clipboard through the host, and reports when that fails. */
export function useCopy(text: string): { failed: boolean; copy(): void } {
  const { copy } = useContext(RowContext)
  const [failed, setFailed] = useState(false)
  return {
    failed,
    copy() {
      setFailed(false)
      copy(text).catch(() => setFailed(true))
    }
  }
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { failed, copy } = useCopy(text)
  return (
    <button type="button" className={ACTION} aria-label={failed ? undefined : label} onClick={copy}>
      <Glyph name="copy" size={14} />
      {failed ? 'Copy failed. Try again' : 'Copy'}
    </button>
  )
}
