// Spike #22: package the built app (build/) for one platform, e.g. `node scripts/package.mjs win32 x64`.
// main and preload are esbuild bundles, so the package needs only build/ and a package.json; no
// node_modules. Output goes to dist/. Throwaway code.
import { packager } from '@electron/packager'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const [platform = process.platform, arch = process.arch] = process.argv.slice(2)
const root = path.resolve(import.meta.dirname, '..')
const stage = path.join(root, 'dist', 'stage')
const electronVersion = JSON.parse(await readFile(path.join(root, 'node_modules/electron/package.json'), 'utf8')).version

await rm(stage, { recursive: true, force: true })
await mkdir(stage, { recursive: true })
await cp(path.join(root, 'build'), path.join(stage, 'build'), { recursive: true })
await writeFile(
  path.join(stage, 'package.json'),
  JSON.stringify({ name: 'xolo-spike', productName: 'Xolo Spike', version: '0.0.1', main: 'build/main.cjs' }, null, 2)
)

const [out] = await packager({
  dir: stage,
  out: path.join(root, 'dist'),
  platform,
  arch,
  electronVersion,
  name: 'Xolo Spike',
  executableName: 'xolo-spike',
  overwrite: true,
  asar: true
})
console.log(`packaged ${out}`)
