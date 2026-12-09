// Design 0002 §7.6 (Session): the transcript as plain text with the reply streaming in, a composer
// that calls `prompt.submit`, and the connection state in a banner.
import type { HostSummary } from '@xolo/data'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button, Text } from 'react-native'
import { useStores } from '../state/provider'
import { Field, Notice, Screen } from './components'
import { ConnectionBanner } from './connection-banner'
import { Transcript } from './transcript'

interface SessionScreenProps {
  host: HostSummary
  sessionId: string
  onSignIn(): void
  showConnection?: boolean
  backLabel?: string
  onBack(): void
}

export function SessionScreen({
  host, sessionId, onSignIn, showConnection = true, backLabel = 'Back to sessions', onBack
}: SessionScreenProps) {
  const { connections, session } = useStores()
  const { status, items, title } = useSyncExternalStore(session.subscribe, session.getState)
  const open = useSyncExternalStore(
    connections.subscribe,
    () => connections.getState().byHost.get(host.id)?.kind === 'open'
  )
  const [text, setText] = useState('')

  useEffect(() => session.open(host.id, sessionId), [session, host.id, sessionId])

  const canSend = open && status === 'ready' && text.trim() !== ''

  function send(): void {
    if (!canSend) return
    void session.send(text)
    setText('')
  }

  return (
    <Screen title={title ?? 'Session'}>
      {showConnection && <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />}
      {status === 'loading' && <Text>Loading session…</Text>}
      {status === 'failed' && (
        <>
          <Notice>Xolo could not load this session.</Notice>
          <Button title="Retry" onPress={() => session.retry()} />
        </>
      )}
      <Transcript items={items} />
      <Field
        label="Message"
        multiline
        value={text}
        onChangeText={setText}
        editable={status === 'ready'}
      />
      <Button title="Send" onPress={send} disabled={!canSend} />
      <Button title={backLabel} onPress={onBack} />
    </Screen>
  )
}
