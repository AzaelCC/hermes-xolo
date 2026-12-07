// Spike #22 prototype: one self-test screen. Throwaway code.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Platform, ScrollView, Text, TextInput, View } from 'react-native'
import { connectGateway, runReplayScenario, runtimeChecks, streamAndRecover, type HostConfig } from '@xolo/probe'
import { openSocket, platformName, post, voiceRtc, prepareSocket, report, secretGet, secretSet, signIn, autorun, richAutorun } from './platform'
import { buildTranscript, PREVIEWS } from './rich/fixture'
import Transcript from './rich/Transcript'
import { startVoiceCall, type VoiceCall } from './voice'

export default function App() {
  const [lines, setLines] = useState<string[]>([])
  const [host, setHost] = useState<HostConfig>({ baseUrl: process.env.EXPO_PUBLIC_XOLO_HOST ?? '', token: '', headerName: '', headerValue: '' })
  const [streamed, setStreamed] = useState('')
  const [rich, setRich] = useState(richAutorun())
  const transcript = useMemo(() => buildTranscript(500), [])
  const started = useRef(Date.now())
  const log = (line: string) => {
    const stamped = `${((Date.now() - started.current) / 1000).toFixed(1)}s ${line}`
    report(stamped)
    setLines(prev => [...prev, stamped])
  }

  useEffect(() => {
    log(`platform ${Platform.OS}/${platformName} ${String(Platform.Version)}; engine ${'HermesInternal' in globalThis ? 'Hermes JS' : 'other'}`)
    for (const c of runtimeChecks()) log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${c.note}`)
    runReplayScenario().then(
      r => log(r.ok ? 'REPLAY SCENARIO: PASS' : `REPLAY SCENARIO: FAIL ${JSON.stringify(r.text)}`),
      e => log(`REPLAY SCENARIO: ERROR ${String(e)}`)
    )
    // Item 7: the saved host and token survive a restart.
    secretGet('spike.host').then(
      saved => {
        if (saved) {
          const restored = JSON.parse(saved) as HostConfig
          if (typeof restored?.baseUrl !== 'string') return log('ignored a saved host without a baseUrl')
          setHost(restored)
          log('restored host and token from the secret store')
          if (autorun()) void run(restored)
        }
      },
      e => log(`secret store read failed: ${String(e)}`)
    )
  }, [])

  // No shadowing here: Metro's web minifier bound a default `cfg = host` to a `const host` declared in
  // the body, so the Connect button ran with an unrelated object on desktop.
  const run = async (cfg?: HostConfig) => {
    const current = cfg ?? host
    try {
      await secretSet('spike.host', JSON.stringify(current))
      const custom: Record<string, string> = {}
      if (current.headerName && current.headerValue) custom[current.headerName] = current.headerValue
      await prepareSocket(current.baseUrl.replace(/^http/, 'ws'), custom)
      const gateway = await connectGateway(current, { post, openSocket, log })
      log('GATEWAY CONNECT: PASS')
      await streamAndRecover(gateway, log, setStreamed)
    } catch (error) {
      log(`ERROR ${String(error)}`)
    }
  }

  const [call, setCall] = useState<VoiceCall | null>(null)
  const [mics, setMics] = useState<Array<{ id: string; label: string }>>([])
  const [mic, setMic] = useState(0)
  const refreshMics = async () => {
    const list = (await voiceRtc.listMicrophones?.()) ?? []
    setMics(list)
    return list
  }
  useEffect(() => {
    void refreshMics().catch(() => {})
  }, [])
  const toggleVoice = async () => {
    if (call) {
      call.stop()
      setCall(null)
      return
    }
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${host.token}` }
      if (host.headerName && host.headerValue) headers[host.headerName] = host.headerValue
      setCall(await startVoiceCall(host.baseUrl, headers, voiceRtc, post, log, mics[mic]?.id))
      // Names appear once the mic permission is granted.
      void refreshMics().catch(() => {})
    } catch (error) {
      log(`VOICE ERROR ${String(error)}`)
    }
  }

  const browserSignIn = async () => {
    try {
      log('browser sign-in started')
      const token = await signIn(host.baseUrl, 'basic')
      const signedIn = { ...host, token }
      setHost(signedIn)
      await secretSet('spike.host', JSON.stringify(signedIn))
      log('token received from browser sign-in and saved')
    } catch (error) {
      log(`SIGN-IN ERROR ${String(error)}`)
    }
  }

  const field = (key: keyof HostConfig, placeholder: string, secure = false) => (
    <TextInput
      autoCapitalize="none"
      autoCorrect={false}
      // Samsung Keyboard autocorrects plain fields even with autoCorrect off; a URL field it leaves alone.
      keyboardType={key === "baseUrl" ? "url" : "default"}
      secureTextEntry={secure}
      placeholder={placeholder}
      value={host[key] ?? ''}
      onChangeText={v => setHost(h => ({ ...h, [key]: v }))}
      style={{ borderWidth: 1, borderColor: '#999', padding: 8, marginVertical: 4 }}
    />
  )

  if (rich)
    return (
      <View style={{ flex: 1, paddingTop: Platform.OS === 'web' ? 0 : 50 }}>
        <Button title="Back" onPress={() => setRich(false)} />
        <Transcript messages={transcript} previews={PREVIEWS} report={async line => log(line)} dom={{ style: { flex: 1 } }} />
      </View>
    )

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 60 }}>
      <Text style={{ fontSize: 20, fontWeight: '600' }}>Xolo spike #22</Text>
      {field('baseUrl', 'https://host:port')}
      {field('token', 'session token (or use browser sign-in)', true)}
      {field('headerName', 'custom header name (optional)')}
      {field('headerValue', 'custom header value', true)}
      <Button title="Sign in with browser" onPress={() => void browserSignIn()} />
      <View style={{ height: 8 }} />
      <Button title="Connect, stream, recover" onPress={() => void run()} />
      <View style={{ height: 8 }} />
      <Button title="Rich content (500 messages)" onPress={() => setRich(true)} />
      <View style={{ height: 8 }} />
      {mics.length > 0 && (
        <Button
          title={`Mic: ${mics[mic]?.label ?? 'default'} (change)`}
          disabled={call !== null}
          onPress={() => setMic(i => (i + 1) % mics.length)}
        />
      )}
      <View style={{ height: 8 }} />
      <Button title={call ? 'Hang up' : 'Live voice'} onPress={() => void toggleVoice()} />
      <View style={{ marginTop: 12 }}>
        {lines.map((l, i) => (
          <Text key={i} style={{ fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), fontSize: 11 }}>
            {l}
          </Text>
        ))}
      </View>
      <Text style={{ marginTop: 12, fontSize: 11 }}>{streamed.slice(-600)}</Text>
    </ScrollView>
  )
}
