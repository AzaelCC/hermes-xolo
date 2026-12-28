import { Stack, useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { useEffect } from 'react'
import { Platform, useWindowDimensions } from 'react-native'
import { useTheme } from '../../../src/design'
import { FeelStack } from '../../../src/feel/nav-stack'
import { useVariants } from '../../../src/feel/variants'
import { SessionsSidebar } from '../../../src/screens/sessions'
import { SessionsLayout } from '../../../src/screens/sessions-layout'
import { useHost } from '../../../src/screens/use-host'
import { useStores } from '../../../src/state/provider'

export default function HostSessionsLayout() {
  const { width } = useWindowDimensions()
  const wide = width >= useTheme().layout.wideBreakpoint
  const router = useRouter()
  const navigation = useNavigation()
  const focused = useIsFocused()
  const { hostId } = useLocalSearchParams<{ hostId: string }>()
  const host = useHost(hostId)
  const savedHostId = host?.id
  const { connections } = useStores()
  const { nav: version } = useVariants()

  // The two list instances swap on resize, so hold the gateway through their effect cleanup.
  useEffect(() => {
    if (savedHostId !== undefined) return connections.acquire(savedHostId).release
  }, [connections, savedHostId])

  return (
    <SessionsLayout
      wide={wide}
      sidebar={wide && host && (
        <SessionsSidebar
          key={host.id}
          host={host}
          focused={focused}
          onOpen={sessionId => {
            // Creation can finish after the user switches sessions or leaves this host.
            if (!navigation.isFocused()) return
            const parent = navigation.getState()
            const stack = parent?.routes[parent.index]?.state
            const current = stack && stack.routes[stack.index ?? stack.routes.length - 1]
            const params = current?.params
            const href = { pathname: '/sessions/[hostId]/[sessionId]', params: { hostId: host.id, sessionId } } as const
            if (current?.name === 'index') router.push(href)
            if (current?.name === '[sessionId]' && params && 'sessionId' in params && params.sessionId !== sessionId) {
              router.replace(href)
            }
          }}
          onSignIn={() => router.push({ pathname: '/sign-in/[hostId]', params: { hostId: host.id } })}
          onEditHost={() => router.push({ pathname: '/edit-host/[hostId]', params: { hostId: host.id } })}
          onBack={() => router.dismissTo('/')}
        />
      )}
    >
      {wide || version === 'today' || Platform.OS === 'web'
        ? <Stack screenOptions={{ headerShown: false, animation: wide ? 'none' : 'default' }} />
        : <FeelStack version={version} />}
    </SessionsLayout>
  )
}
