import { Keyboard } from 'react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { hideKeyboard } from './hide-keyboard'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([['says it has gone', true], ['says nothing', false]])(
  'resolves after the layout when the keyboard %s', async (_, says) => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 16))
    let hidden: (() => void) | undefined
    const remove = vi.fn()
    vi.spyOn(Keyboard, 'addListener').mockImplementation((_event, listener) => {
      hidden = () => listener({} as never)
      return { remove } as never
    })
    const dismiss = vi.spyOn(Keyboard, 'dismiss').mockImplementation(() => {})
    const resolved = vi.fn()

    void hideKeyboard().then(resolved)
    expect(dismiss).toHaveBeenCalledOnce()
    if (says) hidden!()
    else await vi.advanceTimersByTimeAsync(500)
    expect(resolved).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(32)
    expect(resolved).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalled()
  }
)
