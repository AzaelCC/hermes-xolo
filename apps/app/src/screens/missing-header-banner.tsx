import { Banner, Button } from '../design'

/** Design 0002 §5.1: a stored header value is gone, and only an edit can bring it back. */
export function MissingHeaderBanner({ onEdit, primaryAction = false }: {
  onEdit(): void
  /** Editing is the one thing left to do on this screen. */
  primaryAction?: boolean
}) {
  return (
    <Banner tone="danger" message="A custom header value for this host is missing. Edit the host and enter it again.">
      <Button title="Edit host" variant={primaryAction ? 'primary' : undefined} onPress={onEdit} />
    </Banner>
  )
}
