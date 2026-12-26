import { isSafeLink } from '@xolo/data/links'
import { Linking, Platform } from 'react-native'
import { readDesktopBridge } from '../desktop'

/**
 * `TranscriptHost.openLink`'s native side (design 0005 §6.6). Its argument comes from the document
 * that renders agent-written Markdown, so the scheme is checked here whatever the DOM did.
 */
export async function openLink(url: string): Promise<void> {
  if (!isSafeLink(url)) return
  try {
    if (Platform.OS !== 'web') await Linking.openURL(url)
    else await readDesktopBridge()?.openLink(url)
  } catch {
    // No app takes the link, such as mail with no mail app. Nothing about the URL is logged (§12).
  }
}
