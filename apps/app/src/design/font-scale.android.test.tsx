import { act, renderHook } from '@testing-library/react-native'
import { expect, it, vi } from 'vitest'
import { fontScaleModule } from '../../modules/font-scale'
import { getScaledLineHeight, useFontScale } from './font-scale.android'

vi.mock('../../modules/font-scale', () => ({
  fontScaleModule: { getFontScale: vi.fn(), getScaledLineHeight: vi.fn(), addListener: vi.fn() }
}))

it('reads Android text-size changes while subscribed and removes its listener on unmount', async () => {
  const getFontScale = vi.mocked(fontScaleModule.getFontScale).mockReturnValue(1)
  const remove = vi.fn()
  const addListener = vi.mocked(fontScaleModule.addListener).mockReturnValue({ remove })
  const { result, unmount } = await renderHook(useFontScale)

  expect(result.current).toBe(1)
  expect(addListener).toHaveBeenCalledWith('fontScaleChanged', expect.any(Function))
  await act(() => {
    getFontScale.mockReturnValue(2)
    addListener.mock.calls[0]?.[1]()
  })
  expect(result.current).toBe(2)
  await unmount()
  expect(remove).toHaveBeenCalledOnce()
})

it('uses Android’s effective scaled line height for layout', () => {
  vi.mocked(fontScaleModule.getScaledLineHeight).mockReturnValue(38)
  expect(getScaledLineHeight(24, 2)).toBe(38)
  expect(fontScaleModule.getScaledLineHeight).toHaveBeenCalledExactlyOnceWith(24)
})
