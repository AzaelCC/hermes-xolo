// A reply's Markdown and math (design 0005 §6.2, §6.6): streamdown, configured as Hermes Desktop
// configures it, with our own links. The look is transcript.css's `.xolo-reply`.
import { createMathPlugin } from '@streamdown/math'
import { isSafeLink } from '@xolo/data/links'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { createContext, isValidElement, useContext, useMemo, type ComponentProps } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { Block, defaultRehypePlugins, Streamdown, type BlockProps, type ExtraProps } from 'streamdown'
import type { TextPart } from '../model'
import { CodeBlock } from './code-block'
import { createReplyCache, type PartCache, type ReplyCache } from './reply-cache'
import { escapeCurrency, holdBackUnfinished } from './reply-text'

const math = createMathPlugin({ singleDollarTextMath: true })
const plugins = { math }

// Not rehype-harden: what it does to links and images, our own components below do, and it writes
// "[blocked]" into the text where design 0005 §6.6 asks for the plain text.
const rehypePlugins = [defaultRehypePlugins.raw!, defaultRehypePlugins.sanitize!]

export interface Reply {
  cache: ReplyCache
  openLink(url: string): Promise<void>
}

export const ReplyContext = createContext<Reply>({ cache: createReplyCache(), openLink: async () => {} })

function Link({ href, children }: ComponentProps<'a'> & ExtraProps) {
  const { openLink } = useContext(ReplyContext)
  if (!isSafeLink(href)) return <>{children}</>
  return (
    <a
      href={href}
      onClick={event => {
        event.preventDefault()
        // The bridge to the native side can fail; there is nothing to show for it.
        void openLink(href).catch(() => {})
      }}
      onAuxClick={event => { event.preventDefault() }}
    >
      {children}
    </a>
  )
}

/** A fence or an indented block. Anything else in a `<pre>` came as raw HTML, and stays as it is. */
function Pre({ children }: ComponentProps<'pre'> & ExtraProps) {
  if (isValidElement<{ className?: string; children?: unknown }>(children)) {
    const { className, children: source = '' } = children.props
    if (typeof source === 'string') {
      const language = /(?:^|\s)language-(\S+)/.exec(className ?? '')?.[1] ?? ''
      // The parser ends the last line, which is not part of the block.
      return <CodeBlock code={source.replace(/\n$/, '')} language={language} />
    }
  }
  return <pre>{children}</pre>
}

// streamdown's own elements carry its look. These are plain ones, styled from the tokens. Images
// come with #98.
const components = {
  a: Link,
  img: ({ alt }: ComponentProps<'img'> & ExtraProps) => <>{alt}</>,
  inlineCode: ({ children }: ComponentProps<'code'> & ExtraProps) => <code>{children}</code>,
  code: ({ children, className }: ComponentProps<'code'> & ExtraProps) => <code className={className}>{children}</code>,
  pre: Pre,
  table: ({ children }: ComponentProps<'table'> & ExtraProps) => (
    <div className="xolo-table"><table>{children}</table></div>
  )
}

const CompletedPart = createContext<PartCache | null>(null)

/** A completed part draws its kept tree; a streaming one is streamdown's to parse. */
function ReplyBlock(props: BlockProps) {
  const cache = useContext(CompletedPart)
  if (!cache) return <Block {...props} />
  const tree = cache.parse(props.content, {
    remarkPlugins: props.remarkPlugins ?? [],
    rehypePlugins: props.rehypePlugins ?? []
  })
  return toJsxRuntime(tree, {
    Fragment, jsx, jsxs,
    components: props.components as Parameters<typeof toJsxRuntime>[1]['components'],
    ignoreInvalidStyle: true,
    passKeys: true,
    passNode: true
  })
}

export function ReplyMarkdown({ part }: { part: TextPart }) {
  const { cache } = useContext(ReplyContext)
  const text = useMemo(
    () => escapeCurrency(part.streaming ? holdBackUnfinished(part.text) : part.text),
    [part.text, part.streaming]
  )
  const kept = part.streaming ? null : cache.part(part.id, text)
  return (
    <CompletedPart.Provider value={kept}>
      <Streamdown
        // A completed part is another renderer, so it gets its own instance: streamdown memoizes
        // on its props, which do not all change when a reply completes.
        key={part.streaming ? 'streaming' : 'completed'}
        className="xolo-reply"
        mode="streaming"
        parseIncompleteMarkdown={part.streaming}
        {...(kept ? { parseMarkdownIntoBlocksFn: kept.split } : {})}
        BlockComponent={ReplyBlock}
        plugins={plugins}
        rehypePlugins={rehypePlugins}
        components={components}
        controls={false}
        lineNumbers={false}
      >
        {text}
      </Streamdown>
    </CompletedPart.Provider>
  )
}
