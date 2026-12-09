// Design 0002 §7.6: the connection state in a banner. Nothing shows while the connection is open.
import type { ConnectionState } from '@xolo/hermes-client/gateway'
import type { HostId } from '@xolo/hermes-client/host'
import { useSyncExternalStore } from 'react'
import { Banner, Button } from '../design/components'
import { useStores } from '../state/provider'

function describe(state: ConnectionState | undefined): string | undefined {
  switch (state?.kind) {
    case 'open': return undefined
    case 'connecting': return state.attempt > 1 ? 'Reconnecting…' : 'Connecting…'
    case 'waiting':
      return state.last.kind === 'unavailable'
        ? 'The host’s gateway is unavailable. Xolo will keep trying.'
        : 'Connection lost. Reconnecting…'
    case 'signInRequired': return 'Sign in again to connect to this host.'
    default: return 'Not connected.'
  }
}

export function ConnectionBanner({ hostId, onSignIn }: { hostId: HostId; onSignIn(): void }) {
  const { connections } = useStores()
  const state = useSyncExternalStore(connections.subscribe, () => connections.getState().byHost.get(hostId))
  const message = describe(state)
  if (!message) return null
  return (
    <Banner tone={state?.kind === 'signInRequired' ? 'warning' : 'info'} message={message}>
      {state?.kind === 'waiting' && (
        <Button variant="quiet" title="Retry now" onPress={() => connections.current(hostId)?.wake()} />
      )}
      {state?.kind === 'signInRequired' && <Button variant="primary" title="Sign in" onPress={onSignIn} />}
    </Banner>
  )
}
