import { useContext, useState } from 'react'
import type { UserItem as Item } from '../model'
import { FeelContext } from './feel-context'

const SEND_STATUS: Record<NonNullable<Item['status']>, string> = {
  sending: 'Sending…',
  failed: 'Not sent.'
}

export function UserItem({ item }: { item: Item }) {
  const { send, memory, flying } = useContext(FeelContext)
  const [rises] = useState(() => {
    if (send !== 'rise' || !item.id.startsWith('u:local:')) return false
    const first = memory.sent.get(item.id)
    if (first === undefined) memory.sent.set(item.id, Date.now())
    return first === undefined || Date.now() - first < 100
  })
  // "Sending…" would change the row's height under a moving bubble.
  const status = item.status === 'sending' && send !== 'today' ? undefined : item.status
  return (
    <div
      className={`ml-auto w-fit max-w-[80%] ${rises ? 'xolo-rise' : ''}`}
      style={flying === item.id ? { visibility: 'hidden' } : undefined}
    >
      {/* `bubble`: it has its own room when lifted, which a reply's bare text does not. */}
      <p data-press="bubble" className="rounded-bubble bg-bubble px-[14px] py-[10px] text-message whitespace-pre-wrap">
        {item.text}
      </p>
      {status && <p className="mt-1 text-right text-caption text-tertiary">{SEND_STATUS[status]}</p>}
    </div>
  )
}
