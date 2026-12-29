// Design 0002 §7.6 (Session): the transcript with the reply streaming in, a composer
// that calls `prompt.submit`, and design 0005 §9's connection bar under the top bar.
import type { HostSummary } from '@xolo/data'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  ActivityBar, Button, Composer, ConnectionBar, EmptyState, FadeAway, Notice, PlaceholderRows, Screen,
  useStyles, type Theme
} from '../design'
import { KeyboardInset, KeyboardLifted } from '../design/keyboard'
import { connectionBarUsesClock } from '../state/connection-bar'
import { activityLabel, runningTurn } from '../transcript/activity'
import { useElapsed } from '../transcript/dom/use-elapsed'
import { formatDuration } from '../transcript/duration'
import type { TurnItem } from '../transcript/model'
import { useStores } from '../state/provider'
import { Transcript } from '../transcript/transcript'
import { useSecondNow } from './use-second-now'

/** The activity bar, with its own clock so that a tick draws nothing else (design 0005 §6.11). */
function TurnActivity({ turn, onRoom }: { turn: TurnItem | undefined; onRoom(height: number): void }) {
  const elapsed = useElapsed(turn?.startedAt, turn !== undefined)
  const activity = turn && {
    label: activityLabel(turn),
    time: elapsed === undefined ? undefined : formatDuration(elapsed)
  }
  return <ActivityBar activity={activity} onRoom={onRoom} />
}

/** How long to wait for the transcript's first paint before showing it anyway. */
const PAINT_TIMEOUT_MS = 3000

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
  // Latched: a session that has been drawn, empty or not, never goes back to placeholders. The
  // route keys this screen by host and session, so each session starts undrawn.
  const [drawn, setDrawn] = useState(false)
  const markDrawn = useCallback(() => { setDrawn(true) }, [])
  if (empty && !drawn) setDrawn(true)
  const waiting = status === 'loading' || (loaded && !drawn)
  // A document that never reports must not hide the session for good.
  useEffect(() => {
    if (!loaded || drawn) return
    const timer = setTimeout(markDrawn, PAINT_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [loaded, drawn, markDrawn])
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
  const [barRoom, setBarRoom] = useState(0)
  const turn = loaded ? runningTurn(current.transcript.items) : undefined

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

  async function send(): Promise<void> {
    if (!canSend) return
    const sent = draft.beginSend()
    if (sent === undefined) return
    const accepted = await session.send(sent)
    if (accepted) draft.accepted(sent)
    else draft.refused(sent)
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
          onChangeText={changeDraft}
          onSend={() => { void send() }}
          onBlur={flushDraft}
          notice={draftState.notice}
          canSend={canSend}
          editable={status === 'ready'}
          hostName={host.displayName}
          reason={reason}
        />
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
      <View style={styles.body}>
        {loaded && (
          <Transcript
            key={JSON.stringify([host.id, sessionId])}
            session={session}
            connected={open}
            endRoom={barRoom}
            onFirstPaint={markDrawn}
          />
        )}
        {/* Under the covers: what stands in for the transcript stands in for the bar too. */}
        {loaded && (
          <TurnActivity key={JSON.stringify([host.id, sessionId, 'bar'])} turn={turn} onRoom={setBarRoom} />
        )}
        {(empty || status === 'failed') && (
          <View style={styles.cover}>
            {/* Padded, not lifted, so the centred note stays centred in what is left. */}
            <KeyboardInset>
              <View style={styles.state}>
                {empty && <EmptyState message="No messages yet." />}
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
            </KeyboardInset>
          </View>
        )}
        <FadeAway shown={waiting} style={styles.cover}>
          <KeyboardLifted style={styles.state}>
            <PlaceholderRows label="Loading session…" />
          </KeyboardLifted>
        </FadeAway>
      </View>
    </Screen>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  body: { flex: 1, minHeight: 0 },
  // Opaque: the transcript draws underneath, unseen until this leaves. What it holds rides up with
  // the keyboard, and is cut off under the header.
  cover: { ...StyleSheet.absoluteFill, overflow: 'hidden', backgroundColor: t.colors.canvas },
  state: {
    flex: 1, width: '100%', maxWidth: t.layout.readingWidth + 2 * t.space.transcriptGutter,
    alignSelf: 'center', justifyContent: 'flex-end', paddingHorizontal: t.space.transcriptGutter,
    paddingVertical: t.space.lg, gap: t.space.transcriptBlockGap
  }
})
