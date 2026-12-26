// A reply's code block (design 0005 §6.3, design 0003 §6.9): one surface with the language and Copy
// above the code. The code is plain until Shiki has it; both draw the same text.
import type { HighlightResult } from '@streamdown/code'
import { Fragment, useLayoutEffect, useState, type CSSProperties } from 'react'
import { useIsCodeFenceIncomplete } from 'streamdown'
import { CopyButton } from './copy-button'
import { useHighlighter } from './use-highlighter'

type Token = HighlightResult['tokens'][number][number]
/** The language a fence names, as Shiki takes it. */
type Language = Parameters<NonNullable<ReturnType<typeof useHighlighter>>['supportsLanguage']>[0]

/** Both themes' colours, for transcript.css to pick from. */
function tokenStyle({ htmlStyle = {} }: Token): CSSProperties {
  return {
    '--xolo-code-light': htmlStyle.color,
    '--xolo-code-dark': htmlStyle['--shiki-dark'],
    fontStyle: htmlStyle['font-style'],
    fontWeight: htmlStyle['font-weight']
  } as CSSProperties
}

/** The last highlighting of `code`, or of the start of it while more streams in. */
function useTokens(code: string, language: string) {
  const highlighter = useHighlighter(language !== '')
  const incomplete = useIsCodeFenceIncomplete()
  const [done, setDone] = useState<{ code: string; language: string; result: HighlightResult }>()
  useLayoutEffect(() => {
    const name = language as Language
    if (!highlighter?.supportsLanguage(name)) return
    const show = (result: HighlightResult) => { setDone({ code, language, result }) }
    const kept = highlighter.highlight(
      { code, language: name, themes: highlighter.getThemes(), isIncomplete: incomplete },
      show
    )
    if (kept) show(kept)
  }, [highlighter, code, language, incomplete])
  return done && done.language === language && code.startsWith(done.code) ? done : undefined
}

export function CodeBlock({ code, language }: { code: string; language: string }) {
  const done = useTokens(code, language)
  return (
    <div className="xolo-code">
      <div className="xolo-code-header">
        <span className="min-w-0 text-caption text-tertiary">{language}</span>
        <CopyButton text={code} label="Copy code" />
      </div>
      {/* Reachable with the keyboard, so a long line can be scrolled to without a pointer. */}
      <pre role="region" aria-label={language === '' ? 'Code' : `${language} code`} tabIndex={0}>
        <code>
          {done ? (
            <>
              {done.result.tokens.map((line, index) => (
                <Fragment key={index}>
                  {index > 0 && '\n'}
                  {line.map((token, column) => (
                    <span key={column} className="xolo-token" style={tokenStyle(token)}>{token.content}</span>
                  ))}
                </Fragment>
              ))}
              {code.slice(done.code.length)}
            </>
          ) : code}
        </code>
      </pre>
    </div>
  )
}
