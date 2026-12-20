import type { NoticeItem as Item } from '../model'

export function NoticeItem({ item }: { item: Item }) {
  return <p className="text-center text-small text-secondary whitespace-pre-wrap">{item.text}</p>
}
