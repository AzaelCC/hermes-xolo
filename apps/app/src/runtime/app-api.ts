import type { AppApi } from '@xolo/data'
import { desktopAppApi } from '../desktop'

export function createRuntimeApi(): AppApi | undefined {
  return desktopAppApi()
}
