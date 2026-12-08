import { act, fireEvent, render, screen } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { StoresProvider } from '../state/provider'
import { fakeAppApi, testHost } from '../testing/fake-app-api'
import { fakePlatform } from '../testing/fake-gateway'
import { SessionScreen } from './session'
import { SessionsScreen } from './sessions'

async function mount(ui: ReactNode) {
  const fake = fakeAppApi()
  const platform = fakePlatform()
  const view = await render(<StoresProvider api={fake.api} platform={platform.platform}>{ui}</StoresProvider>)
  return { ...fake, platform, view }
}

const button = (name: string) => screen.getByRole('button', { name })

it('lists the sessions, creates one and offers sign-in when the connection needs it', async () => {
  const onOpen = vi.fn()
  const onSignIn = vi.fn()
  const { platform } = await mount(<SessionsScreen host={testHost} onOpen={onOpen} onSignIn={onSignIn} onBack={vi.fn()} />)
  const fake = platform.latest()
  expect(screen.getByText('Connecting…')).toBeOnTheScreen()
  expect(button('New session')).toBeDisabled()

  fake.answer('session.list', () => ({ sessions: [{ id: 'stored-1', title: 'Counting', preview: 'One, two' }, { id: 'stored-2' }] }))
  fake.answer('session.create', () => ({ session_id: 'run-3', stored_session_id: 'stored-3', messages: [] }))
  await act(() => fake.open())
  expect(await screen.findByText('One, two')).toBeOnTheScreen()
  expect(screen.queryByText('Connecting…')).toBeNull()
  await fireEvent.press(button('Untitled session'))
  expect(onOpen).toHaveBeenLastCalledWith('stored-2')
  await fireEvent.press(button('New session'))
  await vi.waitFor(() => expect(onOpen).toHaveBeenLastCalledWith('stored-3'))

  await act(() => fake.setState({ kind: 'signInRequired' }))
  await fireEvent.press(button('Sign in'))
  expect(onSignIn).toHaveBeenCalledOnce()
})

it('streams the reply, sends a message and shows a declined approval', async () => {
  const { platform } = await mount(
    <SessionScreen host={testHost} sessionId="stored-1" onSignIn={vi.fn()} onBack={vi.fn()} />
  )
  const fake = platform.latest()
  fake.answer('session.resume', () => ({
    session_id: 'run-1', stored_session_id: 'stored-1', running: false, info: { title: 'Counting' },
    messages: [{ role: 'user', text: 'Count.' }, { role: 'assistant', text: 'One.' }]
  }))
  fake.answer('prompt.submit', () => ({ admission_id: 'a1' }))
  fake.answer('approval.respond', () => ({ status: 'resolved' }))
  expect(screen.getByText('Loading session…')).toBeOnTheScreen()
  await act(() => fake.open())
  expect(await screen.findByText('Counting')).toBeOnTheScreen()
  expect(screen.getByText('One.')).toBeOnTheScreen()

  await fireEvent.changeText(screen.getByLabelText('Message'), 'Again.')
  await fireEvent.press(button('Send'))
  expect(fake.request).toHaveBeenCalledWith('prompt.submit', { session_id: 'run-1', text: 'Again.', submission_id: 'id-1' })
  expect(screen.getByLabelText('Message').props.value).toBe('')

  await act(() => {
    fake.emit({ type: 'message.start', session_id: 'run-1', payload: { turn_id: 't' } })
    fake.emit({ type: 'message.delta', session_id: 'run-1', payload: { text: 'Two', turn_id: 't', segment: 0, offset: 0 } })
  })
  expect(screen.getByText('Two')).toBeOnTheScreen()
  expect(screen.getByText('Replying…')).toBeOnTheScreen()
  await act(() => fake.emit({ type: 'message.complete', session_id: 'run-1', payload: { text: 'Two.', status: 'complete' } }))
  expect(screen.getByText('Two.')).toBeOnTheScreen()
  expect(screen.queryByText('Replying…')).toBeNull()

  await act(() => fake.emit({ type: 'approval.request', session_id: 'run-1', payload: { prompt_id: 'p', execution_generation: 1 } }))
  expect(screen.getByText(/can’t answer approvals yet/)).toBeOnTheScreen()

  await act(() => fake.drop())
  expect(screen.getByText('Connection lost. Reconnecting…')).toBeOnTheScreen()
  await fireEvent.press(button('Retry now'))
  expect(fake.gateway.wake).toHaveBeenCalledOnce()
  await fireEvent.changeText(screen.getByLabelText('Message'), 'Offline.')
  expect(button('Send')).toBeDisabled()
})
