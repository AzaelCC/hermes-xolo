import { Paths } from 'expo-file-system'
import { forwardRef } from 'react'
import { Platform } from 'react-native'
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview'
import { bootstrapEvent, initialProps } from './bootstrap'
import { allowsDocumentNavigation } from './navigation'

// RN WebView puts its bootstrap JSON into a JavaScript template literal. Send only fixed
// metadata there. Expo resends the latest props as JSON after the DOM reports ready.
const bootstrap = { EXPO_DOM_HOST_OS: Platform.OS, initialProps }
const installBootstrap = `
  window.$$EXPO_DOM_HOST_OS = ${JSON.stringify(Platform.OS)};
  window.$$EXPO_INITIAL_PROPS ??= ${JSON.stringify(initialProps)};
  window.dispatchEvent(new Event(${JSON.stringify(bootstrapEvent)}));
  true;
`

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
      // iOS would load a long-pressed link into a preview without asking the navigation policy.
      allowsLinkPreview={false}
      injectedJavaScriptObject={bootstrap}
      injectedJavaScriptBeforeContentLoaded={installBootstrap}
      // Android can run the HTML before its document-start injection. Bootstrap again at load
      // completion so the DOM entry can register as soon as its bridge exists.
      injectedJavaScript={`${props.injectedJavaScript ?? ''}
${installBootstrap}`}
      onShouldStartLoadWithRequest={request => allowsDocumentNavigation(documentUrl, request)}
      onOpenWindow={() => {}}
    />
  )
})
