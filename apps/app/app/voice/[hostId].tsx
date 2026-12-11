// Spike #1 prototype, throwaway: start a GPT-Live or Qwen call on a signed-in host and show the log.
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { Button, Screen, Text } from '../../src/design'
import { useStores } from '../../src/state/provider'
import { startCall, type Call, type LiveProvider } from '../../src/voice/call'
import { gatewayDelegations } from '../../src/voice/delegations'
import { gptLiveProvider } from '../../src/voice/gpt-live'
import { qwenProvider } from '../../src/voice/qwen'
import { qwenLiveProvider } from '../../src/voice/qwen-live'
import { speaker, voiceRtc } from '../../src/voice/rtc'

export default function VoiceRoute() {
  const router = useRouter()
  const { hostId } = useLocalSearchParams<{ hostId: string }>()
  const { api, connections, randomId } = useStores()
  const [lines, setLines] = useState<string[]>([])
  const [call, setCall] = useState<Call | null>(null)
  const [speakerOn, setSpeakerOn] = useState(true)
  const release = useRef<(() => void) | null>(null)
  const t0 = useRef(Date.now())
  const log = (line: string) => {
    const stamp = ((Date.now() - t0.current) / 1000).toFixed(1).padStart(6)
    console.info(`[voice] ${stamp} ${line}`)
    setLines(previous => [...previous.slice(-300), `${stamp} ${line}`])
  }

  useEffect(() => () => { release.current?.() }, [])

  async function start(make: () => LiveProvider) {
    if (call) return
    t0.current = Date.now()
    setLines([])
    try {
      const acquired = connections.acquire(hostId)
      release.current = acquired.release
      const gateway = acquired.gateway
      if (gateway.state.kind !== 'open') {
        log(`waiting for the gateway (${gateway.state.kind})`)
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => { off(); reject(new Error('the gateway did not open in 20 s')) }, 20_000)
          const off = gateway.onState(state => {
            if (state.kind === 'open') { clearTimeout(timer); off(); resolve() }
          })
        })
      }
      const session = await gateway.request<{ session_id: string }>('session.create', {
        title: `Voice spike ${new Date().toISOString()}`, request_id: randomId(), source: 'gui'
      })
      log(`Hermes session ${session.session_id}`)
      const host = api.host(hostId)
      const next = await startCall({
        rtc: voiceRtc,
        provider: make(),
        host: (method, path, body) => host.request(method, path, body),
        delegations: gatewayDelegations(gateway, session.session_id, randomId),
        log,
        onClosed: () => setCall(null)
      })
      setCall(next)
    } catch (error) {
      log(`could not start: ${String(error)}`)
    }
  }

  return (
    <Screen title="Live voice (spike #1)" back={{ label: 'Hosts', onPress: () => router.dismissTo('/') }} scroll>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button title="Call with Qwen" disabled={!!call} onPress={() => { void start(qwenProvider) }} />
        <Button title="Call with Qwen Live" disabled={!!call} onPress={() => { void start(qwenLiveProvider) }} />
        <Button title="Call with GPT-Live" disabled={!!call} onPress={() => { void start(gptLiveProvider) }} />
        <Button title="Hang up" variant="secondary" disabled={!call} onPress={() => call?.stop()} />
        <Button
          title={speakerOn ? 'Speaker: on' : 'Speaker: off'} variant="secondary"
          onPress={() => { const on = !speakerOn; setSpeakerOn(on); log(`speaker ${on}: ${speaker(on)}`) }}
        />
        <Button title="Sessions" variant="secondary" onPress={() => router.push({ pathname: '/sessions/[hostId]', params: { hostId } })} />
      </View>
      <View style={{ marginTop: 12 }}>
        {lines.map((line, index) => <Text key={index} variant="caption" selectable>{line}</Text>)}
      </View>
    </Screen>
  )
}
