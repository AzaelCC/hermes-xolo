import { useContext, useState } from 'react'
import { ACTION } from './action-style'
import { Glyph } from './glyph'
import { RowContext } from './row-state'

/** Puts `text` on the clipboard through the host, and says so when that fails. */
export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { copy } = useContext(RowContext)
  const [failed, setFailed] = useState(false)
  return (
    <button
      type="button"
      className={ACTION}
      aria-label={failed ? undefined : label}
      onClick={() => {
        setFailed(false)
        copy(text).catch(() => setFailed(true))
      }}
    >
      <Glyph name="copy" size={14} />
      {failed ? 'Copy failed. Try again' : 'Copy'}
    </button>
  )
}
