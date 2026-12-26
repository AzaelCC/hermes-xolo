import { Redirect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'
import { EmptyState, Screen, Text } from '../../../src/design'
import { SessionsScreen } from '../../../src/screens/sessions'
import { useWideSessions } from '../../../src/screens/sessions-layout'
import { useHost } from '../../../src/screens/use-host'

export default function SessionsRoute() {
  const router = useRouter()
  const focused = useIsFocused()
  const wide = useWideSessions()
  const { hostId } = useLocalSearchParams<{ hostId: string }>()
  const host = useHost(hostId)
  if (host === undefined) return <Screen title="Sessions"><Text tone="tertiary">Loading host…</Text></Screen>
  if (host === null) return <Redirect href="/" />
  if (wide) {
    return (
      <Screen title="Pick a session" bar={false} scroll={false}>
        <EmptyState message="Pick a session" />
      </Screen>
    )
  }
  return (
    <SessionsScreen
      key={host.id}
      host={host}
      focused={focused}
      onOpen={sessionId => router.push({
        pathname: '/sessions/[hostId]/[sessionId]', params: { hostId: host.id, sessionId }
      })}
      onSignIn={() => router.push({ pathname: '/sign-in/[hostId]', params: { hostId: host.id } })}
      onEditHost={() => router.push({ pathname: '/edit-host/[hostId]', params: { hostId: host.id } })}
      onBack={() => router.dismissTo('/')}
    />
  )
}
