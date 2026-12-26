import type { BrowserLauncher } from '@xolo/hermes-client/host'
import { isSafeLink } from '@xolo/data/links'

/** Main's side of `openLink`: the renderer's argument is untrusted (design 0005 §6.6, §12). */
export function openSafeLink(browser: Pick<BrowserLauncher, 'open'>, url: unknown): void {
  if (isSafeLink(url)) browser.open(url)
}
