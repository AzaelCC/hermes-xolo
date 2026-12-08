import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { useSyncExternalStore } from 'react'
import { Text } from 'react-native'
import { Screen } from '../../src/screens/components'
import { SignInScreen } from '../../src/screens/sign-in'
import { useStores } from '../../src/state/provider'

export default function SignInRoute() {
  const router = useRouter()
  const { hostId } = useLocalSearchParams<{ hostId: string }>()
  const { hosts } = useStores()
  const { list } = useSyncExternalStore(hosts.subscribe, hosts.getState)
  if (list.kind === 'loading') {
    return <Screen title="Sign in"><Text>Loading host…</Text></Screen>
  }
  const host = list.kind === 'ready' && list.hosts.find(saved => saved.id === hostId)
  if (!host) return <Redirect href="/" />
  return <SignInScreen key={host.id} host={host} onBack={() => router.dismissTo('/')} />
}
