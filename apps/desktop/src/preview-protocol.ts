// Design 0005 §6.7, ADR 0011: main serves an untrusted ::preview page from a scheme of its own, so
// the page runs its scripts without inheriting the app's Content-Security-Policy, and holds no
// privilege over the app. The renderer registers a page through the preload bridge and gets a URL
// with an unguessable id; main serves it until the renderer releases it.
import { randomBytes } from 'node:crypto'

/** Every page is served from `xolo-preview://frame/<id>`, as design 0005 §6.7 names it. */
export const PREVIEW_ORIGIN = 'xolo-preview://frame'

/** Design 0005 §8.1: Xolo's own cap on a preview page, under the host's. */
export const PREVIEW_HTML_MAX_BYTES = 2 * 1024 * 1024

/** 128 bits from the OS's cryptographic source: an id cannot be guessed, only registered. */
const ID_BYTES = 16

export interface PreviewPages {
  /**
   * Registers one page for the webContents that owns it and returns the URL that serves it.
   * Anything but a string of at most 2 MB is refused: this is the renderer's input, and
   * agent-written content lives beside it.
   */
  register(owner: number, html: unknown): string
  /** Stops serving a URL this registry returned. Any other value is ignored, so release is safe twice. */
  release(url: unknown): void
  /** Drops every page a webContents registered, when it reloads, crashes or is destroyed. */
  releaseAll(owner: number): void
  /** The page a `xolo-preview` request asks for, or `null` for anything else. */
  page(requestUrl: string): string | null
}

export interface PreviewPagesOptions {
  /** Tests pin ids; production takes the OS's cryptographic random source. */
  createId?: () => string
}

/**
 * One registry of pages, held in main's memory only. A page stays served while its frame or its
 * full-screen view is open, so it can reload itself, and is released when both close (design 0005
 * §6.7). The page's bytes never touch the disk.
 */
export function createPreviewPages(options: PreviewPagesOptions = {}): PreviewPages {
  const pages = new Map<string, { owner: number; html: string }>()
  const createId = options.createId ?? newPreviewId

  return {
    register(owner, html) {
      if (typeof html !== 'string' || Buffer.byteLength(html, 'utf8') > PREVIEW_HTML_MAX_BYTES) {
        throw new Error('Invalid preview page')
      }
      // 128 random bits make a collision negligible; only a pinned test id can repeat, hence the loop.
      let id = createId()
      while (pages.has(id)) id = createId()
      pages.set(id, { owner, html })
      return `${PREVIEW_ORIGIN}/${id}`
    },

    release(url) {
      const id = previewId(url)
      if (id !== null) pages.delete(id)
    },

    releaseAll(owner) {
      for (const [id, page] of pages) {
        if (page.owner === owner) pages.delete(id)
      }
    },

    page(requestUrl) {
      const id = previewId(requestUrl)
      return id === null ? null : pages.get(id)?.html ?? null
    }
  }
}

/**
 * The response to one `xolo-preview` request: exactly the registered HTML, or 404. It carries no
 * Content-Security-Policy, so the page's own scripts may run (design 0005 §6.7), and no caching, so
 * the bytes go when the page is released.
 */
export function previewResponse(pages: PreviewPages, requestUrl: string): Response {
  const html = pages.page(requestUrl)
  if (html === null) return new Response('Not found', { status: 404 })
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  })
}

function newPreviewId(): string {
  return randomBytes(ID_BYTES).toString('base64url')
}

/** The id in a `xolo-preview://frame/<id>` request, or `null` for any other URL. */
function previewId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'xolo-preview:' || url.host !== 'frame') return null
  if (url.username !== '' || url.password !== '') return null
  const match = /^\/([A-Za-z0-9_-]+)$/.exec(url.pathname)
  return match?.[1] ?? null
}
