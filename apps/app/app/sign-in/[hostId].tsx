import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { Text } from 'react-native'
import { Screen } from '../../src/screens/components'
import { SignInScreen } from '../../src/screens/sign-in'
import { useHost } from '../../src/screens/use-host'

export default function SignInRoute() {
  const router = useRouter()
  const { hostId } = useLocalSearchParams<{ hostId: string }>()
  const host = useHost(hostId)
  if (host === undefined) return <Screen title="Sign in"><Text>Loading host…</Text></Screen>
  if (host === null) return <Redirect href="/" />
  return (
    <SignInScreen
      key={host.id}
      host={host}
      onOpenSessions={() => router.replace({ pathname: '/sessions/[hostId]', params: { hostId: host.id } })}
      onEditHost={() => router.push({ pathname: '/edit-host/[hostId]', params: { hostId: host.id } })}
      onBack={() => router.dismissTo('/')}
    />
  )
}
