// The demo host's files (design 0005 §8.1, §13.9): the chart, the raw numbers and the preview page
// the every-kind session names. `HostFiles` asks the host for `GET /api/media?path=` and
// `GET /api/files/read?path=`; the demo's `HostApi.request` answers from here, in the host's shape:
// `{ data_url, name, mime_type }`, a base64 data URL (packages/hermes-client/src/host-files.ts).
//
// The content is text, not a binary checked in beside it, so a reviewer can read what a screen
// shows. It is encoded when this module loads; nothing here touches the network or the disk.
import { HermesError } from '@xolo/hermes-client/host'

/** The every-kind session's working directory: a relative path in its reply resolves against it. */
export const DEMO_CWD = '/Users/demo/atlas'

export interface DemoFixture {
  /** The absolute path on the demo host, as the host's routes take it. */
  path: string
  name: string
  mimeType: string
  /** The file's bytes, UTF-8. */
  text: string
}

const CHART = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="600" viewBox="0 0 1280 600" role="img" aria-label="Upload time per run in milliseconds, before the fix">
  <rect width="1280" height="600" fill="white"/>
  <text x="64" y="56" font-family="system-ui, sans-serif" font-size="22" fill="dimgray">Upload time per run (ms), before the fix</text>
  <g stroke="lightgray" stroke-width="1">
    <line x1="88" y1="120" x2="1200" y2="120"/>
    <line x1="88" y1="260" x2="1200" y2="260"/>
    <line x1="88" y1="400" x2="1200" y2="400"/>
    <line x1="88" y1="540" x2="1200" y2="540"/>
  </g>
  <g font-family="system-ui, sans-serif" font-size="14" fill="gray">
    <text x="44" y="124">1500</text>
    <text x="44" y="264">1000</text>
    <text x="52" y="404">500</text>
    <text x="64" y="544">0</text>
  </g>
  <g fill="teal">
    <rect x="104" y="444" width="32" height="96" rx="4"/>
    <rect x="156" y="428" width="32" height="112" rx="4"/>
    <rect x="208" y="436" width="32" height="104" rx="4"/>
    <rect x="260" y="420" width="32" height="120" rx="4"/>
    <rect x="312" y="448" width="32" height="92" rx="4"/>
    <rect x="364" y="432" width="32" height="108" rx="4"/>
    <rect x="416" y="424" width="32" height="116" rx="4"/>
    <rect x="520" y="440" width="32" height="100" rx="4"/>
    <rect x="572" y="452" width="32" height="88" rx="4"/>
    <rect x="624" y="428" width="32" height="112" rx="4"/>
    <rect x="676" y="444" width="32" height="96" rx="4"/>
    <rect x="728" y="432" width="32" height="108" rx="4"/>
    <rect x="780" y="436" width="32" height="104" rx="4"/>
    <rect x="832" y="448" width="32" height="92" rx="4"/>
    <rect x="936" y="432" width="32" height="108" rx="4"/>
    <rect x="988" y="444" width="32" height="96" rx="4"/>
    <rect x="1040" y="428" width="32" height="112" rx="4"/>
    <rect x="1092" y="440" width="32" height="100" rx="4"/>
  </g>
  <g fill="tomato">
    <rect x="468" y="246" width="32" height="294" rx="4"/>
    <rect x="884" y="115" width="32" height="425" rx="4"/>
  </g>
  <g font-family="system-ui, sans-serif" font-size="14" fill="gray">
    <text x="120" y="572" text-anchor="middle">1</text>
    <text x="328" y="572" text-anchor="middle">5</text>
    <text x="536" y="572" text-anchor="middle">9</text>
    <text x="744" y="572" text-anchor="middle">13</text>
    <text x="952" y="572" text-anchor="middle">17</text>
    <text x="1108" y="572" text-anchor="middle">20</text>
  </g>
</svg>
`

const TIMINGS_CSV = `run,size_mb,ms,before_fix
1,1,398,true
2,1,412,true
3,1,404,true
4,1,420,true
5,1,392,true
6,1,408,true
7,1,416,true
8,1,1050,true
9,1,400,true
10,1,388,true
11,1,412,true
12,1,396,true
13,1,408,true
14,1,404,true
15,1,392,true
16,1,1520,true
17,1,408,true
18,1,396,true
19,1,412,true
20,1,400,true
21,1,402,false
22,1,398,false
23,1,404,false
24,1,400,false
25,1,402,false
`

const TIMINGS_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Upload timings · atlas</title>
  <style>
    body { margin: 24px; color: darkslategray; background: white; font: 14px/1.5 system-ui, sans-serif; }
    h1 { margin: 0 0 16px; font-size: 20px; }
    .controls { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
    .runs { flex: 1; accent-color: teal; }
    .count { font-variant-numeric: tabular-nums; color: gray; }
    button { padding: 4px 12px; border: 1px solid lightgray; border-radius: 999px; background: white; color: inherit; }
    button[aria-pressed="true"] { background: teal; border-color: teal; color: white; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 8px 0; border-bottom: 1px solid gainsboro; text-align: left; }
    td + th, td + td, th + th { text-align: right; }
    th { color: gray; font-weight: 500; }
  </style>
</head>
<body>
  <h1>Upload timings</h1>
  <div class="controls">
    <input class="runs" id="runs" type="range" min="1" max="25" value="16" aria-label="Runs">
    <span class="count" id="count">16 of 25</span>
    <button id="after" type="button" aria-pressed="true">After fix</button>
    <button id="before" type="button" aria-pressed="false">Before</button>
  </div>
  <table>
    <thead><tr><th>Size</th><th>Median</th><th>Timeouts</th></tr></thead>
    <tbody id="rows"></tbody>
  </table>
  <script>
    const rows = document.getElementById('rows')
    const count = document.getElementById('count')
    const runs = document.getElementById('runs')
    const after = document.getElementById('after')
    const before = document.getElementById('before')
    let afterFix = true
    const numbers = () => [
      ['upload 1 MB', '402 ms', '0'],
      ['upload 10 MB', '1.9 s', '0'],
      ['upload 50 MB', '8.4 s', afterFix ? '0' : '1']
    ]
    function draw() {
      count.textContent = runs.value + ' of 25'
      rows.innerHTML = numbers()
        .map(row => '<tr><td>' + row[0] + '</td><td>' + row[1] + '</td><td>' + row[2] + '</td></tr>')
        .join('')
    }
    runs.addEventListener('input', draw)
    after.addEventListener('click', () => {
      afterFix = true
      after.setAttribute('aria-pressed', 'true')
      before.setAttribute('aria-pressed', 'false')
      draw()
    })
    before.addEventListener('click', () => {
      afterFix = false
      before.setAttribute('aria-pressed', 'true')
      after.setAttribute('aria-pressed', 'false')
      draw()
    })
    draw()
  </script>
</body>
</html>
`

/** The every-kind session's files, by the absolute path the host's routes take. */
export const DEMO_FILES: readonly DemoFixture[] = [
  { path: `${DEMO_CWD}/timings.svg`, name: 'timings.svg', mimeType: 'image/svg+xml', text: CHART },
  { path: `${DEMO_CWD}/timings.csv`, name: 'timings.csv', mimeType: 'text/csv', text: TIMINGS_CSV },
  { path: `${DEMO_CWD}/timings.html`, name: 'timings.html', mimeType: 'text/html', text: TIMINGS_HTML }
]

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** UTF-8 bytes as standard base64, as the host answers: no runtime `btoa` needed. */
function base64Utf8(text: string): string {
  const bytes: number[] = []
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      )
    }
  }
  let encoded = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1]
    const third = bytes[index + 2]
    encoded += BASE64[first >> 2] ?? ''
    encoded += BASE64[((first & 0x03) << 4) | ((second ?? 0) >> 4)] ?? ''
    encoded += second === undefined ? '=' : BASE64[((second & 0x0f) << 2) | ((third ?? 0) >> 6)] ?? ''
    encoded += third === undefined ? '=' : BASE64[third & 0x3f] ?? ''
  }
  return encoded
}

/** The host's answer to one file route, or a `HermesError` carrying the status it would answer. */
export interface DemoFileAnswer {
  data_url: string
  name: string
  mime_type: string
}

function queryParameter(query: string, name: string): string | undefined {
  for (const pair of query.split('&')) {
    const equals = pair.indexOf('=')
    if (equals === -1 || pair.slice(0, equals) !== name) continue
    try {
      return decodeURIComponent(pair.slice(equals + 1))
    } catch {
      return undefined
    }
  }
  return undefined
}

/** A path the host would read: absolute only, as design 0005 §8.1 has it; the caller joins the cwd. */
function fixtureOf(requested: string): DemoFixture | undefined {
  // A relative path is refused with 400, which `HostFiles` reports as `failed`, so a screen that
  // skipped `resolveHostPath` fails here as it would on a real host.
  if (!requested.startsWith('/')) throw new HermesError({ kind: 'unexpected', status: 400 })
  return DEMO_FILES.find(file => file.path === requested)
}

/**
 * The demo's answer to `GET /api/media?path=` and `GET /api/files/read?path=` (design 0005 §8.1).
 * The media route serves images only, as the host's does, so a file it refuses falls back to
 * `/api/files/read` in `HostFiles`.
 */
export function demoFileAnswer(method: string, requestPath: string): DemoFileAnswer {
  if (method !== 'GET') throw new HermesError({ kind: 'unexpected', status: 405 })
  const queryAt = requestPath.indexOf('?')
  const route = queryAt === -1 ? requestPath : requestPath.slice(0, queryAt)
  if (route !== '/api/media' && route !== '/api/files/read') {
    throw new HermesError({ kind: 'unexpected', status: 404 })
  }
  const requested = queryParameter(queryAt === -1 ? '' : requestPath.slice(queryAt + 1), 'path')
  const file = requested === undefined ? undefined : fixtureOf(requested)
  if (file === undefined) throw new HermesError({ kind: 'unexpected', status: 404 })
  if (route === '/api/media' && !file.mimeType.startsWith('image/')) {
    throw new HermesError({ kind: 'unexpected', status: 415 })
  }
  return {
    data_url: `data:${file.mimeType};base64,${base64Utf8(file.text)}`,
    name: file.name,
    mime_type: file.mimeType
  }
}
