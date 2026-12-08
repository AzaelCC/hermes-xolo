// Hermes Agent's vendored TypeScript imports its siblings as './x.js' (the TypeScript ESM
// convention). Metro does not map that to './x.ts', so such imports are retried without the
// extension. Configuration only: the vendored files stay unchanged (ADR 0006).
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const upstream = config.resolver.resolveRequest

// expo-sqlite's web implementation loads a WebAssembly build; without this the react-native-web
// export cannot resolve wa-sqlite.wasm (design 0002 §11).
config.resolver.assetExts.push('wasm')

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest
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
