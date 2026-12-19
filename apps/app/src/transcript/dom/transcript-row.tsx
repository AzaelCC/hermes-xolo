import { memo } from 'react'
import { assertNever, type TranscriptItem } from '../model'
import { NoticeItem } from './notice-item'
import { PluginCardItem } from './plugin-card-item'
import { TurnItem } from './turn-item'
import { UserItem } from './user-item'

export const TranscriptRow = memo(function DrawTranscriptRow({ item }: { item: TranscriptItem }) {
  switch (item.kind) {
    case 'user': return <UserItem item={item} />
    case 'turn': return <TurnItem item={item} />
    case 'pluginCard': return <PluginCardItem item={item} />
    case 'notice': return <NoticeItem item={item} />
    default: return assertNever(item)
  }
})
