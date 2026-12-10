// Design 0002 §7.6 (Session): the transcript with the reply streaming in, a composer that calls
// `prompt.submit`, and the connection state in a banner. Spike #3 prototype: restyled.
import type { HostSummary } from '@xolo/data'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native'
import { Button, Composer, IconButton, Notice, Screen } from '../design/components'
import { useTheme } from '../design/theme'
import { useStores } from '../state/provider'
import { ConnectionBanner } from './connection-banner'
import { useWideSessions } from './sessions-layout'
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
  const theme = useTheme()
  const wide = useWideSessions()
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

  const inset = { paddingHorizontal: theme.space.lg, paddingTop: theme.space.md, gap: theme.space.sm }
  return (
    <Screen
      title={title ?? 'Session'}
      {...(wide ? {} : { subtitle: host.displayName, back: { label: backLabel, onPress: onBack } })}
      actions={<IconButton icon="more" label="Session options" onPress={() => {}} />}
      width="full"
      scroll={false}
    >
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {(showConnection || status !== 'ready') && (
          <View style={inset}>
            {showConnection && <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />}
            {status === 'loading' && <Text style={[theme.type.body, { color: theme.colors.textSecondary }]}>Loading session…</Text>}
            {status === 'failed' && (
              <>
                <Notice>Xolo could not load this session.</Notice>
                <Button title="Retry" onPress={() => session.retry()} />
              </>
            )}
          </View>
        )}
        <View style={{ flex: 1, minHeight: 0 }}>
          <Transcript items={items} />
        </View>
        <Composer value={text} onChangeText={setText} onSend={send} canSend={canSend} editable={status === 'ready'} hostName={host.displayName} />
      </KeyboardAvoidingView>
    </Screen>
  )
}
