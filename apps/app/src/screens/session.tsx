// Design 0002 §7.6 (Session): the transcript as plain text with the reply streaming in, a composer
// that calls `prompt.submit`, and the connection state in a banner.
import type { HostSummary } from '@xolo/data'
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { Button, Composer, EmptyState, Notice, Screen, Text, useStyles, useTheme, type Theme } from '../design'
import { useStores } from '../state/provider'
import { ConnectionBanner } from './connection-banner'
import { Transcript } from './transcript'

interface SessionScreenProps {
  host: HostSummary
  sessionId: string
  onSignIn(): void
  showConnection?: boolean
  /** Absent beside the sidebar, which is already the way to the other sessions. */
  onBack?(): void
}

export function SessionScreen({ host, sessionId, onSignIn, showConnection = true, onBack }: SessionScreenProps) {
  const { connections, session } = useStores()
  const { status, transcript, title } = useSyncExternalStore(session.subscribe, session.getState)
  const open = useSyncExternalStore(
    connections.subscribe,
    () => connections.getState().byHost.get(host.id)?.kind === 'open'
  )
  const [text, setText] = useState('')
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null)
  // The composer is docked, so a sent message would land below the fold. Following the reply as it
  // grows comes with the rich transcript (design 0005 §6.13).
  const showSent = useRef(false)
  const styles = useStyles(makeStyles)
  // Chromium makes a scroller with nothing to focus inside it a tab stop of its own, so it needs a
  // name. A region, not a log: a log would read the reply out piece by piece.
  const named = useTheme().desktop ? { role: 'region' as const, 'aria-label': 'Conversation' } : {}

  useEffect(() => session.open(host.id, sessionId), [session, host.id, sessionId])

  const canSend = open && status === 'ready' && text.trim() !== ''

  function send(): void {
    if (!canSend) return
    showSent.current = true
    void session.send(text)
    setText('')
  }

  return (
    <Screen
      title={title ?? 'Session'}
      subtitle={host.displayName}
      back={onBack && { label: 'Back to sessions', onPress: onBack }}
      width="full"
      scroll={false}
      footer={(
        <Composer
          value={text}
          onChangeText={setText}
          onSend={send}
          canSend={canSend}
          editable={status === 'ready'}
          hostName={host.displayName}
        />
      )}
    >
      {showConnection && (
        <View style={styles.connection}>
          <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />
        </View>
      )}
      <ScrollView
        {...named}
        ref={scroller}
        testID="transcript"
        style={styles.scroll}
        contentContainerStyle={styles.column}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (!showSent.current) return
          showSent.current = false
          scroller.current?.scrollToEnd()
        }}
      >
        {status === 'loading' && <Text tone="tertiary">Loading session…</Text>}
        {status === 'failed' && (
          <>
            <Notice>Xolo could not load this session.</Notice>
            <Button title="Retry" onPress={() => session.retry()} />
          </>
        )}
        {status === 'ready' && transcript.items.length === 0 && <EmptyState message="No messages yet." />}
        <Transcript items={transcript.items} />
      </ScrollView>
    </Screen>
  )
}

const makeStyles = (t: Theme) => {
  // The reading column with the transcript's gutters inside it, so the text lines up with the composer.
  const column = {
    width: '100%', maxWidth: t.layout.readingWidth + 2 * t.space.transcriptGutter,
    alignSelf: 'center', paddingHorizontal: t.space.transcriptGutter
  } as const
  return StyleSheet.create({
    connection: { ...column, paddingTop: t.space.md },
    scroll: { flex: 1, minHeight: 0 },
    // A short conversation sits on the composer, as in the mockups.
    column: {
      ...column, flexGrow: 1, justifyContent: 'flex-end', paddingVertical: t.space.lg,
      gap: t.desktop ? t.space.desktopTranscriptBlockGap : t.space.transcriptBlockGap
    }
  })
}
