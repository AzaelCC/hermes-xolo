// Design 0002 §7.6 (Session): the transcript with the reply streaming in, a composer
// that calls `prompt.submit`, and design 0005 §9's connection bar under the top bar.
import type { HostSummary } from '@xolo/data'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { BackHandler, Keyboard, Platform, StyleSheet, View } from 'react-native'
import {
  Button, Composer, ConnectionBar, EmptyState, Notice, Screen, Text, useStyles, type Theme
} from '../design'
import { useNavHold } from '../feel/nav-hold'
import { contentReady } from '../feel/nav-ready'
import { useReduceMotion } from '../feel/reduce-motion'
import { useSendFlight } from '../feel/send-flight'
import { activeTurn, BAR_MIN_HEIGHT } from '../feel/steps'
import { ActivityBar } from '../feel/steps-bar'
import { useVariants, variants } from '../feel/variants'
import { connectionBarUsesClock } from '../state/connection-bar'
import { useStores } from '../state/provider'
import { Transcript } from '../transcript/transcript'
import { useSecondNow } from './use-second-now'

// THROWAWAY (#193): the desktop build's versions are switched from a debugger.
if (Platform.OS === 'web' && typeof window !== 'undefined') Object.assign(window, { xoloVariants: variants })

interface SessionScreenProps {
  host: HostSummary
  sessionId: string
  onSignIn(): void
  /** Absent beside the sidebar, which is already the way to the other sessions. */
  onBack?(): void
}

export function SessionScreen({ host, sessionId, onSignIn, onBack }: SessionScreenProps) {
  const { composerDrafts, connections, foreground, session } = useStores()
  const current = useSyncExternalStore(session.subscribe, session.getState)
  const sameSession = current.hostId === host.id && current.sessionId === sessionId
  const status = sameSession ? current.status : 'loading'
  const title = sameSession ? current.title : undefined
  const connectionsState = useSyncExternalStore(connections.subscribe, connections.getState)
  const open = connectionsState.byHost.get(host.id)?.kind === 'open'
  // The bar hides until the session loaded once; after that a connecting attempt is a reconnect.
  const loaded = status === 'ready'
  const empty = loaded && current.transcript.items.length === 0
  const connection = connectionsState.byHost.get(host.id)
  // Offline is a static row: it needs no clock even while the connection underneath waits.
  const now = useSecondNow(
    connectionsState.online !== false && connectionBarUsesClock(connection, loaded)
  )
  const bar = connections.bar(host.id, host.displayName, loaded, now)
  const reason = bar?.text
  const draft = useMemo(
    () => composerDrafts.open(host.id, sessionId),
    [composerDrafts, host.id, sessionId]
  )
  const draftState = useSyncExternalStore(draft.subscribe, draft.getState)
  const text = draftState.text
  const flushDraft = useCallback(() => { draft.flush() }, [draft])
  const changeDraft = useCallback((next: string) => { draft.change(next) }, [draft])
  const styles = useStyles(makeStyles)

  useEffect(() => session.open(host.id, sessionId), [session, host.id, sessionId])
  useEffect(() => {
    draft.start()
    return () => { draft.dispose() }
  }, [draft])
  // The app leaving the foreground saves at once, before timers stop on a phone.
  useEffect(() => foreground.subscribe(() => {
    if (!foreground.getState()) draft.flush()
  }), [foreground, draft])

  const canSend = open && status === 'ready' && text.trim() !== ''

  const { steps, send: sendMotion } = useVariants()
  const reduce = useReduceMotion()
  const flight = useSendFlight(sendMotion === 'fly' && !reduce, Keyboard.dismiss)
  const active = steps !== 'today' && loaded ? activeTurn(current.transcript.items) : undefined
  const [panelRequest, setPanelRequest] = useState<{ seq: number; close?: boolean }>({ seq: 0 })
  const [panelOpen, setPanelOpen] = useState(false)
  const [linesShown, setLinesShown] = useState(0)
  const [barHeight, setBarHeight] = useState(BAR_MIN_HEIGHT)
  const panelChanged = useCallback(async (next: boolean) => { setPanelOpen(next === true) }, [])
  const lineShown = useCallback(async () => { setLinesShown(count => count + 1) }, [])
  const feel = useMemo(() => ({
    motion: { steps, send: sendMotion, reduce, bar: barHeight },
    sent: flight.sent, landed: flight.landed, revealed: flight.revealed,
    panelRequest, panelChanged, lineShown
  }), [steps, sendMotion, reduce, barHeight, flight.sent, flight.landed, flight.revealed, panelRequest, panelChanged, lineShown])

  // Back closes the steps before it leaves the session.
  useNavHold(panelOpen)
  useEffect(() => {
    if (!panelOpen || Platform.OS !== 'android') return
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      setPanelRequest(last => ({ seq: last.seq + 1, close: true }))
      return true
    })
    return () => listener.remove()
  }, [panelOpen])

  const nothingToPaint = empty || status === 'failed'
  useEffect(() => {
    if (nothingToPaint) contentReady()
  }, [nothingToPaint])

  const sending = useRef(false)
  async function send(): Promise<void> {
    if (!canSend || sending.current) return
    sending.current = true
    const flies = await flight.start(text)
    if (!flies && Platform.OS !== 'web' && sendMotion !== 'today') Keyboard.dismiss()
    sending.current = false
    const sent = draft.beginSend()
    if (sent === undefined) return
    const accepted = await session.send(sent)
    if (accepted) draft.accepted(sent)
    else draft.refused(sent)
  }

  return (
    <View ref={flight.root} collapsable={false} style={styles.root}>
    <Screen
      title={title ?? 'Session'}
      subtitle={host.displayName}
      back={onBack && { label: 'Back to sessions', onPress: onBack }}
      width="full"
      scroll={false}
      footer={(
        <>
        <ActivityBar
          active={active}
          reduce={reduce}
          expanded={panelOpen}
          onPress={() => setPanelRequest(last => ({ seq: last.seq + 1 }))}
          onHeight={setBarHeight}
          {...(steps === 'settle' ? { holdFor: linesShown } : {})}
        />
        <Composer
          inputRef={flight.input}
          value={text}
          onChangeText={changeDraft}
          onSend={() => { void send() }}
          onBlur={flushDraft}
          notice={draftState.notice}
          canSend={canSend}
          editable={status === 'ready'}
          hostName={host.displayName}
          reason={reason}
        />
        </>
      )}
    >
      {bar && (
        <ConnectionBar
          tone={bar.tone}
          message={bar.text}
          announcement={bar.announcement}
          busy={bar.kind === 'connecting'}
        >
          {bar.action === 'retry' && (
            <Button title="Retry now" variant="quiet" onPress={() => connections.current(host.id)?.wake()} />
          )}
          {bar.action === 'signIn' && <Button title="Sign in" variant="primary" onPress={onSignIn} />}
        </ConnectionBar>
      )}
      {loaded && !empty ? (
        <View ref={flight.transcript} collapsable={false} style={styles.transcript}>
          <Transcript key={JSON.stringify([host.id, sessionId])} session={session} connected={open} feel={feel} />
        </View>
      ) : (
        <View style={styles.state}>
          {empty && <EmptyState message="No messages yet." />}
          {status === 'loading' && <Text tone="tertiary">Loading session…</Text>}
          {status === 'failed' && (
            <>
              <Notice>Xolo could not load this session.</Notice>
              <Button
                title="Retry"
                disabled={reason !== undefined}
                reason={reason}
                onPress={() => session.reload()}
              />
            </>
          )}
        </View>
      )}
    </Screen>
    {flight.overlay}
    </View>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  transcript: { flex: 1, minHeight: 0 },
  state: {
    flex: 1, width: '100%', maxWidth: t.layout.readingWidth + 2 * t.space.transcriptGutter,
    alignSelf: 'center', justifyContent: 'flex-end', paddingHorizontal: t.space.transcriptGutter,
    paddingVertical: t.space.lg, gap: t.space.transcriptBlockGap
  }
})
