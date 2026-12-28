// Design 0002 §7.6 (Sessions) and design 0004 §4, §5 and §12.3: every session of the host, and the
// archived ones behind a switch, from the cache first; refresh on open and on pull; a page at a
// time; new session. Narrow windows show it as a screen, wide ones as the sidebar beside the open
// session (design 0003 §6.4 and §6.5).
import type { HostSummary, SessionRow } from '@xolo/data'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  Button, EmptyState, ListEnd, ListRow, Notice, PlaceholderRows, Screen, SectionTitle, SegmentedControl,
  Sidebar, useStyles, useTheme, type RowState, type Theme
} from '../design'
import { useVariants } from '../feel/variants'
import { isMissingSecret } from '../state/hosts'
import type { LiveState } from '../state/live-states'
import { useStores } from '../state/provider'
import type { SessionView } from '../state/session-list'
import { ConnectionBanner } from './connection-banner'
import { MissingHeaderBanner } from './missing-header-banner'
import { formatAge, isToday, useNow } from './session-age'

interface SessionsProps {
  host: HostSummary
  /** The list is on screen, not under another one: only then is the host asked for live states. */
  focused: boolean
  onOpen(sessionId: string): void
  onSignIn(): void
  onEditHost(): void
  onBack(): void
}

const ROW_STATES: Record<LiveState, RowState> = {
  running: { tone: 'neutral', label: 'Running', name: 'running' },
  needsYou: { tone: 'warning', label: 'Needs you', name: 'needs your answer' }
}

const VIEWS: readonly { value: SessionView; label: string }[] = [
  { value: 'sessions', label: 'Sessions' },
  { value: 'archived', label: 'Archived' }
]

/** What the phone list draws under its notices. */
type ListItem =
  | { key: string; heading: string }
  | { key: string; row: SessionRow }

function section(heading: string, rows: SessionRow[]): ListItem[] {
  if (rows.length === 0) return []
  return [{ key: `heading:${heading}`, heading }, ...rows.map(row => ({ key: row.sessionId, row }))]
}

/** What the screen and the sidebar share: the rows of the list shown, and what can be done with them. */
function useHostSessions({ host, focused, onOpen }: SessionsProps) {
  const { auth, connections, liveStates, sessionList } = useStores()
  const live = useSyncExternalStore(liveStates.subscribe, liveStates.getState)
  const [view, setView] = useState<SessionView>('sessions')
  const lists = useSyncExternalStore(sessionList.subscribe, sessionList.getState)
  const { rows, refreshing, failed, loadingMore, moreFailed, unsupported } =
    view === 'archived' ? lists.archived : lists
  // Prototype (#193): the pills must not turn into ages while the list is leaving or coming back,
  // so a list that is not asking keeps the last states it showed.
  const { nav } = useVariants()
  const lastLive = useRef(live.byId)
  if (live.hostId === host.id) lastLive.current = live.byId
  const byId = live.hostId === host.id ? live.byId : nav === 'today' ? undefined : lastLive.current
  const open = useSyncExternalStore(
    connections.subscribe,
    () => connections.getState().byHost.get(host.id)?.kind === 'open'
  )
  const [creating, setCreating] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)
  const [headerMissing, setHeaderMissing] = useState(false)
  /** A read failed for a missing value; the next successful one skips the retry delay. */
  const wasMissing = useRef(false)

  useEffect(() => sessionList.show(host.id, host.profile), [sessionList, host.id, host.profile])

  useEffect(
    () => focused ? liveStates.watch(host.id, host.profile) : undefined,
    [liveStates, focused, host.id, host.profile]
  )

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
    view,
    views: {
      value: view,
      options: VIEWS,
      onChange: (next: SessionView) => setView(next)
    },
    rows,
    /** What the list says when the host has nothing for it. */
    empty: unsupported
      ? `${host.displayName} doesn’t list archived sessions.`
      : rows?.length !== 0
        ? undefined
        : view === 'archived' ? 'No archived sessions.' : 'No sessions yet.',
    stateOf(row: SessionRow): RowState | undefined {
      const state = byId?.get(row.sessionId)
      return state && ROW_STATES[state]
    },
    loading,
    failed,
    open,
    createFailed,
    headerMissing,
    create,
    createDisabled: !open || creating,
    more: loadingMore || moreFailed
      ? {
          loading: loadingMore,
          failed: moreFailed,
          failure: 'Couldn’t load more sessions.',
          onRetry: () => { void sessionList.retryMore(view) }
        }
      : undefined,
    reach: (sessionId: string) => sessionList.reach(sessionId, view),
    refresh: { refreshing, onRefresh: () => { void sessionList.refresh(view) } }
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
  const { desktop } = useTheme()
  const styles = useStyles(makeStyles)
  const rows = sessions.rows ?? []
  // Prototype (#193): the opened row stays lit, and fades once the list is back on top.
  const { nav } = useVariants()
  const [lit, setLit] = useState<string>()
  const { focused } = props
  const left = useRef(false)
  useEffect(() => {
    if (!focused) left.current = true
    else if (left.current) {
      left.current = false
      setLit(undefined)
    }
  }, [focused])
  const items: ListItem[] = sessions.view === 'archived'
    ? rows.map(row => ({ key: row.sessionId, row }))
    : [
        ...section('Today', rows.filter(row => isToday(row.lastActiveAt, now))),
        ...section('Earlier', rows.filter(row => !isToday(row.lastActiveAt, now)))
      ]

  return (
    <Screen
      title={desktop ? `Sessions on ${host.displayName}` : 'Sessions'}
      subtitle={host.displayName}
      back={{ label: 'Back to hosts', onPress: onBack }}
      refresh={sessions.refresh}
      list={{
        items,
        keyOf: item => item.key,
        seenAs: item => 'row' in item ? item.key : undefined,
        render: item => {
          if ('heading' in item) return <SectionTitle title={item.heading} />
          const { row } = item
          return (
            <ListRow
              title={row.title}
              meta={formatAge(row.lastActiveAt, now)}
              state={sessions.stateOf(row)}
              subtitle={row.preview}
              lit={lit === row.sessionId}
              onPress={() => {
                if (nav !== 'today') setLit(row.sessionId)
                onOpen(row.sessionId)
              }}
            />
          )
        },
        onLastVisible: sessions.reach,
        footer: sessions.more && <ListEnd {...sessions.more} />
      }}
    >
      <View style={styles.controls}>
        <Button title="New session" icon="plus" block onPress={sessions.create} disabled={sessions.createDisabled} />
        <SegmentedControl label="Session lists" {...sessions.views} />
      </View>
      <SessionNotices {...props} sessions={sessions} />
      {sessions.loading && <PlaceholderRows label="Loading sessions…" />}
      {sessions.empty !== undefined && <EmptyState message={sessions.empty} />}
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
  const entry = (row: SessionRow) => ({
    id: row.sessionId, title: row.title, age: formatAge(row.lastActiveAt, now), state: sessions.stateOf(row)
  })
  const rows = sessions.rows ?? []
  const archived = sessions.view === 'archived'

  return (
    <Sidebar
      hostName={host.displayName}
      connected={sessions.open}
      today={rows.filter(row => isToday(row.lastActiveAt, now)).map(entry)}
      earlier={rows.filter(row => !isToday(row.lastActiveAt, now)).map(entry)}
      archived={archived ? rows.map(entry) : undefined}
      views={sessions.views}
      selectedId={selectedId}
      onSwitchHost={onBack}
      onNewSession={sessions.create}
      newSessionDisabled={sessions.createDisabled}
      onSelectSession={onOpen}
      refresh={sessions.refresh}
      message={sessions.empty}
      placeholder={sessions.loading && <PlaceholderRows label="Loading sessions…" />}
      more={sessions.more}
      onLastVisible={sessions.reach}
    >
      <SessionNotices {...props} sessions={sessions} connection={selectedId === undefined} />
    </Sidebar>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  controls: { gap: t.space.md }
})
