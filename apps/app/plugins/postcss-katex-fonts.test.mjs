import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
// The PostCSS that compiles the app's stylesheets, with the plugin postcss.config.mjs names.
const postcss = createRequire(require.resolve('@tailwindcss/postcss'))('postcss')
const plugin = require('./postcss-katex-fonts.js')

it('writes every KaTeX font into the stylesheet, so none is fetched from a path Metro drops', async () => {
  const sheet = require.resolve('katex/dist/katex.min.css')
  const { css } = await postcss([plugin]).process(readFileSync(sheet, 'utf8'), { from: sheet })

  const faces = css.match(/@font-face\{[^}]*\}/g) ?? []
  expect(faces.length).toBeGreaterThan(10)
  for (const face of faces) {
    expect(face).toMatch(/src:url\(data:font\/woff2;base64,[\w+/=]{1000,}\) format\("woff2"\)/)
  }
  expect(css).not.toContain('url(fonts/')
  expect(css).toContain('font-family:KaTeX_Math')
})
