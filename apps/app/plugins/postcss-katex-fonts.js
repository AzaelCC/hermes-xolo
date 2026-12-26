// Metro bundles katex.min.css without the fonts it points to (ADR 0005, Spike results item 5), so
// this PostCSS plugin writes each WOFF2 file into the stylesheet at build time (design 0005 §6.2).
// Nothing is generated into the tree: the input is the installed package.
const fs = require('node:fs')
const path = require('node:path')

const KATEX_DIST = `${path.sep}katex${path.sep}dist${path.sep}`

module.exports = () => ({
  postcssPlugin: 'xolo-inline-katex-fonts',
  AtRule: {
    'font-face': rule => {
      const sheet = rule.source?.input.file
      if (!sheet?.includes(KATEX_DIST)) return
      rule.walkDecls('src', declaration => {
        if (declaration.value.startsWith('url(data:')) return
        const font = /url\((fonts\/[^)]+\.woff2)\)/.exec(declaration.value)?.[1]
        if (!font) throw declaration.error('No WOFF2 font to inline in a KaTeX @font-face.')
        const data = fs.readFileSync(path.join(path.dirname(sheet), font)).toString('base64')
        declaration.value = `url(data:font/woff2;base64,${data}) format("woff2")`
      })
    }
  }
})
module.exports.postcss = true
