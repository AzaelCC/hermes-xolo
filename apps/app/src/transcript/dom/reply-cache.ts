// The parse of a completed reply is kept (design 0005 §5.3): the virtual list unmounts a row that
// scrolls away, and drawing it again must not parse it again.
import type { Root } from 'hast'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { parseMarkdownIntoBlocks } from 'streamdown'
import { unified, type PluggableList } from 'unified'

export interface Plugins {
  remarkPlugins: PluggableList
  rehypePlugins: PluggableList
}

/** One Markdown block to the tree streamdown would render: its own pipeline, with the tree kept. */
export function parseBlock(markdown: string, { remarkPlugins, rehypePlugins }: Plugins): Root {
  const processor = unified()
    .use(remarkParse)
    .use(remarkPlugins)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypePlugins)
  return processor.runSync(processor.parse(markdown), markdown) as Root
}

export interface PartCache {
  split(markdown: string): string[]
  parse(block: string, plugins: Plugins): Root
}

export interface ReplyCache {
  /**
   * The kept parse of one completed part. It is found by the part's id and holds only for the same
   * text: a retried reply takes its predecessor's id, and can have its length too.
   */
  part(id: string, text: string): PartCache
}

export function createReplyCache(parse = parseBlock, split = parseMarkdownIntoBlocks): ReplyCache {
  const parts = new Map<string, { text: string; cache: PartCache }>()
  return {
    part(id, text) {
      const kept = parts.get(id)
      if (kept?.text === text) return kept.cache
      const splits = new Map<string, string[]>()
      const trees = new Map<string, Root>()
      const cache: PartCache = {
        split(markdown) {
          let blocks = splits.get(markdown)
          if (!blocks) splits.set(markdown, blocks = split(markdown))
          return blocks
        },
        parse(block, plugins) {
          let tree = trees.get(block)
          if (!tree) trees.set(block, tree = parse(block, plugins))
          return tree
        }
      }
      parts.set(id, { text, cache })
      return cache
    }
  }
}
