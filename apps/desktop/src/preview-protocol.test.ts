import { describe, expect, it } from 'vitest'
import {
  createPreviewPages, PREVIEW_HTML_MAX_BYTES, PREVIEW_ORIGIN, previewResponse
} from './preview-protocol'

const HTML = '<!doctype html><title>a</title><script>document.title = "ready"</script>'
const OWNER = 7

/** A registry whose ids are predictable, so a URL can be named exactly in a test. */
function pinned(...ids: string[]) {
  let next = 0
  return createPreviewPages({ createId: () => ids[next++] ?? `page-${next}` })
}

describe('preview pages', () => {
  it('serves exactly the registered HTML, with no policy header', async () => {
    const pages = pinned('page-1')
    const url = pages.register(OWNER, HTML)
    expect(url).toBe('xolo-preview://frame/page-1')

    const response = previewResponse(pages, url)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(response.headers.has('Content-Security-Policy')).toBe(false)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.text()).toBe(HTML)
  })

  it('gives each page an unguessable URL of its own', () => {
    const pages = createPreviewPages()
    const first = pages.register(OWNER, HTML)
    const second = pages.register(OWNER, HTML)
    expect(first).not.toBe(second)
    expect(first).toMatch(/^xolo-preview:\/\/frame\/[A-Za-z0-9_-]{22}$/)
    expect(second).toMatch(/^xolo-preview:\/\/frame\/[A-Za-z0-9_-]{22}$/)
  })

  it('answers a released page with 404, and keeps the others served', async () => {
    const pages = pinned('kept', 'released')
    const kept = pages.register(OWNER, 'kept')
    const released = pages.register(OWNER, 'released')
    pages.release(released)
    expect(previewResponse(pages, released).status).toBe(404)
    expect(await previewResponse(pages, kept).text()).toBe('kept')
    // Release is safe twice and ignores a URL this registry never returned.
    pages.release(released)
    pages.release('xolo-preview://frame/unknown')
    expect(previewResponse(pages, kept).status).toBe(200)
  })

  it('drops only the pages of the renderer that reloaded, crashed or closed', async () => {
    const pages = pinned('one', 'two', 'three')
    const one = pages.register(1, 'one')
    const two = pages.register(2, 'two')
    const three = pages.register(1, 'three')
    pages.releaseAll(1)
    expect(previewResponse(pages, one).status).toBe(404)
    expect(previewResponse(pages, three).status).toBe(404)
    expect(await previewResponse(pages, two).text()).toBe('two')
    pages.releaseAll(2)
    expect(previewResponse(pages, two).status).toBe(404)
  })

  it('answers an unknown id with 404', () => {
    expect(previewResponse(pinned(), 'xolo-preview://frame/unknown').status).toBe(404)
  })

  it.each([
    'xolo-preview://other/page-1',
    'xolo-preview://frame:1234/page-1',
    'xolo-preview://user@frame/page-1',
    'xolo-preview://frame/page-1/extra',
    'xolo-preview://frame/',
    'https://frame/page-1',
    'app://xolo/page-1',
    '',
    'not a url'
  ])('serves nothing for %s', url => {
    const pages = pinned()
    pages.register(OWNER, HTML)
    expect(previewResponse(pages, url).status).toBe(404)
  })

  it.each<[string, unknown]>([
    ['undefined', undefined], ['null', null], ['a number', 1], ['a boolean', true],
    ['an array', []], ['an object', { html: HTML }]
  ])('refuses %s', (_name, value) => {
    expect(() => pinned().register(OWNER, value)).toThrow('Invalid preview page')
  })

  it('caps the page at 2 MB, counted in bytes', () => {
    const pages = createPreviewPages()
    expect(() => pages.register(OWNER, 'a'.repeat(PREVIEW_HTML_MAX_BYTES))).not.toThrow()
    expect(() => pages.register(OWNER, 'a'.repeat(PREVIEW_HTML_MAX_BYTES + 1))).toThrow('Invalid preview page')
    // A two-byte character costs two bytes: half the cap in characters fits exactly, one more is over.
    expect(() => pages.register(OWNER, 'é'.repeat(PREVIEW_HTML_MAX_BYTES / 2))).not.toThrow()
    expect(() => pages.register(OWNER, 'é'.repeat(PREVIEW_HTML_MAX_BYTES / 2 + 1))).toThrow('Invalid preview page')
  })

  it('names the scheme design 0005 §6.7 gives', () => {
    expect(PREVIEW_ORIGIN).toBe('xolo-preview://frame')
  })
})
