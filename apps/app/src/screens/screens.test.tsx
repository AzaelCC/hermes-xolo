import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { authSecretKey, DataError, type AppApi } from '@xolo/data'
import { createTestAppApi } from '@xolo/data/testing'
import { HermesError, type Identity } from '@xolo/hermes-client/host'
import { FakeTransport, jsonResponse } from '@xolo/hermes-client/testing'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { ThemeProvider } from '../design/theme'
import { StoresProvider } from '../state/provider'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { HostFormScreen } from './add-host'
import { HostsScreen } from './hosts'
import { SignInScreen } from './sign-in'

const { platform } = fakePlatform()

function mount(ui: ReactNode, { api }: { api: AppApi }) {
  return render(
    <ThemeProvider>
      <StoresProvider api={api} platform={platform}>{ui}</StoresProvider>
    </ThemeProvider>
  )
}

const button = (name: string) => screen.getByRole('button', { name })

it('lists, opens and removes a host and reports when secrets will be lost on restart', async () => {
  const fake = fakeAppApi()
  fake.api.secretsPersist.mockResolvedValue(false)
  const onOpen = vi.fn()
  const onAdd = vi.fn()
  await mount(<HostsScreen onAdd={onAdd} onEdit={vi.fn()} onOpen={onOpen} />, fake)

  expect(await screen.findByText(testHost.baseUrl)).toBeOnTheScreen()
  expect(await screen.findByText('Signed out')).toBeOnTheScreen()
  await act(() => fake.emitAuth(testHost.id, { kind: 'signedIn', identity: { userId: 'tester', provider: 'basic' } }))
  expect(screen.getByText('Signed in')).toBeOnTheScreen()
  expect(await screen.findByText(/Set up a system keyring/)).toBeOnTheScreen()
  await fireEvent.press(button('Test host'))
  expect(onOpen).toHaveBeenCalledWith(testHost)
  expect(fake.api.hosts.markUsed).toHaveBeenCalledWith(testHost.id)
  await fireEvent.press(button('Remove Test host'))
  await fireEvent.press(button('Cancel'))
  expect(fake.api.hosts.remove).not.toHaveBeenCalled()
  await fireEvent.press(button('Remove Test host'))
  await fireEvent.press(button('Confirm removal'))
  expect(fake.api.hosts.remove).toHaveBeenCalledWith(testHost.id)
  expect(await screen.findByText('No hosts saved.')).toBeOnTheScreen()
  await fireEvent.press(button('Add host'))
  expect(onAdd).toHaveBeenCalledOnce()
})

it.each([
  ['unreadable', 'Xolo could not read your saved data.'],
  ['newer', 'Your data comes from a newer version of Xolo.']
] as const)('offers a confirmed reset for %s data', async (kind, message) => {
  const fake = fakeAppApi()
  fake.api.hosts.list.mockRejectedValueOnce(new DataError(kind))
  await mount(<HostsScreen onAdd={vi.fn()} onEdit={vi.fn()} onOpen={vi.fn()} />, fake)

  expect(await screen.findByText(message)).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Add host' })).toBeNull()
  await fireEvent.press(button('Reset Xolo'))
  await fireEvent.press(button('Cancel'))
  expect(fake.api.reset).not.toHaveBeenCalled()

  await fireEvent.press(button('Reset Xolo'))
  await fireEvent.press(button('Delete all Xolo data'))
  expect(fake.api.reset).toHaveBeenCalledOnce()
  expect(await screen.findByText('No hosts saved.')).toBeOnTheScreen()
})

it.each([
  ['unreadable', 'Xolo could not read your saved data.'],
  ['newer', 'Your data comes from a newer version of Xolo.']
] as const)('checks the install document before Hosts offers a reset for %s', async (install, message) => {
  const fixture = createTestAppApi({ install })
  const onAdd = vi.fn()
  await mount(<HostsScreen onAdd={onAdd} onEdit={vi.fn()} onOpen={vi.fn()} />, { api: fixture.api })

  expect(await screen.findByText(message)).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Add host' })).toBeNull()

  await fireEvent.press(button('Reset Xolo'))
  await fireEvent.press(button('Delete all Xolo data'))

  // The reset refreshed the list: the next start is a fresh install, and hosts work again.
  expect(await screen.findByText('No hosts saved.')).toBeOnTheScreen()
  expect(fixture.documents.values.has('install')).toBe(true)
  await fireEvent.press(button('Add host'))
  expect(onAdd).toHaveBeenCalledOnce()
})

it.each(['absent', 'ok'] as const)('starts with an %s install and an empty host list', async install => {
  const fixture = createTestAppApi({ install })
  const bytes = fixture.documents.values.get('install')
  await mount(<HostsScreen onAdd={vi.fn()} onEdit={vi.fn()} onOpen={vi.fn()} />, { api: fixture.api })

  expect(await screen.findByText('No hosts saved.')).toBeOnTheScreen()
  expect(fixture.documents.values.has('install')).toBe(true)
  if (install === 'ok') expect(fixture.documents.values.get('install')).toBe(bytes)
})

it('requires an opt-in for local HTTP and clears header values while saving', async () => {
  const fake = fakeAppApi([])
  const pending = Promise.withResolvers<string>()
  fake.api.hosts.add.mockReturnValueOnce(pending.promise)
  const onBack = vi.fn()
  await mount(<HostFormScreen onBack={onBack} />, fake)

  const url = screen.getByLabelText('Host URL')
  expect(url.props).toMatchObject({ keyboardType: 'url', autoCorrect: false })
  await fireEvent.changeText(url, 'http://example.com')
  expect(screen.queryByRole('switch', { name: 'Allow plain HTTP' })).toBeNull()
  await fireEvent.changeText(url, 'http://192.168.1.2:8080')
  await fireEvent.press(button('Save host'))
  expect(fake.api.hosts.add).not.toHaveBeenCalled()
  await fireEvent(screen.getByRole('switch', { name: 'Allow plain HTTP' }), 'valueChange', true)
  await fireEvent.changeText(screen.getByLabelText('Display name (optional)'), 'Test host')
  await fireEvent.press(button('Add custom header'))
  await fireEvent.changeText(screen.getByLabelText('Header 1 name'), 'X-Test')
  const value = screen.getByLabelText('Header 1 value')
  expect(value.props.secureTextEntry).toBe(true)
  await fireEvent.changeText(value, 'fake-header-for-test')

  await fireEvent.press(button('Save host'))
  expect(fake.api.hosts.add).toHaveBeenCalledExactlyOnceWith({
    baseUrl: 'http://192.168.1.2:8080',
    displayName: 'Test host',
    allowCleartext: true,
    headers: [{ name: 'X-Test', value: 'fake-header-for-test' }]
  })
  expect(screen.getByLabelText('Header 1 value').props.value).toBe('')
  expect(screen.getByLabelText('Header 1 name').props.value).toBe('X-Test')
  expect(button('Saving…')).toBeDisabled()
  await act(() => pending.resolve(testHost.id))
  expect(onBack).toHaveBeenCalledOnce()
})

it('keeps a very long host name on one row and still announces all of it', async () => {
  const longName = 'Studio Mac in the kitchen with a very long name'
  const fake = fakeAppApi([{ ...testHost, displayName: longName }])
  await mount(<HostsScreen onAdd={vi.fn()} onEdit={vi.fn()} onOpen={vi.fn()} />, fake)

  expect(await screen.findByRole('button', { name: longName })).toBeOnTheScreen()
  expect(screen.getByText(longName)).toHaveProp('numberOfLines', 1)
})

it('offers Edit for each saved host', async () => {
  const fake = fakeAppApi()
  const onEdit = vi.fn()
  await mount(<HostsScreen onAdd={vi.fn()} onEdit={onEdit} onOpen={vi.fn()} />, fake)

  await fireEvent.press(await screen.findByRole('button', { name: 'Edit Test host' }))
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(testHost)
})

it('tells Hosts when a saved host lost a header value', async () => {
  const fake = fakeAppApi()
  fake.host.authState.mockRejectedValue(new DataError('missingSecret'))
  await mount(<HostsScreen onAdd={vi.fn()} onEdit={vi.fn()} onOpen={vi.fn()} />, fake)

  expect(await screen.findByText('A header value is missing. Use Edit to enter it again.')).toBeOnTheScreen()
})

it('reads a host’s sign-in status again after an edit changes it', async () => {
  const fake = fakeAppApi()
  fake.host.authState.mockRejectedValueOnce(new DataError('missingSecret'))
  await mount(<HostsScreen onAdd={vi.fn()} onEdit={vi.fn()} onOpen={vi.fn()} />, fake)
  expect(await screen.findByText('A header value is missing. Use Edit to enter it again.')).toBeOnTheScreen()

  // The update replaced the host summary, so its status is read again.
  await act(() => { fake.setHosts([{ ...testHost, headerNames: ['X-Test'] }]) })

  expect(await screen.findByText('Signed out')).toBeOnTheScreen()
  expect(screen.queryByText('A header value is missing. Use Edit to enter it again.')).toBeNull()
})

it('edits a saved host in place without showing its header values', async () => {
  const host = {
    ...testHost,
    baseUrl: 'http://192.168.1.2:8080',
    allowCleartext: true,
    headerNames: ['X-Test']
  }
  const fake = fakeAppApi([host])
  const pending = Promise.withResolvers<void>()
  fake.api.hosts.update.mockReturnValueOnce(pending.promise)
  const onBack = vi.fn()
  await mount(<HostFormScreen host={host} onBack={onBack} />, fake)

  expect(screen.getByLabelText('Host URL').props.value).toBe(host.baseUrl)
  expect(screen.getByLabelText('Display name (optional)').props.value).toBe(host.displayName)
  expect(screen.getByRole('switch', { name: 'Allow plain HTTP' }).props.value).toBe(true)
  expect(screen.getByLabelText('Header 1 name').props.value).toBe('X-Test')
  expect(screen.getByLabelText('Header 1 value').props.value).toBe('')
  expect(screen.getByText(/never shows stored header values/)).toBeOnTheScreen()

  // A value left empty is not "keep the old one": the update replaces every value.
  await fireEvent.press(button('Save host'))
  expect(fake.api.hosts.update).not.toHaveBeenCalled()
  expect(screen.getByText('Enter a name and a value for each custom header.')).toBeOnTheScreen()

  await fireEvent.changeText(screen.getByLabelText('Header 1 value'), 'new-value')
  await fireEvent.press(button('Save host'))
  expect(fake.api.hosts.update).toHaveBeenCalledExactlyOnceWith(host.id, {
    baseUrl: host.baseUrl,
    displayName: host.displayName,
    allowCleartext: true,
    headers: [{ name: 'X-Test', value: 'new-value' }]
  })
  // The entered value does not stay in the form while saving.
  expect(screen.getByLabelText('Header 1 value').props.value).toBe('')
  await act(() => pending.resolve())
  expect(onBack).toHaveBeenCalledOnce()
})

it('saves a changed URL for the same host rather than adding another', async () => {
  const fake = fakeAppApi()
  fake.api.hosts.update.mockResolvedValue(undefined)
  await mount(<HostFormScreen host={testHost} onBack={vi.fn()} />, fake)

  await fireEvent.changeText(screen.getByLabelText('Host URL'), 'https://other.example')
  await fireEvent.press(button('Save host'))

  expect(fake.api.hosts.update).toHaveBeenCalledExactlyOnceWith(
    testHost.id,
    expect.objectContaining({ baseUrl: 'https://other.example' })
  )
  expect(fake.api.hosts.add).not.toHaveBeenCalled()
})

it('starts a derived name empty and derives it again from a changed URL', async () => {
  const fixture = createTestAppApi()
  const id = await fixture.api.hosts.add({ baseUrl: 'https://hermes.example', allowCleartext: false, headers: [] })
  const host = (await fixture.api.hosts.list())[0]
  if (!host) throw new Error('The host was not stored.')
  expect(host.displayName).toBe('hermes.example')
  const onBack = vi.fn()
  await mount(<HostFormScreen host={host} onBack={onBack} />, { api: fixture.api })

  expect(screen.getByLabelText('Display name (optional)').props.value).toBe('')
  await fireEvent.changeText(screen.getByLabelText('Host URL'), 'https://other.example')
  await fireEvent.press(button('Save host'))

  await vi.waitFor(() => expect(onBack).toHaveBeenCalledOnce())
  const saved = await fixture.api.hosts.list()
  expect(saved.map(item => item.id)).toEqual([id])
  expect(saved[0]?.baseUrl).toBe('https://other.example')
  expect(saved[0]?.displayName).toBe('other.example')
})

it('prefills a typed name and keeps it when the URL changes', async () => {
  const fixture = createTestAppApi()
  await fixture.api.hosts.add({
    baseUrl: 'https://hermes.example', allowCleartext: false, displayName: 'Work', headers: []
  })
  const host = (await fixture.api.hosts.list())[0]
  if (!host) throw new Error('The host was not stored.')
  const onBack = vi.fn()
  await mount(<HostFormScreen host={host} onBack={onBack} />, { api: fixture.api })

  expect(screen.getByLabelText('Display name (optional)').props.value).toBe('Work')
  await fireEvent.changeText(screen.getByLabelText('Host URL'), 'https://other.example')
  await fireEvent.press(button('Save host'))

  await vi.waitFor(() => expect(onBack).toHaveBeenCalledOnce())
  expect((await fixture.api.hosts.list())[0]?.displayName).toBe('Work')
})

it('signs the host out when an edit changes its URL, and keeps its id', async () => {
  const fixture = createTestAppApi({
    transport: new FakeTransport(jsonResponse(200, { user_id: 'u1', provider: 'token' }))
  })
  const id = await fixture.api.hosts.add({
    baseUrl: 'https://hermes.example', allowCleartext: false,
    headers: [{ name: 'X-Test', value: 'stored-value' }]
  })
  await fixture.api.host(id).signInWithToken('fake-token-for-test')
  expect(fixture.store.values.has(authSecretKey(id))).toBe(true)
  const host = (await fixture.api.hosts.list())[0]
  if (!host) throw new Error('The host was not stored.')
  const onBack = vi.fn()
  await mount(<HostFormScreen host={host} onBack={onBack} />, { api: fixture.api })

  await fireEvent.changeText(screen.getByLabelText('Host URL'), 'https://other.example')
  await fireEvent.changeText(screen.getByLabelText('Header 1 value'), 'entered-again')
  await fireEvent.press(button('Save host'))

  await vi.waitFor(() => expect(onBack).toHaveBeenCalledOnce())
  const saved = await fixture.api.hosts.list()
  expect(saved.map(item => item.id)).toEqual([id])
  expect(saved[0]?.baseUrl).toBe('https://other.example')
  // Design 0002 §5.1: the old host's token must never reach the new URL.
  expect(fixture.store.values.has(authSecretKey(id))).toBe(false)
})

it('says a header value is missing on sign-in and offers Edit host', async () => {
  const fake = fakeAppApi()
  fake.host.authState.mockRejectedValue(new DataError('missingSecret'))
  fake.host.providers.mockRejectedValue(new DataError('missingSecret'))
  const onEditHost = vi.fn()
  await mount(
    <SignInScreen host={testHost} onOpenSessions={vi.fn()} onEditHost={onEditHost} onBack={vi.fn()} />,
    fake
  )

  expect(await screen.findByText(/A custom header value for this host is missing/)).toBeOnTheScreen()
  expect(screen.queryByText('Xolo could not read this host’s sign-in state.')).toBeNull()
  await fireEvent.press(button('Edit host'))
  expect(onEditHost).toHaveBeenCalledOnce()
})

it('shows auth changes and disables other sign-in buttons while the browser is open', async () => {
  const fake = fakeAppApi()
  const pending = Promise.withResolvers<Identity>()
  fake.host.signInWithBrowser.mockReturnValue(pending.promise)
  const onOpenSessions = vi.fn()
  await mount(<SignInScreen host={testHost} onOpenSessions={onOpenSessions} onEditHost={vi.fn()} onBack={vi.fn()} />, fake)

  expect(await screen.findByText('Signed out.')).toBeOnTheScreen()
  await act(() => fake.emitAuth(testHost.id, { kind: 'expired' }))
  expect(screen.getByText('Your sign-in expired. Sign in again.')).toBeOnTheScreen()
  await fireEvent.press(await screen.findByRole('button', { name: 'Sign in with Password' }))
  expect(fake.host.signInWithBrowser).toHaveBeenCalledExactlyOnceWith('basic')
  expect(button('Sign in with Password')).toBeDisabled()
  expect(button('Paste a session token')).toBeDisabled()

  await act(() => pending.resolve({ userId: 'tester', displayName: 'Test user', provider: 'basic' }))
  expect(screen.getByText('Signed in as Test user.')).toBeOnTheScreen()
  await fireEvent.press(button('Open sessions'))
  expect(onOpenSessions).toHaveBeenCalledOnce()
})

it('cancels browser sign-in without an error notice and allows a session token immediately', async () => {
  const fake = fakeAppApi()
  const pending = Promise.withResolvers<Identity>()
  fake.host.signInWithBrowser.mockReturnValue(pending.promise)
  const cancellation = Promise.withResolvers<void>()
  fake.host.cancelSignIn.mockReturnValue(cancellation.promise)
  fake.host.signInWithToken.mockResolvedValue({ userId: 'tester', displayName: 'Test user', provider: 'basic' })
  await mount(<SignInScreen host={testHost} onOpenSessions={vi.fn()} onEditHost={vi.fn()} onBack={vi.fn()} />, fake)

  await fireEvent.press(await screen.findByRole('button', { name: 'Sign in with Password' }))
  await fireEvent.press(button('Cancel'))

  expect(fake.host.cancelSignIn).toHaveBeenCalledOnce()
  expect(button('Cancel')).toBeDisabled()
  await act(() => {
    pending.reject(new HermesError({ kind: 'signInAborted' }))
    cancellation.resolve()
  })
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(button('Sign in with Password')).toBeEnabled()
  await fireEvent.press(button('Paste a session token'))
  await fireEvent.changeText(screen.getByLabelText('Session token'), 'fake-token-for-test')
  await fireEvent.press(button('Sign in with session token'))
  expect(screen.getByText('Signed in as Test user.')).toBeOnTheScreen()
})

it('keeps token sign-in available without providers and clears the token on failure', async () => {
  const fake = fakeAppApi()
  const pending = Promise.withResolvers<Identity>()
  fake.host.providers.mockRejectedValue(new HermesError({ kind: 'unauthorized' }))
  fake.host.signInWithToken.mockReturnValue(pending.promise)
  await mount(<SignInScreen host={testHost} onOpenSessions={vi.fn()} onEditHost={vi.fn()} onBack={vi.fn()} />, fake)

  expect(await screen.findByText('Browser sign-in is unavailable for this host.')).toBeOnTheScreen()
  await fireEvent.press(button('Paste a session token'))
  const token = screen.getByLabelText('Session token')
  expect(token.props.secureTextEntry).toBe(true)
  await fireEvent.changeText(token, 'fake-token-for-test')
  await fireEvent.press(button('Sign in with session token'))

  expect(fake.host.signInWithToken).toHaveBeenCalledExactlyOnceWith('fake-token-for-test')
  expect(screen.getByLabelText('Session token').props.value).toBe('')
  await act(() => pending.reject(new Error('fake-token-for-test')))
  expect(screen.getByText('Sign-in failed. Try again.')).toBeOnTheScreen()
  expect(screen.queryByText('fake-token-for-test')).toBeNull()
  expect(screen.getByLabelText('Session token').props.value).toBe('')
})

it('explains why the browser button is disabled on another host and leaves token sign-in available', async () => {
  const fake = fakeAppApi()
  const pending = Promise.withResolvers<Identity>()
  fake.host.signInWithBrowser.mockReturnValue(pending.promise)
  const otherHost = { ...testHost, id: 'other-host', displayName: 'Other host' }
  const onBack = vi.fn()
  const view = await mount(<SignInScreen key={testHost.id} host={testHost} onOpenSessions={vi.fn()} onEditHost={vi.fn()} onBack={onBack} />, fake)

  await fireEvent.press(await screen.findByRole('button', { name: 'Sign in with Password' }))
  await view.rerender(
    <ThemeProvider>
      <StoresProvider api={fake.api} platform={platform}>
        <SignInScreen key={otherHost.id} host={otherHost} onOpenSessions={vi.fn()} onEditHost={vi.fn()} onBack={onBack} />
      </StoresProvider>
    </ThemeProvider>
  )
  expect(await screen.findByRole('button', { name: 'Sign in with Password' })).toBeDisabled()
  expect(screen.getByText('Finishing sign-in to Test host in the browser…')).toBeOnTheScreen()
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  expect(button('Paste a session token')).toBeEnabled()

  fake.host.providers.mockResolvedValueOnce([])
  const tokenOnly = { ...testHost, id: 'token-only', displayName: 'Token-only host' }
  await view.rerender(
    <ThemeProvider>
      <StoresProvider api={fake.api} platform={platform}>
        <SignInScreen key={tokenOnly.id} host={tokenOnly} onOpenSessions={vi.fn()} onEditHost={vi.fn()} onBack={onBack} />
      </StoresProvider>
    </ThemeProvider>
  )
  expect(await screen.findByText('Browser sign-in is unavailable for this host.')).toBeOnTheScreen()
  expect(screen.getByText('Finishing sign-in to Test host in the browser…')).toBeOnTheScreen()
  expect(button('Paste a session token')).toBeEnabled()
  await act(() => pending.resolve({ userId: 'tester', provider: 'basic' }))
})
