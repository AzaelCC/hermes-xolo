import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { Text } from 'react-native'
import { HostFormScreen } from '../../src/screens/add-host'
import { Screen } from '../../src/screens/components'
import { useHost } from '../../src/screens/use-host'

export default function EditHostRoute() {
  const router = useRouter()
  const { hostId } = useLocalSearchParams<{ hostId: string }>()
  const host = useHost(hostId)
  if (host === undefined) return <Screen title="Edit host"><Text>Loading host…</Text></Screen>
  if (host === null) return <Redirect href="/" />
  return <HostFormScreen key={host.id} host={host} onBack={() => router.back()} />
}
