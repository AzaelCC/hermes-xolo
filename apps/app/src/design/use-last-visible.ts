import { useState } from 'react'
import type { FlatListProps } from 'react-native'

const VIEWABILITY = { itemVisiblePercentThreshold: 1 }

type ViewableInfo<Item> = Parameters<NonNullable<FlatListProps<Item>['onViewableItemsChanged']>>[0]

/**
 * A FlatList's props that report the last item on screen which `idOf` names. They are made once:
 * a FlatList refuses a new viewability callback.
 */
export function useLastVisible<Item>(idOf: (item: Item) => string | undefined, onVisible?: (id: string) => void) {
  const [latest] = useState(() => ({ idOf, onVisible }))
  latest.idOf = idOf
  latest.onVisible = onVisible
  const [props] = useState(() => ({
    viewabilityConfig: VIEWABILITY,
    onViewableItemsChanged({ viewableItems }: ViewableInfo<Item>) {
      for (let index = viewableItems.length - 1; index >= 0; index--) {
        const item = viewableItems[index]?.item as Item | undefined
        const id = item === undefined ? undefined : latest.idOf(item)
        if (id !== undefined) {
          latest.onVisible?.(id)
          return
        }
      }
    }
  }))
  return props
}
