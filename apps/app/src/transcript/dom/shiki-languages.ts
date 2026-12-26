// What @streamdown/code imports as `shiki` (metro.config.js and vitest.config.ts point it here).
// The package asks for Shiki's full bundle, every grammar of it: 13 MB in the spike (ADR 0005). This
// is the same interface over the languages of design 0005 §6.3 and no others. The grammars are
// imported statically, so they travel in the one chunk that loads after first paint.
import { createBundledHighlighter } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import c from 'shiki/langs/c.mjs'
import cpp from 'shiki/langs/cpp.mjs'
import csharp from 'shiki/langs/csharp.mjs'
import css from 'shiki/langs/css.mjs'
import diff from 'shiki/langs/diff.mjs'
import docker from 'shiki/langs/docker.mjs'
import go from 'shiki/langs/go.mjs'
import graphql from 'shiki/langs/graphql.mjs'
import html from 'shiki/langs/html.mjs'
import ini from 'shiki/langs/ini.mjs'
import java from 'shiki/langs/java.mjs'
import javascript from 'shiki/langs/javascript.mjs'
import json from 'shiki/langs/json.mjs'
import jsonc from 'shiki/langs/jsonc.mjs'
import jsx from 'shiki/langs/jsx.mjs'
import kotlin from 'shiki/langs/kotlin.mjs'
import lua from 'shiki/langs/lua.mjs'
import make from 'shiki/langs/make.mjs'
import markdown from 'shiki/langs/markdown.mjs'
import php from 'shiki/langs/php.mjs'
import powershell from 'shiki/langs/powershell.mjs'
import python from 'shiki/langs/python.mjs'
import ruby from 'shiki/langs/ruby.mjs'
import rust from 'shiki/langs/rust.mjs'
import scss from 'shiki/langs/scss.mjs'
import shellscript from 'shiki/langs/shellscript.mjs'
import shellsession from 'shiki/langs/shellsession.mjs'
import sql from 'shiki/langs/sql.mjs'
import swift from 'shiki/langs/swift.mjs'
import toml from 'shiki/langs/toml.mjs'
import tsx from 'shiki/langs/tsx.mjs'
import typescript from 'shiki/langs/typescript.mjs'
import xml from 'shiki/langs/xml.mjs'
import yaml from 'shiki/langs/yaml.mjs'
import githubDark from 'shiki/themes/github-dark.mjs'
import githubLight from 'shiki/themes/github-light.mjs'

export { normalizeTheme } from 'shiki/core'

// The names a fence can give, exactly as §6.3 writes them. Some grammars bring others they embed.
const grammars = {
  bash: shellscript, sh: shellscript, shell: shellscript, zsh: shellscript,
  console: shellsession, diff, json, jsonc, yaml, toml, ini,
  markdown, html, xml, css, scss, javascript, typescript, jsx, tsx, python,
  go, rust, java, kotlin, swift, c, cpp, csharp, ruby, php, sql, graphql,
  dockerfile: docker, makefile: make, lua, powershell
}

export const bundledLanguages = Object.fromEntries(
  Object.entries(grammars).map(([name, grammar]) => [name, async () => grammar])
)

// The package reads other aliases from here. There are none beyond the names above.
export const bundledLanguagesInfo: { id: string; aliases?: string[] }[] = []

const createBundled = createBundledHighlighter<string, string>({
  langs: bundledLanguages,
  themes: { 'github-light': async () => githubLight, 'github-dark': async () => githubDark },
  engine: () => engine
})

// ES2018 is named because the engine's own choice, the `v` flag where the runtime has it, compiles
// these grammars some fifteen times slower in JavaScriptCore: seven seconds for TypeScript's first
// line. The tokens come out the same.
const engine = createJavaScriptRegexEngine({ forgiving: true, target: 'ES2018' })

export async function createHighlighter(options: Parameters<typeof createBundled>[0]) {
  // @streamdown/code passes an engine of its own, which is replaced.
  const highlighter = await createBundled({ ...options, engine })
  const codeToTokens: typeof highlighter.codeToTokens = (code, asked) =>
    // Shiki gives up on a line after 500 ms and draws the rest of it in one colour. A language's
    // first line compiles its grammar, which on a phone takes that long.
    highlighter.codeToTokens(code, { ...asked, tokenizeTimeLimit: 5_000 })
  return { ...highlighter, codeToTokens }
}
