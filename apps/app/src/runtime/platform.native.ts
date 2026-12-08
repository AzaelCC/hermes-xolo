// Mobile: what the stores need from the platform (design 0002 §7.2, §7.5). The desktop renderer
// has its own, platform.ts.
import { GatewayConnection } from '@xolo/hermes-client/gateway'
import { randomUUID } from 'expo-crypto'
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network'
import { AppState } from 'react-native'
import { openSocket } from '../adapters'
import type { GatewayFactory } from '../state/gateway'
import { appActivity, type Lifecycle } from '../state/lifecycle'

export const buildGateway: GatewayFactory = host => new GatewayConnection(host, openSocket)

export const randomId = (): string => randomUUID()

export function watchLifecycle(lifecycle: Lifecycle): () => void {
  const appState = AppState.addEventListener('change', state => {
    const activity = appActivity(state)
    if (activity) lifecycle.activity(activity)
  })
  // Unknown connectivity is not reported: only a known loss followed by a return wakes.
  const report = (state: NetworkState) => {
    if (typeof state.isConnected === 'boolean') lifecycle.network(state.isConnected)
  }
  const network = addNetworkStateListener(report)
  void getNetworkStateAsync().then(report, () => {})
  return () => {
    appState.remove()
    network.remove()
  }
}
