import type { HostSummary } from '@xolo/data'
import type { HostId } from '@xolo/hermes-client/host'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  Banner, Button, ListRow, Notice, Screen, Text, useLitRow, useStyles, type Theme
} from '../design'
import { isMissingSecret } from '../state/hosts'
import { useStores } from '../state/provider'

interface HostsScreenProps {
  /** The list is on screen, not under another page. */
  focused?: boolean
  onAdd(): void
  onEdit(host: HostSummary): void
  onOpen(host: HostSummary): void
}

function HostSignInStatus({ host }: { host: HostSummary }) {
  const { auth } = useStores()
  const hostId = host.id
  const state = useSyncExternalStore(auth.subscribe, () => auth.getState().byHost.get(hostId))
  const [loadFailed, setLoadFailed] = useState(false)
  const [missingHeader, setMissingHeader] = useState(false)

  useEffect(() => {
    let active = true
    // An edit replaces the host object, so the status is read again once the value is entered. Any
    // list refresh replaces every row's summary (markUsed on open, another host's edit), so this
    // re-reads too; that costs one auth-state read per host and keeps the notice accurate.
    setLoadFailed(false)
    setMissingHeader(false)
    void auth.load(hostId).catch((failure: unknown) => {
      if (!active) return
      // Design 0002 §5.1: a missing header value keeps the session from being built at all.
      if (isMissingSecret(failure)) setMissingHeader(true)
      else setLoadFailed(true)
    })
    return () => { active = false }
  }, [auth, host, hostId])

  switch (state?.kind) {
    case 'signedIn': return <Text variant="caption" tone="secondary">Signed in</Text>
    case 'signedOut': return <Text variant="caption" tone="secondary">Signed out</Text>
    case 'expired': return <Text variant="caption" tone="warning">Sign-in expired</Text>
    default:
      if (missingHeader) {
        return <Text variant="caption" tone="danger">A header value is missing. Use Edit to enter it again.</Text>
      }
      return (
        <Text variant="caption" tone={loadFailed ? 'danger' : 'tertiary'}>
          {loadFailed ? 'Sign-in status unavailable' : 'Checking sign-in status…'}
        </Text>
      )
  }
}

export function HostsScreen({ focused = true, onAdd, onEdit, onOpen }: HostsScreenProps) {
  const [lit, light] = useLitRow(focused)
  const { hosts } = useStores()
  const { list, secretsPersist } = useSyncExternalStore(hosts.subscribe, hosts.getState)
  const styles = useStyles(makeStyles)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState<HostId>()
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string>()

  function reset(): void {
    if (resetting) return
    setResetting(true)
    setError(undefined)
    void hosts.reset().then(
      () => setConfirmReset(false),
      () => setError('Xolo could not be reset. Try again.')
    ).finally(() => setResetting(false))
  }

  function remove(host: HostSummary): void {
    if (removing) return
    setRemoving(true)
    setError(undefined)
    void hosts.remove(host.id).then(
      () => setConfirmRemove(undefined),
      () => setError('The host could not be removed. Try again.')
    ).finally(() => setRemoving(false))
  }

  function open(host: HostSummary): void {
    setConfirmRemove(undefined)
    void hosts.markUsed(host.id).catch(() => {})
    light(host.id)
    onOpen(host)
  }

  return (
    <Screen title="Hosts" largeTitle>
      {error && <Notice>{error}</Notice>}
      {list.kind === 'loading' && <Text tone="tertiary">Loading hosts…</Text>}
      {list.kind === 'unavailable' && (
        <>
          <Notice>Xolo could not load the hosts.</Notice>
          <Button title="Retry" onPress={() => { void hosts.refresh() }} />
        </>
      )}
      {(list.kind === 'unreadable' || list.kind === 'newer') && (
        <>
          <Notice>{list.kind === 'newer'
            ? 'Your data comes from a newer version of Xolo.'
            : 'Xolo could not read your saved data.'}</Notice>
          {confirmReset ? (
            <Banner tone="danger" message="Delete all hosts, saved data, and sign-ins from this device?">
              <Button title="Delete all Xolo data" onPress={reset} disabled={resetting} />
              <Button title="Cancel" onPress={() => setConfirmReset(false)} disabled={resetting} />
            </Banner>
          ) : <Button title="Reset Xolo" onPress={() => setConfirmReset(true)} />}
        </>
      )}
      {list.kind === 'ready' && (
        <>
          {secretsPersist === false && (
            <Banner
              tone="warning"
              message="Sign-in and custom header values are kept until Xolo quits. Set up a system keyring to keep them after a restart."
            />
          )}
          {list.hosts.length === 0 && <Text tone="secondary">No hosts saved.</Text>}
          {list.hosts.map(host => (
            <View key={host.id} style={styles.host}>
              <ListRow title={host.displayName} disabled={removing} lit={lit === host.id} onPress={() => open(host)} />
              <Text variant="small" tone="tertiary">{host.baseUrl}</Text>
              <HostSignInStatus host={host} />
              <View style={styles.actions}>
                <Button
                  title={`Edit ${host.displayName}`}
                  onPress={() => {
                    setConfirmRemove(undefined)
                    onEdit(host)
                  }}
                  disabled={removing}
                />
                {confirmRemove !== host.id && (
                  <Button
                    title={`Remove ${host.displayName}`}
                    variant="danger"
                    onPress={() => setConfirmRemove(host.id)}
                    disabled={removing}
                  />
                )}
              </View>
              {confirmRemove === host.id && (
                <Banner tone="danger" message={`Remove ${host.displayName} and its saved sign-in from this device?`}>
                  <Button title="Confirm removal" onPress={() => remove(host)} disabled={removing} />
                  <Button title="Cancel" onPress={() => setConfirmRemove(undefined)} disabled={removing} />
                </Banner>
              )}
            </View>
          ))}
          <Button title="Add host" icon="plus" variant="primary" block disabled={removing} onPress={() => {
            setConfirmRemove(undefined)
            onAdd()
          }} />
        </>
      )}
    </Screen>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  host: { gap: t.space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }
})
