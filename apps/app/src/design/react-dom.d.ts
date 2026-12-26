// The web's modal layer needs one function from react-dom, which ships no types here. Declaring it
// beats a dependency on @types/react-dom for the one call.
declare module 'react-dom' {
  import type { ReactNode, ReactPortal } from 'react'
  export function createPortal(children: ReactNode, container: Element): ReactPortal
}

// The reply renderer's tests draw it without a DOM.
declare module 'react-dom/server' {
  import type { ReactNode } from 'react'
  export function renderToStaticMarkup(node: ReactNode): string
}
