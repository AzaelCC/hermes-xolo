import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { Screen, Text } from '../../../src/design'
import { SessionScreen } from '../../../src/screens/session'
import { useWideSessions } from '../../../src/screens/sessions-layout'
import { useHost } from '../../../src/screens/use-host'

export default function SessionRoute() {
  const router = useRouter()
  const wide = useWideSessions()
  const { hostId, sessionId } = useLocalSearchParams<{ hostId: string; sessionId: string }>()
  const host = useHost(hostId)
  if (host === undefined) return <Screen title="Session"><Text tone="tertiary">Loading host…</Text></Screen>
  if (host === null || !sessionId) return <Redirect href="/" />
  return (
    <SessionScreen
      key={`${host.id}/${sessionId}`}
      host={host}
      sessionId={sessionId}
      showConnection={!wide}
      onSignIn={() => router.push({ pathname: '/sign-in/[hostId]', params: { hostId: host.id } })}
      onBack={wide ? undefined : () => router.dismissTo({ pathname: '/sessions/[hostId]', params: { hostId: host.id } })}
    />
  )
}
