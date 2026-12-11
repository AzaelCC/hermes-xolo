import { createContext, useContext, type PropsWithChildren, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

const WideSessionsContext = createContext(false)

export function useWideSessions(): boolean {
  return useContext(WideSessionsContext)
}

export function SessionsLayout({ wide, sidebar, children }: PropsWithChildren<{ wide: boolean; sidebar: ReactNode }>) {
  return (
    <WideSessionsContext.Provider value={wide}>
      <View style={styles.layout}>
        {wide && sidebar}
        <View style={styles.content}>{children}</View>
      </View>
    </WideSessionsContext.Provider>
  )
}

const styles = StyleSheet.create({
  layout: { flex: 1, flexDirection: 'row' },
  content: { flex: 1, minWidth: 0 }
})
