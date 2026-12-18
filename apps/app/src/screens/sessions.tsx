// Design 0002 §7.6 (Sessions): `session.list` for the host, from the cache first; refresh on open
// and on pull; new session. Narrow windows show it as a screen, wide ones as the sidebar beside
// the open session (design 0003 §6.4 and §6.5).
import type { HostSummary } from '@xolo/data'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { Button, EmptyState, ListRow, Notice, Screen, Sidebar, Text } from '../design'
import { isMissingSecret } from '../state/hosts'
import { useStores } from '../state/provider'
import type { SessionRow } from '../state/session-list'
import { ConnectionBanner } from './connection-banner'
import { MissingHeaderBanner } from './missing-header-banner'
import { formatAge, isToday, useNow } from './session-age'

interface SessionsProps {
  host: HostSummary
  onOpen(sessionId: string): void
  onSignIn(): void
  onEditHost(): void
  onBack(): void
}

const titleOf = (row: SessionRow): string => row.title ?? 'Untitled session'

/** What the screen and the sidebar share: the host's rows, and what can be done with them. */
function useHostSessions({ host, onOpen }: SessionsProps) {
  const { auth, connections, sessionList } = useStores()
  const { rows, refreshing, failed } = useSyncExternalStore(sessionList.subscribe, sessionList.getState)
  const open = useSyncExternalStore(
    connections.subscribe,
    () => connections.getState().byHost.get(host.id)?.kind === 'open'
  )
  const [creating, setCreating] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)
  const [headerMissing, setHeaderMissing] = useState(false)
  /** A read failed for a missing value; the next successful one skips the retry delay. */
  const wasMissing = useRef(false)

  useEffect(() => sessionList.show(host.id), [sessionList, host.id])

  // Design 0002 §5.1: a host that lost a header value cannot build a session, so the socket and
  // every call fail. Ask the host for its sign-in state to tell that apart from a network failure.
  // A list refresh replaces the host object (markUsed does so on open, an edit once saved), so the
  // read can happen twice; the second one is what notices an entered value.
  useEffect(() => {
    let active = true
    void auth.load(host.id).then(
      () => {
        if (!active) return
        setHeaderMissing(false)
        if (wasMissing.current) {
          wasMissing.current = false
          // The edit replaced the configuration: dial now instead of waiting out the retry delay.
          connections.wake()
        }
      },
      (failure: unknown) => {
        if (!active) return
        wasMissing.current = isMissingSecret(failure)
        setHeaderMissing(wasMissing.current)
      }
    )
    return () => { active = false }
  }, [auth, connections, host])

  function create(): void {
    if (creating) return
    setCreating(true)
    setCreateFailed(false)
    void sessionList.create().then(
      sessionId => onOpen(sessionId),
      () => setCreateFailed(true)
    ).finally(() => setCreating(false))
  }

  // A list that cannot be read says why above, instead of loading for ever.
  const loading = rows === undefined && !failed && !headerMissing

  return {
    rows,
    loading,
    failed,
    open,
    createFailed,
    headerMissing,
    create,
    createDisabled: !open || creating,
    refresh: { refreshing, onRefresh: () => { void sessionList.refresh() } }
  }
}

/** What stands between the user and the list: the connection, and whatever failed. */
function SessionNotices({ sessions, host, onSignIn, onEditHost, connection = true }: SessionsProps & {
  sessions: ReturnType<typeof useHostSessions>
  /** False beside an open session, whose own bar says what the connection is doing (design 0005 §9). */
  connection?: boolean
}) {
  return (
    <>
      {sessions.headerMissing
        ? <MissingHeaderBanner onEdit={onEditHost} />
        : connection && <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />}
      {sessions.createFailed && <Notice>The session could not be created. Try again.</Notice>}
      {sessions.failed && <Notice>Xolo could not refresh the sessions.</Notice>}
    </>
  )
}

export function SessionsScreen(props: SessionsProps) {
  const { host, onOpen, onBack } = props
  const sessions = useHostSessions(props)
  const now = useNow()

  return (
    <Screen
      title={`Sessions on ${host.displayName}`}
      largeTitle
      back={{ label: 'Back to hosts', onPress: onBack }}
      refresh={sessions.refresh}
    >
      <Button title="New session" icon="plus" block onPress={sessions.create} disabled={sessions.createDisabled} />
      <SessionNotices {...props} sessions={sessions} />
      {sessions.loading && <Text tone="tertiary">Loading sessions…</Text>}
      {sessions.rows?.length === 0 && <EmptyState message="No sessions yet." />}
      {!!sessions.rows?.length && (
        <View>
          {sessions.rows.map(row => (
            <ListRow
              key={row.sessionId}
              title={titleOf(row)}
              meta={formatAge(row.updatedAt, now)}
              subtitle={row.preview}
              onPress={() => onOpen(row.sessionId)}
            />
          ))}
        </View>
      )}
    </Screen>
  )
}

export function SessionsSidebar(props: SessionsProps) {
  const { host, onOpen, onBack } = props
  const sessions = useHostSessions(props)
  const now = useNow()
  const { session } = useStores()
  // The row to mark is the session the store has open, which follows the route.
  const selectedId = useSyncExternalStore(session.subscribe, () => {
    const shown = session.getState()
    return shown.hostId === host.id ? shown.sessionId : undefined
  })
  const entry = (row: SessionRow) => ({ id: row.sessionId, title: titleOf(row), age: formatAge(row.updatedAt, now) })
  const rows = sessions.rows ?? []

  return (
    <Sidebar
      hostName={host.displayName}
      connected={sessions.open}
      today={rows.filter(row => isToday(row.updatedAt, now)).map(entry)}
      earlier={rows.filter(row => !isToday(row.updatedAt, now)).map(entry)}
      selectedId={selectedId}
      onSwitchHost={onBack}
      onNewSession={sessions.create}
      newSessionDisabled={sessions.createDisabled}
      onSelectSession={onOpen}
      refresh={sessions.refresh}
      message={sessions.loading ? 'Loading sessions…' : sessions.rows?.length === 0 ? 'No sessions yet.' : undefined}
    >
      <SessionNotices {...props} sessions={sessions} connection={selectedId === undefined} />
    </Sidebar>
  )
}
