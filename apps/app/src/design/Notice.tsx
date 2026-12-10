import { Banner } from './Banner'

export function Notice({ children }: { children: string }) {
  return <Banner tone="danger" message={children} />
}
