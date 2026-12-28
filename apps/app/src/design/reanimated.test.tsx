import { render, screen } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { expect, it } from 'vitest'

function Fade({ to }: { to: number }) {
  const opacity = useSharedValue(to)
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))
  return <Animated.View testID="fade" style={style} />
}

it('renders a component driven by a Reanimated shared value', async () => {
  await render(<Fade to={0.5} />)
  expect(StyleSheet.flatten(screen.getByTestId('fade').props.style)).toMatchObject({ opacity: 0.5 })
})
