// Design 0001 §3.6 and design 0002 §7.2: expo-web-browser opens the sign-in page in a Custom Tab
// on Android and an SFSafariViewController on iOS. The flow itself waits on the loopback receiver.

import type { BrowserLauncher } from '@xolo/hermes-client/host'
import * as WebBrowser from 'expo-web-browser'

export const mobileBrowserLauncher: BrowserLauncher = {
  open(url) {
    // The interface is void; a failure shows up as the sign-in timeout, not as an unhandled
    // rejection. Nothing about the URL is logged.
    void WebBrowser.openBrowserAsync(url).catch(() => {})
  },
  close() {
    // ADR 0005, spike results item 2: dismissBrowser() returns undefined on Android, not a promise.
    // It must not be chained on, only guarded.
    const result: unknown = WebBrowser.dismissBrowser()
    if (result instanceof Promise) void result.catch(() => {})
  }
}
