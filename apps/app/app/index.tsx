import { useIsFocused, useRouter } from 'expo-router'
import { HostsScreen } from '../src/screens/hosts'
import { useStores } from '../src/state/provider'

export default function HostsRoute() {
  const router = useRouter()
  const { auth } = useStores()
  const focused = useIsFocused()
  return (
    <HostsScreen
      focused={focused}
      onAdd={() => router.push('/add-host')}
      onEdit={host => router.push({ pathname: '/edit-host/[hostId]', params: { hostId: host.id } })}
      onOpen={host => {
        // A signed-in host opens on its sessions; any other on sign-in.
        const signedIn = auth.getState().byHost.get(host.id)?.kind === 'signedIn'
        router.push({ pathname: signedIn ? '/sessions/[hostId]' : '/sign-in/[hostId]', params: { hostId: host.id } })
      }}
    />
  )
}
