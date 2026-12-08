import { useRouter } from 'expo-router'
import { HostsScreen } from '../src/screens/hosts'

export default function HostsRoute() {
  const router = useRouter()
  return (
    <HostsScreen
      onAdd={() => router.push('/add-host')}
      onOpen={host => router.push({ pathname: '/sign-in/[hostId]', params: { hostId: host.id } })}
    />
  )
}
