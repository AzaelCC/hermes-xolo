import { AccessibilityInfo } from 'react-native'
import { expect, it, vi } from 'vitest'
import { announce } from './announce'

it('gives a reply to the screen reader, and nothing that is not text', async () => {
  const spoken = vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {})
  await announce('Done.')
  await announce('')
  await announce({} as string)
  expect(spoken).toHaveBeenCalledExactlyOnceWith('Done.')
})
