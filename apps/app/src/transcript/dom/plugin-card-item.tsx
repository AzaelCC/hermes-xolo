import type { PluginCardItem as Item } from '../model'

export function PluginCardItem({ item }: { item: Item }) {
  return <p className="text-small text-secondary whitespace-pre-wrap">{item.text}</p>
}
