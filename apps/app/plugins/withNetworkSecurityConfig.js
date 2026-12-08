// Design 0002 §7.4: an Android release build refuses plain HTTP unless the app ships a network
// security config. Xolo permits cleartext because a host may live on a LAN or the tailnet over
// HTTP; design 0001 §3.2's check in @xolo/hermes-client is the only gate.
//
// This plugin writes the config resource and points the manifest at it, because expo prebuild
// regenerates android/ and nothing under it is checked in.

const fs = require('node:fs/promises')
const path = require('node:path')

const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins')

const CONFIG_FILE = 'network_security_config.xml'
const CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Xolo allows cleartext to a host the user opted in for (design 0001 §3.2, design 0002 §7.4).
     The app's cleartext check in @xolo/hermes-client is the only gate. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="true" />
</network-security-config>
`

module.exports = function withNetworkSecurityConfig(config) {
  config = withAndroidManifest(config, manifestConfig => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifestConfig.modResults)
    application.$['android:networkSecurityConfig'] = '@xml/network_security_config'
    return manifestConfig
  })

  return withDangerousMod(config, [
    'android',
    async androidConfig => {
      const directory = path.join(androidConfig.modRequest.platformProjectRoot, 'app/src/main/res/xml')
      await fs.mkdir(directory, { recursive: true })
      await fs.writeFile(path.join(directory, CONFIG_FILE), CONFIG_XML)
      return androidConfig
    }
  ])
}
