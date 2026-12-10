import type { ExpoConfig } from 'expo/config'

export default {
  "name": "Xolo",
  "slug": "xolo",
  "scheme": "dev.xolo.app",
  "version": "0.0.0",
  "orientation": "default",
  "userInterfaceStyle": "automatic",
  "ios": {
    "supportsTablet": true,
    "bundleIdentifier": "dev.xolo.app",
    "infoPlist": {
      "NSAppTransportSecurity": {
        "NSAllowsArbitraryLoads": true
      }
    }
  },
  "android": {
    "package": "dev.xolo.app"
  },
  "web": {
    "output": "single"
  },
  "plugins": [
    [
      "expo-secure-store",
      {
        "configureAndroidBackup": true
      }
    ],
    "expo-web-browser",
    "expo-sqlite",
    "./plugins/withLiveFontScale",
    "./plugins/withNetworkSecurityConfig",
    "expo-router"
  ]
} satisfies ExpoConfig
