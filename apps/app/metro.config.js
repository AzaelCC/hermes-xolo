// Hermes Agent's vendored TypeScript imports its siblings as './x.js' (the TypeScript ESM
// convention). Metro does not map that to './x.ts', so such imports are retried without the
// extension. Configuration only: the vendored files stay unchanged (ADR 0006).
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const upstream = config.resolver.resolveRequest

// expo-sqlite's web implementation loads a WebAssembly build; without this the react-native-web
// export cannot resolve wa-sqlite.wasm (design 0002 §11).
config.resolver.assetExts.push('wasm')

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest
  // Expo selects the source inside its DOM wrapper. Intercept that wrapper's WebView import so
  // the navigation policy can use the exact source in development and in packaged builds.
  if (platform !== 'web' && moduleName === 'react-native-webview' &&
    (context.originModulePath.endsWith(path.join('expo', 'src', 'dom', 'webview', 'RNWebView.ts')) ||
      context.originModulePath.endsWith(path.join('expo', 'build', 'dom', 'webview', 'RNWebView.js')))) {
    return resolve(context, path.join(__dirname, 'src/transcript/dom/transcript-webview.tsx'), platform)
  }
  if (platform === 'web' && moduleName === 'expo/dom/internal' &&
      context.originModulePath.endsWith(path.join('expo', 'dom', 'entry.js'))) {
    return resolve(context, path.join(__dirname, 'src/transcript/dom/register-dom.ts'), platform)
  }
  if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    try {
      return resolve(context, moduleName, platform)
    } catch {
      return resolve(context, moduleName.slice(0, -3), platform)
    }
  }
  return resolve(context, moduleName, platform)
}

module.exports = config
