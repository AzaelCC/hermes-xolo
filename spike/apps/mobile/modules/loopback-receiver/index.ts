// One-shot HTTP receiver on 127.0.0.1 for the browser sign-in redirect (spike #22 item 2).
import { requireNativeModule } from 'expo'
import type { LoopbackReceiver } from '@xolo/probe/loopback-sign-in'

export default requireNativeModule<LoopbackReceiver>('LoopbackReceiver')
