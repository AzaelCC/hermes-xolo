import { Redirect, useRouter } from 'expo-router'
import { useSyncExternalStore } from 'react'
import { Text } from 'react-native'
import { HostFormScreen } from '../src/screens/add-host'
import { Screen } from '../src/screens/components'
import { useStores } from '../src/state/provider'

export default function AddHostRoute() {
  const router = useRouter()
  const { hosts } = useStores()
  const { list } = useSyncExternalStore(hosts.subscribe, hosts.getState)
  if (list.kind === 'loading') {
    return <Screen title="Add host"><Text>Loading hosts…</Text></Screen>
  }
  if (list.kind !== 'ready') return <Redirect href="/" />
  return <HostFormScreen onBack={() => router.dismissTo('/')} />
}
