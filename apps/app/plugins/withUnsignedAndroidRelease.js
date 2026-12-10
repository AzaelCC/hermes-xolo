const { withAppBuildGradle } = require('expo/config-plugins')

module.exports = function withUnsignedAndroidRelease(config) {
  return withAppBuildGradle(config, gradle => {
    const { contents, language } = gradle.modResults
    // The Expo template defines both debug and release with the same signing config.
    // Look inside the release block only and fail if an SDK update changes that template.
    const releaseBlocks = [...contents.matchAll(/^([ \t]+)release \{\r?\n[\s\S]*?^\1\}/gm)]
    const [release] = releaseBlocks
    const debugSigning = /^[ \t]+signingConfig signingConfigs\.debug[ \t]*\r?\n/gm
    if (language !== 'groovy' || releaseBlocks.length !== 1 ||
        [...release[0].matchAll(debugSigning)].length !== 1) {
      throw new Error('Cannot remove debug signing from the generated Android release build type')
    }
    gradle.modResults.contents = contents.replace(release[0], () => release[0].replace(debugSigning, ''))
    return gradle
  })
}
