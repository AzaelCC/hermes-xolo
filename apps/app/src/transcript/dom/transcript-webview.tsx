import { Paths } from 'expo-file-system'
import { forwardRef } from 'react'
import { Platform } from 'react-native'
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview'
import { allowsDocumentNavigation } from './navigation'

// Metro uses this adapter only for Expo's DOM WebView. Expo still picks the document and
// initializes the bridge. Its source, available here, is the sole allowed destination.
export const WebView = forwardRef<RNWebView<WebViewProps>, WebViewProps>(function GuardedWebView(props, ref) {
  const { source } = props
  const uri = source && typeof source !== 'number' && 'uri' in source ? source.uri : undefined
  const isIOSBundle = Platform.OS === 'ios' && uri?.startsWith('www.bundle/') === true
  // WKWebView reports the resolved file URL, whereas Expo supplies a bundle-relative path.
  const documentUrl = isIOSBundle ? `${Paths.bundle.uri.replace(/\/$/, '')}/${uri}` : uri

  return (
    <RNWebView<WebViewProps>
      {...props}
      ref={ref}
      source={isIOSBundle && documentUrl ? { uri: documentUrl } : source}
      allowingReadAccessToURL={isIOSBundle && documentUrl
        ? documentUrl.slice(0, documentUrl.lastIndexOf('/') + 1)
        : props.allowingReadAccessToURL}
      // The wildcard routes all requests to the callback instead of opening other origins externally.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={request => allowsDocumentNavigation(documentUrl, request)}
      onOpenWindow={() => {}}
    />
  )
})
