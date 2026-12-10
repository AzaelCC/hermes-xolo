import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { markPath } from '../apps/app/src/design/mark-path.ts'
import { colorRoles } from '../apps/app/src/design/tokens.ts'
import { iconPalette, inkHeight, renderIcon, renders } from './render-icons.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SIZE = 64

/** A render as the eye would compare it: a small grey square, ignoring the rasterizer's edges. */
async function thumbnail(png) {
  return sharp(png)
    .resize(SIZE, SIZE, { fit: 'fill' })
    .flatten({ background: '#808080' })
    .greyscale()
    .raw()
    .toBuffer()
}

/** How far two thumbnails differ, on average, in 0–255 levels. */
function difference(a, b) {
  let total = 0
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i])
  return total / a.length
}

describe('the vector', () => {
  it('is the path the Mark component draws', async () => {
    const svg = await readFile(path.join(root, 'apps/app/assets/mark.svg'), 'utf8')
    expect(markPath).toBe(/<path[^>]*\sd="([^"]+)"/.exec(svg)?.[1])
  })
})

describe('iconPalette', () => {
  it('draws with the theme’s canvas and text colour in both schemes', () => {
    for (const scheme of ['light', 'dark']) {
      expect(iconPalette[scheme]).toEqual({
        canvas: colorRoles[scheme].canvas,
        textPrimary: colorRoles[scheme].textPrimary
      })
    }
  })
})

describe('inkHeight', () => {
  it('sizes the ink from its share of the canvas', () => {
    expect(inkHeight({ fit: { height: 0.5 }, size: 100 }, 1)).toBe(50)
  })

  it('fits the ink’s diagonal in a circle', () => {
    expect(inkHeight({ fit: { circle: 0.5 }, size: 100 }, 0)).toBe(50)
    expect(inkHeight({ fit: { circle: 0.5 }, size: 100 }, 1)).toBeCloseTo(50 / Math.SQRT2)
    // The mark is 0.904 as wide as it is tall: its diagonal is 1.348 times its height.
    expect(inkHeight({ fit: { circle: 0.5 }, size: 100 }, 123 / 136)).toBeCloseTo(50 / 1.348, 1)
  })
})

describe('renders', () => {
  it('renders every icon usage to its own file', () => {
    const files = renders.map(render => render.file)
    expect(new Set(files).size).toBe(files.length)
  })

  it.each(renders.map(render => [render.file, render]))('%s is a current square render', async (file, render) => {
    const committed = await readFile(path.join(root, file))
    const metadata = await sharp(committed).metadata()
    expect(metadata.width).toBe(render.size)
    expect(metadata.height).toBe(render.size)
    // An app icon carries no transparency; the layers a platform tints do.
    expect(metadata.hasAlpha).toBe(render.background === null)
    // Re-rendering the vector reproduces the committed PNG closely; a changed drawing or size does not.
    expect(difference(await thumbnail(committed), await thumbnail(await renderIcon(render)))).toBeLessThan(6)
  })

  it.each(renders.filter(render => render.fit.circle !== undefined).map(render => [render.file, render]))(
    '%s keeps the mark inside the safe circle',
    async (_file, render) => {
      const { data, info } = await sharp(path.join(root, render.file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      let left = info.width, top = info.height, right = -1, bottom = -1
      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
          if (data[(y * info.width + x) * 4 + 3] === 0) continue
          left = Math.min(left, x)
          top = Math.min(top, y)
          right = Math.max(right, x)
          bottom = Math.max(bottom, y)
        }
      }
      const width = right - left + 1
      const height = bottom - top + 1
      // The 66 dp safe circle of Android's 108 dp canvas, less a pixel for the render's edge.
      expect(Math.hypot(width, height)).toBeLessThanOrEqual(render.fit.circle * render.size + 2)
    }
  )
})
