import type { HostSummary } from '@xolo/data'
import { HermesError, type Provider } from '@xolo/hermes-client/host'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Banner, Button, Notice, Screen, Text, TextField } from '../design'
import { browserSignInHost } from '../state/auth'
import { isMissingSecret } from '../state/hosts'
import { useStores } from '../state/provider'

type ProviderState =
  | { kind: 'loading' | 'failed' }
  | { kind: 'ready'; providers: Provider[] }

function signInError(error: unknown): string {
  if (error instanceof HermesError) {
    switch (error.detail.kind) {
      case 'unauthorized': return 'The host refused the credentials.'
      case 'unreachable': return 'Xolo could not reach the host. Check the address and your connection.'
      case 'tls': return 'Xolo could not establish a secure connection to the host.'
    }
  }
  return 'Sign-in failed. Try again.'
}

interface SignInScreenProps {
  host: HostSummary
  onOpenSessions(): void
  onEditHost(): void
  onBack(): void
}

export function SignInScreen({ host, onOpenSessions, onEditHost, onBack }: SignInScreenProps) {
  const { auth, hosts } = useStores()
  const { byHost, signingIn } = useSyncExternalStore(auth.subscribe, auth.getState)
  const { list } = useSyncExternalStore(hosts.subscribe, hosts.getState)
  const state = byHost.get(host.id)
  const busy = signingIn.has(host.id)
  const browserHostId = browserSignInHost(signingIn)
  const otherBrowserHost = list.kind === 'ready' ? list.hosts.find(item => item.id === browserHostId) : undefined
  const signedIn = state?.kind === 'signedIn'
  const [providers, setProviders] = useState<ProviderState>({ kind: 'loading' })
  const [retry, setRetry] = useState(0)
  const [showToken, setShowToken] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [token, setToken] = useState('')
  const [error, setError] = useState<string>()
  const [headerMissing, setHeaderMissing] = useState(false)

  useEffect(() => {
    let active = true
    // The host object is replaced when its saved settings change, including by an edit that fixes
    // the missing value. Marking the host used also refreshes the list once on open, so this read
    // can run twice; a later answer replaces the earlier one.
    setHeaderMissing(false)
    setError(undefined)
    void auth.load(host.id).catch((failure: unknown) => {
      if (!active) return
      if (isMissingSecret(failure)) setHeaderMissing(true)
      else setError('Xolo could not read this host’s sign-in state.')
    })
    return () => { active = false }
  }, [auth, host])

  useEffect(() => {
    if (signedIn) return
    let active = true
    void auth.providers(host.id).then(
      available => { if (active) setProviders({ kind: 'ready', providers: available }) },
      (failure: unknown) => {
        if (!active) return
        if (isMissingSecret(failure)) {
          // The notice and its Edit host replace the provider list until the value is entered.
          setHeaderMissing(true)
          return
        }
        // The private deployment-token listener returns 401 for provider discovery.
        setProviders(failure instanceof HermesError && failure.detail.kind === 'unauthorized'
          ? { kind: 'ready', providers: [] }
          : { kind: 'failed' })
      }
    )
    return () => { active = false }
  }, [auth, host, retry, signedIn])

  function browserSignIn(provider: string): void {
    setError(undefined)
    setToken('')
    void auth.signInWithBrowser(host.id, provider).catch(failure => {
      if (isMissingSecret(failure)) setHeaderMissing(true)
      else setError(signInError(failure))
    })
  }

  function cancelSignIn(): void {
    setCancelling(true)
    void auth.cancelSignIn(host.id)
      .catch(failure => setError(signInError(failure)))
      .finally(() => setCancelling(false))
  }

  function tokenSignIn(): void {
    if (busy || !token.trim()) return
    setError(undefined)
    const entered = token.trim()
    setToken('')
    void auth.signInWithToken(host.id, entered).catch(failure => {
      if (isMissingSecret(failure)) setHeaderMissing(true)
      else setError(signInError(failure))
    })
  }

  const available = providers.kind === 'ready' ? providers.providers : []
  // Paste-a-token is the only way in when no browser provider is offered, so it takes the screen's
  // one primary action then. With providers, the first is the default and the rest are alternatives.
  const tokenOnly = providers.kind !== 'ready' || available.length === 0

  return (
    <Screen
      title="Sign in"
      subtitle={host.displayName}
      width="form"
      back={{ label: 'Back to hosts', onPress: onBack }}
    >
      <Text variant="small" tone="tertiary">{host.baseUrl}</Text>
      {headerMissing ? (
        <Banner tone="danger" message="A custom header value for this host is missing. Edit the host and enter it again.">
          <Button title="Edit host" variant="primary" onPress={onEditHost} />
        </Banner>
      ) : signedIn ? (
        <>
          <Text>{`Signed in as ${state.identity.displayName || state.identity.userId}.`}</Text>
          <Button title="Open sessions" variant="primary" onPress={onOpenSessions} />
        </>
      ) : (
        <>
          {state?.kind === 'signedOut' && <Text tone="secondary">Signed out.</Text>}
          {state?.kind === 'expired' && <Banner tone="warning" message="Your sign-in expired. Sign in again." />}
          {providers.kind === 'loading' && <Text tone="tertiary">Looking for browser sign-in providers…</Text>}
          {providers.kind === 'failed' && (
            <>
              <Notice>Xolo could not load browser sign-in providers.</Notice>
              <Button title="Retry providers" disabled={busy} onPress={() => {
                setProviders({ kind: 'loading' })
                setRetry(attempt => attempt + 1)
              }} />
            </>
          )}
          {browserHostId !== undefined && browserHostId !== host.id && (
            <Text tone="secondary" accessibilityLiveRegion="polite">
              {`Finishing sign-in to ${otherBrowserHost?.displayName ?? 'another host'} in the browser…`}
            </Text>
          )}
          {providers.kind === 'ready' && (available.length === 0
            ? <Text tone="secondary">Browser sign-in is unavailable for this host.</Text>
            : available.map((provider, index) => (
              <Button
                key={provider.name}
                title={`Sign in with ${provider.displayName}`}
                variant={index === 0 ? 'primary' : 'secondary'}
                disabled={busy || browserHostId !== undefined}
                onPress={() => browserSignIn(provider.name)}
              />
            )))}
          {showToken ? (
            <>
              <TextField
                label="Session token"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                editable={!busy}
                value={token}
                onChangeText={setToken}
              />
              <Button
                title="Sign in with session token"
                variant={tokenOnly ? 'primary' : 'secondary'}
                onPress={tokenSignIn}
                disabled={busy || !token.trim()}
              />
            </>
          ) : <Button title="Paste a session token" variant="quiet" onPress={() => setShowToken(true)} disabled={busy} />}
        </>
      )}
      {busy && <Text tone="secondary" accessibilityLiveRegion="polite">Signing in…</Text>}
      {browserHostId === host.id && (
        <Button title="Cancel" disabled={cancelling} onPress={cancelSignIn} />
      )}
      {error && !signedIn && !headerMissing && <Notice>{error}</Notice>}
    </Screen>
  )
}
