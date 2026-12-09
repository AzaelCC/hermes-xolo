import { createContext, useContext, type PropsWithChildren, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useStyles, type Theme } from '../design/theme'

const WideSessionsContext = createContext(false)

export function useWideSessions(): boolean {
  return useContext(WideSessionsContext)
}

export function SessionsLayout({ wide, sidebar, children }: PropsWithChildren<{ wide: boolean; sidebar: ReactNode }>) {
  const styles = useStyles(makeStyles)
  return (
    <WideSessionsContext.Provider value={wide}>
      <View style={styles.layout}>
        {wide && <View style={styles.sidebar}>{sidebar}</View>}
        <View style={styles.content}>{children}</View>
      </View>
    </WideSessionsContext.Provider>
  )
}

const makeStyles = (t: Theme) => StyleSheet.create({
  layout: { flex: 1, flexDirection: 'row', backgroundColor: t.colors.canvas },
  sidebar: {
    width: t.layout.sidebarWidth, backgroundColor: t.colors.surfaceSubtle,
    borderRightColor: t.colors.borderSubtle, borderRightWidth: StyleSheet.hairlineWidth
  },
  content: { flex: 1, minWidth: 0 }
})
