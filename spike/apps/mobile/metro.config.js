// Spike #22: Hermes' TypeScript imports siblings as './x.js' (TS ESM convention). Metro does not
// map that to './x.ts', so retry such specifiers without the extension. Config only: the vendored
// files stay unchanged.
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const upstream = config.resolver.resolveRequest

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
