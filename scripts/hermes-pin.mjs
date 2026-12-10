// Re-pins the vendored Hermes Agent client files (ADR 0006), or checks them against the pin.
//
//   pnpm hermes:repin <path to a hermes-agent checkout>
//       Copies the vendored set from the checkout's HEAD into packages/hermes-vendored/src and
//       rewrites spec/hermes/contract.properties. Fails, writing nothing, if a file is missing, the
//       checkout has local changes to them, or their imports reach outside the set.
//
//   pnpm hermes:verify
//       Downloads the vendored set at the pinned commit from GitHub and fails unless the files in
//       packages/hermes-vendored/src are exactly those, byte for byte. CI runs it with its
//       GITHUB_TOKEN set, which lifts GitHub's rate limit on anonymous downloads; locally,
//       `GITHUB_TOKEN="$(gh auth token)" pnpm hermes:verify` does the same.

import { execFileSync } from 'node:child_process'
import { readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

export const SOURCE_REPO = 'https://github.com/NousResearch/hermes-agent'
export const SOURCE_DIR = 'apps/shared/src'

/** The files we vendor, and the packages each may import besides each other. */
export const VENDORED = {
  'gateway-contract.generated.ts': [],
  'gateway-events.ts': [],
  'gateway-liveness-policy.ts': [],
  'json-rpc-channel.ts': [],
  'json-rpc-gateway.ts': [],
  'user-device.ts': [],
  'websocket-url.ts': [],
  'json-rpc-channel-stall-probe.test.ts': ['vitest'],
  'json-rpc-channel.test.ts': ['vitest'],
  'json-rpc-device-declaration.test.ts': ['vitest'],
  'json-rpc-gateway-connect.test.ts': ['vitest'],
  'json-rpc-gateway-handshake.test.ts': ['vitest'],
  'json-rpc-gateway-legacy-replay.test.ts': ['vitest'],
  'json-rpc-gateway-replay.test.ts': ['vitest'],
  'user-device.test.ts': ['vitest']
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const targetDir = path.join(root, 'packages/hermes-vendored/src')
const propertiesFile = path.join(root, 'spec/hermes/contract.properties')

/** Every module specifier a TypeScript file imports or re-exports, as TypeScript's scanner sees them. */
export function importSpecifiers(source) {
  const { importedFiles } = ts.preProcessFile(source, true, true)
  return [...new Set(importedFiles.map(f => f.fileName))]
}

/** Problems with one file's imports: a relative import outside the set, or a package not allowed. */
export function importProblems(file, source, vendored = VENDORED) {
  const problems = []
  for (const spec of importSpecifiers(source)) {
    if (spec.startsWith('.')) {
      const name = spec.replace(/^\.\//, '').replace(/\.js$/, '')
      const resolved = name.endsWith('.ts') ? name : `${name}.ts`
      if (name.includes('/') || !(resolved in vendored)) problems.push(`${file} imports ${spec}, outside the vendored set`)
    } else if (!(vendored[file] ?? []).includes(spec)) {
      problems.push(`${file} imports the package ${spec}, which it may not`)
    }
  }
  return problems
}

/** The contents of contract.properties for a commit. */
export function properties(commit, date) {
  return [
    '# Where packages/hermes-vendored/src came from. Written by scripts/hermes-pin.mjs: never edit by hand.',
    `source=${SOURCE_REPO}`,
    `path=${SOURCE_DIR}`,
    `commit=${commit}`,
    `commit_date=${date}`,
    ''
  ].join('\n')
}

export function pinnedCommit(text) {
  const commit = /^commit=([0-9a-f]{40})$/m.exec(text)?.[1]
  if (!commit) throw new Error('spec/hermes/contract.properties has no commit=<40 hex digits> line')
  return commit
}

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()

async function repin(checkout) {
  const sourceDir = path.join(checkout, SOURCE_DIR)
  const commit = git(checkout, 'rev-parse', 'HEAD')
  const dirty = git(checkout, 'status', '--porcelain', '--', ...Object.keys(VENDORED).map(f => `${SOURCE_DIR}/${f}`))
  if (dirty) throw new Error(`the checkout has local changes to the vendored files:\n${dirty}`)

  const files = {}
  const problems = []
  for (const file of Object.keys(VENDORED)) {
    let source
    try {
      source = await readFile(path.join(sourceDir, file), 'utf8')
    } catch {
      problems.push(`${SOURCE_DIR}/${file} is missing at ${commit}`)
      continue
    }
    files[file] = source
    problems.push(...importProblems(file, source))
  }
  if (problems.length) throw new Error(`not re-pinned:\n- ${problems.join('\n- ')}`)

  await rm(targetDir, { recursive: true, force: true })
  await mkdir(targetDir, { recursive: true })
  for (const [file, source] of Object.entries(files)) await writeFile(path.join(targetDir, file), source)
  await writeFile(propertiesFile, properties(commit, git(checkout, 'log', '-1', '--format=%cI')))
  console.log(`Pinned to ${commit}. Run pnpm check, fix what breaks, and commit it all together.`)
}

const RAW_HOST = 'raw.githubusercontent.com'
const RETRIED_STATUSES = new Set([429, 500, 502, 503, 504])

/**
 * Downloads one file. GitHub rate-limits anonymous downloads by IP, and CI runners share IPs, so the
 * token (CI's own GITHUB_TOKEN) is sent when there is one, and only to raw.githubusercontent.com.
 * Rate limits, server errors and network failures are retried with backoff, honouring Retry-After
 * up to a cap; any other answer fails at once. Errors name the URL and status, never the token.
 */
export async function download(url, {
  token = process.env.GITHUB_TOKEN,
  fetchImpl = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  attempts = 5,
  baseDelayMs = 2000,
  maxDelayMs = 30000
} = {}) {
  const headers = token && new URL(url).hostname === RAW_HOST ? { authorization: `Bearer ${token}` } : {}
  const backoff = attempt => Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs)
  for (let attempt = 1; ; attempt += 1) {
    let response
    try {
      response = await fetchImpl(url, { headers })
      // Reading the body is inside the try: a connection that drops mid-body is a network error too.
      if (response.ok) return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      // The cause is undici's reason (a reset, DNS); request headers are not part of it.
      if (attempt >= attempts) throw new Error(`could not download ${url}: network error`, { cause: error })
      await sleep(backoff(attempt))
      continue
    }
    if (!RETRIED_STATUSES.has(response.status) || attempt >= attempts) {
      throw new Error(`could not download ${url}: HTTP ${response.status}`)
    }
    // Frees the connection now rather than when the response is garbage-collected.
    await response.body?.cancel()
    const retryAfter = Number(response.headers.get('retry-after'))
    await sleep(Number.isInteger(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, maxDelayMs) : backoff(attempt))
  }
}

async function verify() {
  const commit = pinnedCommit(await readFile(propertiesFile, 'utf8'))
  const problems = []
  const present = (await readdir(targetDir)).sort()
  const expected = Object.keys(VENDORED).sort()
  for (const file of present) if (!expected.includes(file)) problems.push(`${file} is not in the vendored set`)
  for (const file of expected) {
    if (!present.includes(file)) {
      problems.push(`${file} is missing`)
      continue
    }
    const upstream = await download(`https://${RAW_HOST}/NousResearch/hermes-agent/${commit}/${SOURCE_DIR}/${file}`)
    const local = await readFile(path.join(targetDir, file))
    if (!upstream.equals(local)) problems.push(`${file} differs from hermes-agent at ${commit}`)
  }
  if (problems.length) throw new Error(`the vendored files do not match the pin:\n- ${problems.join('\n- ')}`)
  console.log(`The vendored files match hermes-agent at ${commit}.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, arg] = process.argv.slice(2)
  try {
    if (command === 'repin' && arg) await repin(path.resolve(arg))
    else if (command === 'verify') await verify()
    else throw new Error('usage: hermes-pin.mjs repin <path to a hermes-agent checkout> | hermes-pin.mjs verify')
  } catch (error) {
    if (!(error instanceof Error)) console.error(error)
    // The cause, when there is one, is a download's network reason; it carries no request headers.
    else if (error.cause) console.error(error.message, error.cause)
    else console.error(error.message)
    process.exitCode = 1
  }
}
