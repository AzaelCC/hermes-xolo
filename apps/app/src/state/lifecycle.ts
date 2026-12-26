// Design 0002 §7.5: when the connections run. On mobile they run while the app is active and stop
// 30 s after it goes to the background, so a sign-in in the browser or a quick app switch does not
// drop the stream. Back to active, or when the network returns, they wake (design 0001 §6.5); after
// a stop they are rebuilt, since `stop()` is final. On desktop they run while the app runs, and wake
// on resume from sleep, on `online` and when the window is shown again.
//
// The stop timer only runs where the platform runs JS in the background. React Native on Android
// pauses JS timers while the app is in the background (JavaTimerManager.onHostPause), and iOS
// suspends the app: there the socket stays open until the app returns. So the return also checks the
// clock, and treats an absence of 30 s or more as a stop.
import type { ConnectionsStore } from './connections'

export const BACKGROUND_STOP_MS = 30_000

export type AppActivity = 'active' | 'background'

/**
 * React Native's AppState as the lifecycle sees it. `inactive` (iOS's passing state: the app
 * switcher, a system sheet) and unknown states change nothing.
 */
export function appActivity(state: string): AppActivity | undefined {
  return state === 'active' || state === 'background' ? state : undefined
}

export interface Lifecycle {
  /** Mobile: AppState changed (`inactive` is not reported: it is a passing state on iOS). */
  activity(state: AppActivity): void
  /** Mobile: whether the network is up, from expo-network. Wakes when it comes back. */
  network(connected: boolean): void
  /** Desktop: resume from sleep, `online`, or the window shown again. */
  wake(): void
  /** Desktop: whether the window can be seen. Mobile's `activity` says the same. */
  shown(visible: boolean): void
  dispose(): void
}

export function createLifecycle(
  connections: Pick<ConnectionsStore, 'suspend' | 'resume' | 'wake' | 'network'>,
  /** What stops as soon as nobody sees the app, long before the connections do. */
  screen: { foreground(shown: boolean): void }
): Lifecycle {
  let stopTimer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  /** When the app went to the background; undefined while active. */
  let backgroundAt: number | undefined
  let activity: AppActivity = 'active'
  let connected: boolean | undefined

  function cancelStop(): void {
    clearTimeout(stopTimer)
    stopTimer = undefined
  }

  return {
    activity(state) {
      if (state === activity) return
      activity = state
      screen.foreground(state === 'active')
      if (state === 'background') {
        cancelStop()
        backgroundAt = Date.now()
        stopTimer = setTimeout(() => {
          stopTimer = undefined
          stopped = true
          connections.suspend()
        }, BACKGROUND_STOP_MS)
        return
      }
      cancelStop()
      const away = backgroundAt === undefined ? 0 : Date.now() - backgroundAt
      backgroundAt = undefined
      if (!stopped && away >= BACKGROUND_STOP_MS) {
        // The timer could not run: the connections were kept, but after this long the same rule
        // applies, and a new connection reloads the open session.
        stopped = true
        connections.suspend()
      }
      if (stopped) {
        stopped = false
        connections.resume()
      } else {
        connections.wake()
      }
    },
    network(isConnected) {
      // The bar learns the network even while the connections are stopped, ready for the screen.
      connections.network(isConnected)
      const returned = connected === false && isConnected
      connected = isConnected
      if (returned && !stopped) connections.wake()
    },
    wake() {
      if (!stopped) connections.wake()
    },
    shown(visible) {
      screen.foreground(visible)
    },
    dispose() {
      cancelStop()
    }
  }
}
