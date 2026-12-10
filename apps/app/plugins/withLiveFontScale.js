const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins')

// Keep the active React tree when Android changes the system text size.
module.exports = function withLiveFontScale(config) {
  return withAndroidManifest(config, manifestConfig => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifestConfig.modResults)
    const changes = new Set(activity.$['android:configChanges']?.split('|').filter(Boolean))
    changes.add('fontScale')
    activity.$['android:configChanges'] = [...changes].join('|')
    return manifestConfig
  })
}
