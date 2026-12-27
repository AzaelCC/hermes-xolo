import type { UserItem as Item } from '../model'

const SEND_STATUS: Record<NonNullable<Item['status']>, string> = {
  sending: 'Sending…',
  failed: 'Not sent.'
}

export function UserItem({ item }: { item: Item }) {
  return (
    <div className="ml-auto w-fit max-w-[80%]">
      {/* `bubble`: it has its own room when lifted, which a reply's bare text does not. */}
      <p data-press="bubble" className="rounded-bubble bg-bubble px-[14px] py-[10px] text-message whitespace-pre-wrap">
        {item.text}
      </p>
      {item.status && <p className="mt-1 text-right text-caption text-tertiary">{SEND_STATUS[item.status]}</p>}
    </div>
  )
}
