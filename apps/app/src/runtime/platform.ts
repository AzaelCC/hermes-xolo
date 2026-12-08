// The desktop renderer's half of what the stores need from the platform (design 0002 §7.2, §7.5).
// Mobile has its own, platform.native.ts.
import { GatewayConnection } from '@xolo/hermes-client/gateway'
import { desktopSocketOpener, readDesktopBridge } from '../desktop'
import { watchDesktopLifecycle } from '../desktop/lifecycle'
import type { GatewayFactory } from '../state/gateway'
import type { Lifecycle } from '../state/lifecycle'

export const buildGateway: GatewayFactory = host => new GatewayConnection(host, desktopSocketOpener)

export const randomId = (): string => crypto.randomUUID()

export function watchLifecycle(lifecycle: Lifecycle): () => void {
  return watchDesktopLifecycle(() => lifecycle.wake(), { bridge: readDesktopBridge(), window, document })
}
