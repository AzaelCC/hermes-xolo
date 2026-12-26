// Design 0005 §6.6 (R27): the only links Xolo opens. The DOM transcript, the app and Electron's
// main each call this, so the three checks cannot drift apart.

/** A web page or a mail address, written out in full: no spaces, control characters or other scheme. */
export function isSafeLink(url: unknown): url is string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused.
  return typeof url === 'string' && !/[\u0000-\u0020\u007f]/.test(url) && /^(?:https?:\/\/[^/]|mailto:.)/i.test(url)
}
