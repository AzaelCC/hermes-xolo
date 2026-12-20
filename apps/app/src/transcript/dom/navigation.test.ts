import { expect, it } from 'vitest'
import { allowsDocumentNavigation } from './navigation'

it.each([
  'file:///android_asset/www.bundle/transcript.html',
  'file:///private/Xolo.app/www.bundle/transcript.html',
  'http://127.0.0.1:8090/_expo/@dom/transcript-dom.tsx?file=file:///src/transcript-dom.tsx'
])('only allows the selected document (%s)', documentUrl => {
  expect(allowsDocumentNavigation(documentUrl, { url: documentUrl, isTopFrame: true })).toBe(true)
  expect(allowsDocumentNavigation(documentUrl, { url: documentUrl, isTopFrame: false })).toBe(false)
  expect(allowsDocumentNavigation(documentUrl, { url: documentUrl, hasTargetFrame: false })).toBe(false)

  for (const url of [documentUrl + '#end', documentUrl + 'x', 'about:blank', 'https://example.org/']) {
    expect(allowsDocumentNavigation(documentUrl, { url })).toBe(false)
  }
  expect(allowsDocumentNavigation(undefined, { url: documentUrl })).toBe(false)
})
