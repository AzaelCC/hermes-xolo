import { useEffect, useRef, useState } from 'react'
import { useWindowDimensions } from 'react-native'
import { useTheme } from './theme'

/**
 * The row whose page is open (design 0003 §4.8): lit from the press until the list is on top again.
 * `focused` is whether the list's page is the one on top. Nothing on a wide window or the desktop,
 * where pages do not move and the sidebar marks the open session itself.
 */
export function useLitRow(focused: boolean): [string | undefined, (key: string) => void] {
  const { desktop, layout } = useTheme()
  const { width } = useWindowDimensions()
  const [lit, setLit] = useState<string>()
  const left = useRef(false)
  useEffect(() => {
    if (!focused) left.current = true
    else if (left.current) {
      left.current = false
      setLit(undefined)
    }
  }, [focused])
  return [desktop || width >= layout.wideBreakpoint ? undefined : lit, setLit]
}
