import { memo } from 'react'
import { assertNever, type TranscriptItem } from '../model'
import { Message } from './message'
import { NoticeItem } from './notice-item'
import { PluginCardItem } from './plugin-card-item'
import { TurnItem } from './turn-item'
import { UserItem } from './user-item'

export const TranscriptRow = memo(function DrawTranscriptRow({ item }: { item: TranscriptItem }) {
  switch (item.kind) {
    case 'user': return <Message item={item}><UserItem item={item} /></Message>
    case 'turn': return <Message item={item}><TurnItem item={item} /></Message>
    case 'pluginCard': return <PluginCardItem item={item} />
    case 'notice': return <NoticeItem item={item} />
    default: return assertNever(item)
  }
})
