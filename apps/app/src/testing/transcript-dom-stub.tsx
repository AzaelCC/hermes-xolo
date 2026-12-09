// Vitest stand-in for the 'use dom' transcript: the same props, drawn as native text, so screen tests
// can read the transcript. The DOM component itself needs a WebView or a browser.
import { Text, View } from 'react-native'
import type { TranscriptDomItem } from '../screens/transcript/transcript-dom'

export default function TranscriptDomStub({ items }: { items: TranscriptDomItem[] }) {
  return (
    <View>
      {items.map(item => (
        <View key={item.id}>
          {item.text !== '' && <Text>{item.text}</Text>}
          {item.status && <Text>{item.status}</Text>}
        </View>
      ))}
    </View>
  )
}
