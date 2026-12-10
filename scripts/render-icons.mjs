// Renders the icon PNGs from `apps/app/assets/mark.svg`, the vector of design 0003 §3.3, so the
// drawing has one source and the renders can always be made again.
//
//   pnpm icons:render
//
// Each render is a square canvas with the mark's ink centred on it. The ink is trimmed from the
// vector's own frame before it is placed, so the margins below are the visible drawing's, not the
// file's: an adaptive icon keeps the whole ink inside Android's 66 dp safe circle of its 108 dp
// canvas, and the others give the drawing the room an icon needs (design 0003 §3.3).
//
// `render-icons.test.mjs` checks that every committed PNG still matches this script, and that the
// two schemes' colours below are the theme's `canvas` and `textPrimary` (design 0003 §4).

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const markFile = path.join(root, 'apps/app/assets/mark.svg')

/**
 * The colours the icons are drawn with, by scheme: the canvas behind the mark and the mark's ink.
 * The vector fills with `currentColor`, so the script has to name both; the test keeps them equal
 * to `colorRoles` in `apps/app/src/design/tokens.ts`.
 */
export const iconPalette = {
  light: { canvas: '#F5F5F2', textPrimary: '#1B1D1E' },
  dark: { canvas: '#111415', textPrimary: '#E8ECEC' }
}

/** Android's monochrome layer: the platform reads only its transparency and applies its own tint. */
const maskInk = '#000000'

/** iOS's tinted icon: a light glyph takes the tint, a dark one stays dark on iOS's own backdrop. */
const tintedInk = '#FFFFFF'

/** Android's adaptive icon: the visible 72 dp of a 108 dp canvas, and the safe circle inside it. */
const SAFE_CIRCLE = 66 / 108

/**
 * Every render, and what uses it. `fit` sizes the ink's bounding box: `height` as a fraction of the
 * canvas, `circle` by the diameter of the circle it must fit in, as a fraction of the canvas.
 */
export const renders = [
  {
    file: 'apps/app/assets/icon.png',
    size: 1024,
    fit: { height: 0.68 },
    background: iconPalette.light.canvas,
    ink: iconPalette.light.textPrimary,
    use: 'Expo icon: iOS light, and Android below 8 (design 0003 §3.3, #69)'
  },
  {
    file: 'apps/app/assets/icon-dark.png',
    size: 1024,
    fit: { height: 0.68 },
    background: iconPalette.dark.canvas,
    ink: iconPalette.dark.textPrimary,
    use: "Expo ios.icon.dark: iOS's dark appearance (#69)"
  },
  {
    file: 'apps/app/assets/icon-tinted.png',
    size: 1024,
    fit: { height: 0.68 },
    background: null,
    ink: tintedInk,
    use: "Expo ios.icon.tinted: iOS tints the light glyph (#69)"
  },
  {
    file: 'apps/app/assets/adaptive-icon.png',
    size: 1024,
    fit: { circle: SAFE_CIRCLE },
    background: null,
    ink: iconPalette.light.textPrimary,
    use: 'Expo android.adaptiveIcon.foregroundImage, over a canvas background (#69)'
  },
  {
    file: 'apps/app/assets/adaptive-icon-monochrome.png',
    size: 1024,
    fit: { circle: SAFE_CIRCLE },
    background: null,
    ink: maskInk,
    use: 'Expo android.adaptiveIcon.monochromeImage: Android 13+ themed icons (#69)'
  },
  {
    file: 'apps/app/assets/splash.png',
    size: 1024,
    fit: { height: 0.9 },
    background: null,
    ink: iconPalette.light.textPrimary,
    use: 'The launch screen on a light canvas (#69)'
  },
  {
    file: 'apps/app/assets/splash-dark.png',
    size: 1024,
    fit: { height: 0.9 },
    background: null,
    ink: iconPalette.dark.textPrimary,
    use: 'The launch screen on a dark canvas (#69)'
  },
  {
    file: 'apps/desktop/assets/icon.png',
    size: 1024,
    fit: { height: 0.68 },
    background: iconPalette.light.canvas,
    ink: iconPalette.light.textPrimary,
    use: "Electron's window icon, and the installers' icon source (#55, design 0009 §4)"
  }
]

/** The ink's height for a render: from its fraction of the canvas, or from the circle it must fit. */
export function inkHeight({ fit, size }, aspect) {
  if (fit.height !== undefined) return fit.height * size
  // A circle of diameter d holds a box of h x (aspect h) when h * sqrt(1 + aspect^2) = d.
  return (fit.circle * size) / Math.sqrt(1 + aspect * aspect)
}

/** The mark as one trimmed, transparent, ink-coloured image, at a resolution above every render. */
async function inkImage(ink) {
  const svg = (await readFile(markFile, 'utf8')).replaceAll('currentColor', ink)
  const traced = await sharp(Buffer.from(svg), { density: 1440 }).png().toBuffer()
  return sharp(traced).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true })
}

/** One PNG of `renders`, made from the vector. */
export async function renderIcon(render) {
  if (typeof render.ink !== 'string') throw new Error(`${render.file} has no ink to draw with`)
  const { data, info } = await inkImage(render.ink)
  const height = Math.round(inkHeight(render, info.width / info.height))
  const width = Math.round((height * info.width) / info.height)
  const mark = await sharp(data).resize({ width, height, kernel: 'lanczos3' }).png().toBuffer()
  const canvas = sharp({
    create: {
      width: render.size,
      height: render.size,
      channels: render.background === null ? 4 : 3,
      background: render.background ?? { r: 0, g: 0, b: 0, alpha: 0 }
    }
  }).composite([{ input: mark, gravity: 'centre' }])

  // An app icon carries no transparency: the App Store rejects one that has an alpha channel.
  return render.background === null ? canvas.png().toBuffer() : canvas.removeAlpha().png().toBuffer()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const render of renders) {
    const file = path.join(root, render.file)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, await renderIcon(render))
    console.log(`${render.file} — ${render.size} px, ${render.use}`)
  }
}
