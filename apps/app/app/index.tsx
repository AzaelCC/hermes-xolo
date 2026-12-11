import { useRouter } from 'expo-router'
import { HostsScreen } from '../src/screens/hosts'
import { useStores } from '../src/state/provider'

export default function HostsRoute() {
  const router = useRouter()
  const { auth } = useStores()
  return (
    <HostsScreen
      onAdd={() => router.push('/add-host')}
      onEdit={host => router.push({ pathname: '/edit-host/[hostId]', params: { hostId: host.id } })}
      onOpen={host => {
        // Spike #1 prototype: a signed-in host opens on the voice call screen; any other on sign-in.
        const signedIn = auth.getState().byHost.get(host.id)?.kind === 'signedIn'
        router.push({ pathname: signedIn ? '/voice/[hostId]' : '/sign-in/[hostId]', params: { hostId: host.id } })
      }}
    />
  )
}
