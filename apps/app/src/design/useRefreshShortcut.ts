import { useEffect } from 'react'
import { useTheme } from './theme'

export interface Refresh {
  refreshing: boolean
  onRefresh(): void
}

/** Mod+R on desktop, beside the Refresh button (design 0003 §3.4). */
export function useRefreshShortcut(refresh: Refresh | undefined): void {
  const { desktop } = useTheme()
  const onRefresh = desktop ? refresh?.onRefresh : undefined
  const refreshing = refresh?.refreshing

  useEffect(() => {
    if (!onRefresh) return
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.shiftKey ||
          event.altKey || event.key.toLowerCase() !== 'r') return
      event.preventDefault()
      if (!event.repeat && !refreshing) onRefresh?.()
    }
    const hostWindow = window
    hostWindow.addEventListener('keydown', handleKey)
    return () => hostWindow.removeEventListener('keydown', handleKey)
  }, [onRefresh, refreshing])
}
