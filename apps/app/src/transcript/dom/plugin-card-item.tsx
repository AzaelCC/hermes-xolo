import type { PluginCardItem as Item } from '../model'
import { Glyph } from './glyph'

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** A plugin's words, named as its own and drawn as plain text (design 0005 §6.14). */
export function PluginCardItem({ item }: { item: Item }) {
  return (
    <div className="flex w-full max-w-[520px] flex-col gap-1 rounded-chip border border-solid border-hairline bg-raised px-3.5 py-2.5">
      <p className="flex items-start gap-1.5 text-caption text-tertiary">
        <span className="flex h-[1lh] shrink-0 items-center">
          <Glyph name="plug" />
        </span>
        <span className="min-w-0">
          <span className="font-semibold">{item.pluginId}</span> · plugin card
          {item.at !== undefined && ` · ${clock(item.at)}`}
        </span>
      </p>
      <p className="text-small whitespace-pre-wrap text-primary-text">{item.text}</p>
    </div>
  )
}
