// Hermes Agent's vendored TypeScript imports its siblings as './x.js' (the TypeScript ESM
// convention). Metro does not map that to './x.ts', so such imports are retried without the
// extension. Configuration only: the vendored files stay unchanged (ADR 0006).
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const upstream = config.resolver.resolveRequest
const expoSerializer = config.serializer.customSerializer
const transcriptDom = path.join(__dirname, 'src/transcript/dom/transcript-dom.tsx')
const guardedWebView = path.join(__dirname, 'src/transcript/dom/transcript-webview.tsx')
const guardedRegistration = path.join(__dirname, 'src/transcript/dom/register-dom.ts')
// @streamdown/code imports all of Shiki. It gets our list of languages (design 0005 §6.3).
const codePlugin = path.join('@streamdown', 'code', 'dist')
const shikiLanguages = path.join(__dirname, 'src/transcript/dom/shiki-languages.ts')
const allOfShiki = /[\\/]shiki[\\/]dist[\\/](?:index|langs|bundle-full|bundle-web)\.mjs$/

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
    return resolve(context, guardedWebView, platform)
  }
  if (moduleName === 'shiki' && context.originModulePath.includes(codePlugin)) {
    return resolve(context, shikiLanguages, platform)
  }
  if (platform === 'web' && moduleName === 'expo/dom/internal' &&
      context.originModulePath.endsWith(path.join('expo', 'dom', 'entry.js'))) {
    return resolve(context, guardedRegistration, platform)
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

// Fail the build if an Expo import moves and drops either transcript adapter (ADR 0012), or if
// every Shiki grammar gets back into a bundle.
config.serializer.customSerializer = (entryPoint, preModules, graph, options) => {
  for (const module of graph.dependencies.keys()) {
    if (allOfShiki.test(module)) {
      throw new Error('All of Shiki is in the bundle. Check the Shiki redirect in metro.config.js.')
    }
  }
  if (graph.dependencies.has(transcriptDom)) {
    const { platform, customTransformOptions } = graph.transformOptions
    if ((platform === 'android' || platform === 'ios') && !graph.dependencies.has(guardedWebView)) {
      throw new Error('Missing the transcript WebView navigation adapter. Check the Expo resolver in metro.config.js.')
    }
    if (typeof customTransformOptions?.dom === 'string' && !graph.dependencies.has(guardedRegistration)) {
      throw new Error('Missing the transcript DOM registration adapter. Check the Expo resolver in metro.config.js.')
    }
  }
  return expoSerializer(entryPoint, preModules, graph, options)
}

module.exports = config
