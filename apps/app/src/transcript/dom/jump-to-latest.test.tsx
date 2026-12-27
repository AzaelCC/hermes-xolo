import { act } from 'react'
import { createRoot } from 'test-renderer'
import { expect, it, vi } from 'vitest'
import { JumpToLatest } from './jump-to-latest'

it('is a button named Jump to latest', async () => {
  const onPress = vi.fn()
  const root = createRoot()
  await act(async () => root.render(<JumpToLatest onPress={onPress} />))
  const [button] = root.container.queryAll(node => node.type === 'button')
  expect(button!.props['aria-label']).toBe('Jump to latest')
  ;(button!.props.onClick as () => void)()
  expect(onPress).toHaveBeenCalledOnce()
})
