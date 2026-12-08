// The mobile LoopbackReceiver of design 0001 §3.6 and §4.3: a native module, Kotlin on Android and
// Swift on iOS. Desktop has its own, in Electron main.
import type { LoopbackReceiver } from '@xolo/hermes-client/host'
import { requireNativeModule } from 'expo'

export const loopbackReceiver: LoopbackReceiver = requireNativeModule<LoopbackReceiver>('LoopbackReceiver')
