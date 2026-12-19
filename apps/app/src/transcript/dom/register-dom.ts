import { bootstrapEvent } from './bootstrap'

interface DomWindow extends Window {
  $$EXPO_DOM_HOST_OS?: string
  $$EXPO_INITIAL_PROPS?: unknown
  ReactNativeWebView?: { postMessage?: (message: string) => void }
}

/** Expo's native HTML can run before RN WebView installs its Android bootstrap. */
export function registerDOMComponent(component: unknown): void {
  const runtime: DomWindow = window
  function registerWhenReady(): void {
    if (runtime.$$EXPO_DOM_HOST_OS === undefined || runtime.$$EXPO_INITIAL_PROPS === undefined ||
        typeof runtime.ReactNativeWebView?.postMessage !== 'function') return
    runtime.removeEventListener(bootstrapEvent, registerWhenReady)

    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo reads the bridge globals when the module loads.
    const expo = require('expo/dom/internal') as { registerDOMComponent(component: unknown): void }
    expo.registerDOMComponent(component)
  }

  runtime.addEventListener(bootstrapEvent, registerWhenReady)
  registerWhenReady()
}
