import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { Screen, Text } from '../../src/design'
import { HostFormScreen } from '../../src/screens/add-host'
import { useHost } from '../../src/screens/use-host'

export default function EditHostRoute() {
  const router = useRouter()
  const { hostId } = useLocalSearchParams<{ hostId: string }>()
  const host = useHost(hostId)
  if (host === undefined) {
    return <Screen title="Edit host" width="form"><Text tone="tertiary">Loading host…</Text></Screen>
  }
  if (host === null) return <Redirect href="/" />
  return <HostFormScreen key={host.id} host={host} onBack={() => router.back()} />
}
