import { createHostFiles, HermesError } from '@xolo/hermes-client/host'
import { expect, it } from 'vitest'
import { DEMO_CWD, DEMO_FILES, demoFileAnswer } from './fixtures'

const read = (path: string): string => `/api/files/read?path=${encodeURIComponent(path)}`
const media = (path: string): string => `/api/media?path=${encodeURIComponent(path)}`

/** The bytes a data URL carries, decoded as UTF-8. */
function decode(dataUrl: string): string {
  const payload = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const binary = atob(payload)
  return new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)))
}

it('answers each fixture as the data URL the host’s file route returns', () => {
  for (const file of DEMO_FILES) {
    const answer = demoFileAnswer('GET', read(file.path))

    expect(answer).toMatchObject({ name: file.name, mime_type: file.mimeType })
    expect(answer.data_url.startsWith(`data:${file.mimeType};base64,`)).toBe(true)
    expect(decode(answer.data_url)).toBe(file.text)
  }
})

it('refuses a path that is not absolute, as the host does; the caller joins the cwd', () => {
  expect(() => demoFileAnswer('GET', read('timings.csv'))).toThrow(HermesError)
  expect(() => demoFileAnswer('GET', media('timings.svg'))).toThrow(HermesError)
})

it('refuses a non-image on the media route, and answers it as a file', () => {
  expect(() => demoFileAnswer('GET', media(`${DEMO_CWD}/timings.csv`))).toThrow(HermesError)
  expect(demoFileAnswer('GET', read(`${DEMO_CWD}/timings.csv`)).name).toBe('timings.csv')
})

it('refuses a missing file, another route and another method', () => {
  expect(() => demoFileAnswer('GET', read(`${DEMO_CWD}/missing.png`))).toThrow(HermesError)
  expect(() => demoFileAnswer('GET', '/api/other?path=x')).toThrow(HermesError)
  expect(() => demoFileAnswer('POST', read('timings.csv'))).toThrow(HermesError)
})

it('answers the HostFiles the app builds, image and file alike', async () => {
  const files = createHostFiles({ request: async (method, path) => demoFileAnswer(method, path) })

  expect(await files.image(`${DEMO_CWD}/timings.svg`)).toMatchObject({
    ok: true,
    name: 'timings.svg',
    mimeType: 'image/svg+xml'
  })
  // `/api/media` answered 415 for the CSV, and HostFiles fell back to `/api/files/read` (§8.1).
  expect(await files.image(`${DEMO_CWD}/timings.csv`)).toMatchObject({
    ok: true,
    name: 'timings.csv',
    mimeType: 'text/csv'
  })
  expect(await files.file(`${DEMO_CWD}/timings.csv`)).toMatchObject({
    ok: true,
    name: 'timings.csv',
    mimeType: 'text/csv'
  })
  expect(await files.file(`${DEMO_CWD}/missing.png`)).toEqual({ ok: false, reason: 'notFound' })
  // A caller that forgot `resolveHostPath` fails here as it would on a real host.
  expect(await files.file('timings.csv')).toEqual({ ok: false, reason: 'failed' })
})
