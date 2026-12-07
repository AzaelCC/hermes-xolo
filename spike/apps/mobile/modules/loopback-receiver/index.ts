// One-shot HTTP receiver on 127.0.0.1 for the browser sign-in redirect (spike #22 item 2).
import { requireNativeModule } from 'expo'
import type { LoopbackReceiver } from '@xolo/probe/loopback-sign-in'

// setSpeakerphone is spike item 6's audio route switch, kept here to avoid a second native module.
export default requireNativeModule<LoopbackReceiver & { setSpeakerphone(on: boolean): string; appendLog?(line: string): void }>('LoopbackReceiver')
