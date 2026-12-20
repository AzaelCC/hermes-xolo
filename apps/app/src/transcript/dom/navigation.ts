/** Allow the document selected by Expo, including a reload of that document. */
export function allowsDocumentNavigation(documentUrl: string | undefined, request: {
  url: string
  isTopFrame?: boolean
  hasTargetFrame?: boolean
}): boolean {
  return documentUrl !== undefined && request.url === documentUrl &&
    request.isTopFrame !== false && request.hasTargetFrame !== false
}
