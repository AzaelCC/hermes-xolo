import { useContext, useState } from 'react'
import type { TurnError } from '../model'
import { ACTION } from './action-style'
import { Glyph } from './glyph'
import { RowContext } from './row-state'

/** A failed turn's end: the host's message as it is, with none of Xolo's wording (§4.3, §6.12). */
export function FailedBanner({ error }: { error: TurnError | undefined }) {
  const { copy } = useContext(RowContext)
  const [copyFailed, setCopyFailed] = useState(false)
  const message = error?.message ?? ''
  return (
    <div role="alert" className="flex gap-2 rounded-chip bg-danger-surface px-4 py-3">
      {/* As tall as the first line, so the glyph sits beside it at any text size. */}
      <span className="flex h-[1lh] shrink-0 items-center text-small text-danger">
        <Glyph name="alert" />
      </span>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p className="text-small whitespace-pre-wrap text-primary-text">
          <span className="font-semibold text-danger">The turn failed.</span>
          {message !== '' && ` ${message}`}
        </p>
        {message !== '' && (
          <button
            type="button"
            className={ACTION}
            onClick={() => {
              setCopyFailed(false)
              copy(message).catch(() => setCopyFailed(true))
            }}
          >
            <Glyph name="copy" size={14} />
            {copyFailed ? 'Copy failed. Try again' : 'Copy error'}
          </button>
        )}
      </div>
    </div>
  )
}
