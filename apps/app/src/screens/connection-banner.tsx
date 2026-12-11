// Design 0002 §7.6: the connection state in a banner. Nothing shows while the connection is open.
import type { ConnectionState } from '@xolo/hermes-client/gateway'
import type { HostId } from '@xolo/hermes-client/host'
import { useSyncExternalStore } from 'react'
import { Banner, Button } from '../design'
import { useStores } from '../state/provider'

function describe(state: ConnectionState | undefined): { tone: 'info' | 'warning'; message: string } | undefined {
  switch (state?.kind) {
    case 'open': return undefined
    case 'connecting': return { tone: 'info', message: state.attempt > 1 ? 'Reconnecting…' : 'Connecting…' }
    case 'waiting':
      return {
        tone: 'warning',
        message: state.last.kind === 'unavailable'
          ? 'The host’s gateway is unavailable. Xolo will keep trying.'
          : 'Connection lost. Reconnecting…'
      }
    case 'signInRequired': return { tone: 'warning', message: 'Sign in again to connect to this host.' }
    default: return { tone: 'info', message: 'Not connected.' }
  }
}

export function ConnectionBanner({ hostId, onSignIn }: { hostId: HostId; onSignIn(): void }) {
  const { connections } = useStores()
  const state = useSyncExternalStore(connections.subscribe, () => connections.getState().byHost.get(hostId))
  const shown = describe(state)
  if (!shown) return null
  return (
    <Banner tone={shown.tone} message={shown.message}>
      {state?.kind === 'waiting' && (
        <Button title="Retry now" onPress={() => connections.current(hostId)?.wake()} />
      )}
      {state?.kind === 'signInRequired' && <Button title="Sign in" onPress={onSignIn} />}
    </Banner>
  )
}
