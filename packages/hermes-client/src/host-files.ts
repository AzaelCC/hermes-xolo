// Design 0005 §8.1: images, files and proxied images on the host, read through HostApi.request so
// the bearer never leaves the trusted runtime (ADR 0011). Every failure is a reason the transcript
// can show, never a thrown error, so a result is plain JSON across the desktop IPC route.

import { HermesError } from './errors'
import type { HostApi } from './host-api'

export type HostFileReason = 'notFound' | 'tooLarge' | 'refused' | 'unsupported' | 'offline' | 'failed'

export interface HostFileData {
  dataUrl: string
  name: string
  mimeType: string
  size: number
}

export type HostFileResult = ({ ok: true } & HostFileData) | { ok: false; reason: HostFileReason }

export interface HostFiles {
  /** `GET /api/media?path=`: an image in the host's media roots, else the same path as a file. */
  image(path: string): Promise<HostFileResult>
  /** `GET /api/files/read?path=`: any readable file. */
  file(path: string): Promise<HostFileResult>
  /** `GET /api/media/proxy?url=`: an image the host fetches from its allowlisted CDNs. */
  proxiedImage(url: string): Promise<HostFileResult>
}

/** Design 0005 §8.1: the most file bytes a cache holds, least recently used evicted first. */
export const HOST_FILE_CACHE_BYTES = 64 * 1024 * 1024

const REASONS: readonly HostFileReason[] = ['notFound', 'tooLarge', 'refused', 'unsupported', 'offline', 'failed']

/** Whether `value` is a reason a HostFileResult can carry; the IPC proxy checks each reply. */
export function isHostFileReason(value: unknown): value is HostFileReason {
  return REASONS.includes(value as HostFileReason)
}

export interface HostFilesOptions {
  /** Tests use a smaller cache; production takes the design's 64 MB. */
  cacheBytes?: number
}

/**
 * One HostFiles, with its own in-memory cache. The app builds one per session; the desktop route
 * keeps one per host, which its sessions share (design 0005 §8.1). A path is joined to the
 * session's cwd by the caller with `resolveHostPath`, before the call.
 */
export function createHostFiles(host: Pick<HostApi, 'request'>, options: HostFilesOptions = {}): HostFiles {
  const cache = new ResultCache(options.cacheBytes ?? HOST_FILE_CACHE_BYTES)

  /** Reads one endpoint; `fallbackName` names the file when the answer does not. */
  async function read(requestPath: string, fallbackName: string): Promise<HostFileResult> {
    let answer: unknown
    try {
      answer = await host.request('GET', requestPath)
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
    return parseHostFile(answer, fallbackName)
  }

  return {
    async image(path) {
      const key = pathKey(path)
      const cached = cache.get(key)
      if (cached) return cached
      const image = await read(`/api/media?path=${encodeURIComponent(path)}`, nameOf(path))
      if (image.ok) return cache.set(key, image)
      // Hermes Desktop's order for a remote gateway: an image outside the media roots, or a type
      // the media route does not allow, can still be read as a file (lib/media.ts).
      if (image.reason !== 'refused' && image.reason !== 'unsupported') return image
      const file = await read(`/api/files/read?path=${encodeURIComponent(path)}`, nameOf(path))
      return file.ok ? cache.set(key, file) : file
    },

    async file(path) {
      const key = pathKey(path)
      const cached = cache.get(key)
      if (cached) return cached
      const file = await read(`/api/files/read?path=${encodeURIComponent(path)}`, nameOf(path))
      return file.ok ? cache.set(key, file) : file
    },

    async proxiedImage(url) {
      const key = `url:${url}`
      const cached = cache.get(key)
      if (cached) return cached
      const image = await read(`/api/media/proxy?url=${encodeURIComponent(url)}`, nameOf(url))
      return image.ok ? cache.set(key, image) : image
    }
  }
}

function pathKey(path: string): string {
  return `path:${path}`
}

/** Design 0005 §8.1: the host's answers, mapped to the reason the transcript shows. */
function reasonOf(error: unknown): HostFileReason {
  if (!(error instanceof HermesError)) return 'failed'
  switch (error.detail.kind) {
    case 'notConnected':
    case 'unreachable':
      return 'offline'
    case 'unexpected':
      switch (error.detail.status) {
        case 404: return 'notFound'
        case 413: return 'tooLarge'
        case 403: return 'refused'
        case 415: return 'unsupported'
        default: return 'failed'
      }
    default:
      return 'failed'
  }
}

/** A host answer as a result. Only the fields HostFileData names leave this function. */
function parseHostFile(answer: unknown, fallbackName: string): HostFileResult {
  if (!isRecord(answer) || typeof answer.data_url !== 'string') return { ok: false, reason: 'failed' }
  const parsed = parseDataUrl(answer.data_url)
  if (!parsed) return { ok: false, reason: 'failed' }
  const fallbackMime = typeof answer.mime_type === 'string' ? answer.mime_type : ''
  return {
    ok: true,
    dataUrl: answer.data_url,
    name: typeof answer.name === 'string' && answer.name !== '' ? answer.name : fallbackName,
    mimeType: parsed.mimeType !== '' ? parsed.mimeType
      : fallbackMime !== '' ? fallbackMime : 'application/octet-stream',
    // The bytes this result carries, not what the host reports: the cache's limit counts them.
    size: parsed.size
  }
}

/**
 * The type and byte count of a base64 data URL, or undefined for anything else. The host always
 * answers this shape (`/api/media`, `/api/files/read`, `/api/media/proxy`).
 */
function parseDataUrl(value: string): { mimeType: string; size: number } | undefined {
  const comma = value.indexOf(',')
  if (comma === -1) return undefined
  const header = value.slice(0, comma)
  if (!/^data:/i.test(header)) return undefined
  const params = header.slice('data:'.length).split(';')
  if (!params.some(param => param.toLowerCase() === 'base64')) return undefined
  const payload = value.slice(comma + 1)
  // The host encodes padded base64; anything else is not a data URL we can size or show.
  if (payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) return undefined
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  return {
    mimeType: (params[0] ?? '').trim().toLowerCase(),
    size: (payload.length / 4) * 3 - padding
  }
}

/** The file's name for an answer that does not carry one: the last segment of a path or URL. */
function nameOf(path: string): string {
  const withoutQuery = /^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)
    ? path.split(/[?#]/, 1)[0] ?? path
    : path
  const segment = withoutQuery.split(/[\\/]/).filter(part => part !== '').pop()
  return segment ?? 'file'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Entries up to `limit` file bytes; a lookup refreshes recency, an insert evicts the oldest. */
class ResultCache {
  readonly #limit: number
  readonly #entries = new Map<string, HostFileData>()
  #bytes = 0

  constructor(limit: number) {
    this.#limit = Math.max(0, limit)
  }

  get(key: string): ({ ok: true } & HostFileData) | undefined {
    const entry = this.#entries.get(key)
    if (!entry) return undefined
    this.#entries.delete(key)
    this.#entries.set(key, entry)
    return { ok: true, ...entry }
  }

  /** Answers the result as given, and holds it unless it alone is larger than the whole cache. */
  set(key: string, result: { ok: true } & HostFileData): HostFileResult {
    const data: HostFileData = {
      dataUrl: result.dataUrl, name: result.name, mimeType: result.mimeType, size: result.size
    }
    if (data.size > this.#limit) return { ok: true, ...data }
    const previous = this.#entries.get(key)
    if (previous) {
      this.#bytes -= previous.size
      this.#entries.delete(key)
    }
    while (this.#bytes + data.size > this.#limit) {
      const oldest = this.#entries.entries().next()
      if (oldest.done) break
      this.#entries.delete(oldest.value[0])
      this.#bytes -= oldest.value[1].size
    }
    this.#entries.set(key, data)
    this.#bytes += data.size
    return { ok: true, ...data }
  }
}

const DRIVE_PATH_RE = /^\/[a-z]:/i
const ENCODED_DOT_SEGMENT_RE = /^(?:\.|%2e){1,2}$/i

/**
 * `path` as the host reads it: an absolute path (POSIX, a Windows drive or UNC path, or a
 * home-relative `~` path the host expands) is kept; a `file:` URL becomes the path it names; any
 * other path is joined to `cwd`. Pure: what a `file:` URL names follows Hermes Desktop's
 * apps/shared/src/file-url.ts, so a URL names one file on every platform.
 */
export function resolveHostPath(path: string, cwd?: string): string {
  if (/^file:/i.test(path)) return fileUrlToNativePath(path) ?? path
  if (isAbsoluteHostPath(path)) return path
  if (cwd === undefined || cwd === '') return path
  const separator = cwd.includes('\\') && !cwd.includes('/') ? '\\' : '/'
  return /[\\/]$/.test(cwd) ? `${cwd}${path}` : `${cwd}${separator}${path}`
}

function isAbsoluteHostPath(path: string): boolean {
  return path.startsWith('/') || path.startsWith('\\\\') || /^[a-z]:[\\/]/i.test(path) || /^~[\\/]/.test(path)
}

/** The native path a `file:` URL names, or undefined when it is not one or encodes a separator. */
function fileUrlToNativePath(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.protocol !== 'file:' || /%2f/i.test(url.pathname)) return undefined
  let path: string
  try {
    path = decodeURIComponent(url.pathname)
  } catch {
    return undefined
  }
  const windows = url.hostname !== '' || DRIVE_PATH_RE.test(path)
  if (encodesAnotherPath(path, windows)) return undefined
  if (!windows) return path
  if (/%5c/i.test(url.pathname)) return undefined
  return (url.hostname !== '' ? `//${url.hostname}${path}` : path.slice(1)).replace(/\//g, '\\')
}

/** Whether decoding the path once more would find a separator or a dot-segment the URL hid. */
function encodesAnotherPath(path: string, windows: boolean): boolean {
  if (/%2f/i.test(path) || (windows && /%5c/i.test(path))) return true
  return path.split(windows ? /[\\/]/ : '/').some(segment => ENCODED_DOT_SEGMENT_RE.test(segment))
}
